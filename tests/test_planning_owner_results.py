"""The owner's result receipt belongs to one turn, separately from any pending question."""

from __future__ import annotations

import json
import os
import uuid
from datetime import UTC, datetime, timedelta
from unittest import mock

from server import session_transcript, store, transcript_roots
from server.planning import (
    api,
    live_sessions,
    model,
    owner_results,
    requests,
)
from server.store_identity.metadata import read_store_metadata
from tests.test_planning_held import FIELD
from tests.test_planning_live_sessions import SessionsCase
from tests.test_planning_live_work import ago

READ = "/api/planning/turn-results"
OPEN = READ + "/opened"


class ResultsCase(SessionsCase):
    def results(self, **filters: list[str]) -> list[dict]:
        response = api.handle_get(self.conn, READ, filters)
        self.assertIsNotNone(response)
        assert response is not None
        return response[1]["items"]

    def wrote(self, session: str, item: str, when: str, count: int = 1) -> None:
        """Writes the session itself made to an item at a moment."""

        self.conn.executemany(
            "INSERT INTO execution_events(event_uid,kind,identity_state,identity_source,"
            "session_id,work_item_id,received_at) VALUES (?, 'planning_write',"
            " 'confirmed','hook',?,?,?)",
            [(str(uuid.uuid4()), session, self.identity(item), when) for _ in range(count)],
        )


class OwnerResultsTests(ResultsCase):
    def opened_result(self, row: dict) -> None:
        status, _ = api.handle_post(
            self.conn, OPEN, {"event_id": row["event_id"], "session": row["session"]}
        ) or (0, {})
        self.assertEqual(200, status)

    def test_ambiguous_filters_never_open_the_unfiltered_listing(self) -> None:
        for key, values in (
            ("space_key", [""]),
            ("data_scope_id", [" "]),
            ("project_id", [""]),
            ("project_id", ["a", "b"]),
            ("task_label", [""]),
            ("task_kind", ["bug", "bug"]),
            ("task_label", ["x", "x"]),
            ("before", ["1", "2"]),
            ("before", ["-1"]),
            ("before", ["9999999999999999"]),
            ("before", ["999"]),
        ):
            with self.subTest(key=key, values=values):
                with self.assertRaises(model.PlanningError):
                    self.results(**{key: values})
        self.assertEqual([], self.results(task_label=["a", "b"], task_kind=["bug", "task"]))

    def test_page_boundary_survives_receipts_and_new_arrivals_in_the_same_scope(self) -> None:
        ref = self.item()
        scope = {
            "space_key": [ref.split("-")[0]],
            "data_scope_id": [read_store_metadata(self.conn)["data_scope_id"]],
        }
        same = ago(minutes=3)
        sessions = [self.opened() for _ in range(27)]
        for session in sessions:
            self.conn.execute(
                "UPDATE sessions SET work_item_id=? WHERE id=?", (self.identity(ref), session)
            )
            self.hook(session, "stop", same)
        self.hook(self.opened(), "stop", ago(minutes=6))
        page = self.results(**scope)
        self.assertEqual(list(reversed(sessions[2:])), [row["session"] for row in page])
        before = [str(page[-1]["event_id"])]
        self.opened_result(page[-1])
        self.hook(sessions[-1], "stop", ago(minutes=1))
        older = self.results(**scope, before=before)
        self.assertEqual([sessions[1], sessions[0]], [row["session"] for row in older])
        self.assertEqual(older, self.results(**scope, before=before))

    def test_a_named_session_with_no_card_keeps_its_label(self) -> None:
        session = self.opened()
        self.conn.execute("UPDATE sessions SET label='Deploy preview' WHERE id=?", (session,))
        self.hook(session, "stop", ago(minutes=2))
        (row,) = self.results()
        self.assertEqual(("Deploy preview", None), (row["title"], row["reference"]))

    def test_only_the_opened_turn_clears_and_a_later_result_stays_unread(self) -> None:
        first, second = self.opened(), self.opened()
        self.hook(first, "stop", ago(minutes=8))
        self.hook(second, "stop", ago(minutes=7))
        latest, earlier = self.results()
        self.assertEqual([second, first], [latest["session"], earlier["session"]])
        self.assertEqual(
            {
                "event_id",
                "session",
                "at",
                "client",
                "title",
                "folder",
                "reference",
                "task",
                "more_tasks",
                "message",
            },
            set(latest),
        )
        self.opened_result(earlier)
        self.conn.commit()
        second_window = store.connect()
        self.addCleanup(second_window.close)
        response = api.handle_get(second_window, READ, {})
        assert response is not None
        self.assertEqual([latest], response[1]["items"])
        self.opened_result(earlier)
        self.assertEqual([latest], self.results())
        self.hook(first, "stop", ago(minutes=3))
        new, _ = self.results()
        self.assertEqual(first, new["session"])
        self.assertNotEqual(earlier["event_id"], new["event_id"])
        self.opened_result(earlier)
        self.assertEqual([new, latest], self.results())
        self.opened_result(new)
        self.hook(first, "stop", ago(minutes=5), delivery="spooled")
        self.assertEqual([latest], self.results())

    def test_a_result_only_carries_its_own_scope_and_an_unrelated_id_cannot_be_opened(self) -> None:
        session = self.opened(folder="/private/sample")
        foreign = self.opened()
        ref = self.item()
        self.conn.execute(
            "UPDATE sessions SET work_item_id=? WHERE id=?", (self.identity(ref), session)
        )
        self.hook(session, "stop", ago(minutes=4))
        self.hook(foreign, "stop", ago(minutes=3))
        scope = read_store_metadata(self.conn)["data_scope_id"]
        key = ref.split("-")[0]
        (row,) = self.results(data_scope_id=[scope], space_key=[key])
        self.assertEqual((session, ref), (row["session"], row["reference"]))
        self.assertEqual([], self.results(data_scope_id=[str(uuid.uuid4())], space_key=[key]))
        with self.assertRaises(model.PlanningError):
            api.handle_post(self.conn, OPEN, {"session": foreign, "event_id": row["event_id"]})
        self.assertEqual(2, len(self.results()))
        with self.assertRaises(model.PlanningError):
            api.handle_post(self.conn, OPEN, {"session": session, "event_id": True})

    def test_many_writes_do_not_rescan_the_session_for_each_prompt_boundary(self) -> None:
        session = self.opened()
        previous, current = self.item(), self.item()
        self.hook(session, "stop", ago(minutes=10))
        self.hook(session, "user-prompt-submit", ago(minutes=8))
        self.wrote(session, previous, ago(minutes=9))
        self.wrote(session, current, ago(minutes=6), count=500)
        self.hook(session, "stop", ago(minutes=5), agent="worker")
        self.hook(session, "stop", ago(minutes=4))
        # Leave room for several passes over the history, but not one per write.
        self.conn.set_progress_handler(lambda: 1, 500_000)
        try:
            (row,) = self.results()
        finally:
            self.conn.set_progress_handler(None, 0)
        self.assertEqual((current, 0), (row["reference"], row["more_tasks"]))

        # A late stop with no intervening prompt must not inherit the previous turn's writes.
        self.hook(session, "stop", ago(minutes=3), delivery="spooled")
        (late,) = self.results()
        self.assertNotEqual(row["event_id"], late["event_id"])
        self.assertIsNone(late["reference"])

    def test_a_result_waits_while_a_newer_turn_is_under_way_and_ages_out(self) -> None:
        session, old = self.opened(), self.opened()
        aged = datetime.now(UTC) - timedelta(days=owner_results.NEWS_DAYS, minutes=5)
        self.hook(old, "stop", aged.strftime("%Y-%m-%dT%H:%M:%S.000Z"))
        self.hook(session, "stop", ago(minutes=9))
        (row,) = self.results()
        self.assertEqual(session, row["session"])
        # A subagent's prompt is not the session's; its own is, and what it says now is no result.
        self.hook(session, "user-prompt-submit", ago(minutes=7), agent="worker")
        self.assertEqual([row], self.results())
        self.hook(session, "user-prompt-submit", ago(minutes=6))
        self.assertEqual([], self.results())
        self.hook(session, "stop", ago(minutes=3))
        (later,) = self.results()
        self.assertGreater(later["event_id"], row["event_id"])

    def test_a_result_is_about_the_task_its_turn_wrote_to_most_else_the_one_held(self) -> None:
        session = self.opened()
        worked, filed = self.item(), self.item()
        self.hook(session, "user-prompt-submit", ago(minutes=9))
        self.wrote(session, worked, ago(minutes=8), count=2)
        self.wrote(session, filed, ago(minutes=8))
        self.hook(session, "stop", ago(minutes=7))
        (row,) = self.results()
        self.assertEqual((worked, 1), (row["reference"], row["more_tasks"]))
        self.hook(session, "user-prompt-submit", ago(minutes=5))
        self.hook(session, "stop", ago(minutes=4))
        (row,) = self.results()
        self.assertEqual((None, None, 0), (row["reference"], row["task"], row["more_tasks"]))
        self.claim(filed, session)
        (row,) = self.results()
        self.assertEqual((filed, 0), (row["reference"], row["more_tasks"]))

    def test_a_conversation_seen_up_to_a_moment_opens_the_turn_that_had_ended(self) -> None:
        session = self.opened()
        self.hook(session, "stop", ago(minutes=9))
        (first,) = self.results()

        def seen(until: str) -> dict:
            response = api.handle_post(self.conn, OPEN, {"session": session, "until": until})
            assert response is not None
            return response[1]

        with self.assertRaisesRegex(model.PlanningError, "unknown turn result"):
            seen(ago(minutes=20))
        self.assertEqual([first], self.results())
        self.assertEqual({"event_id": first["event_id"]}, seen(first["at"]))
        self.assertEqual([], self.results())
        self.hook(session, "stop", ago(minutes=3))
        seen(first["at"])
        self.assertEqual(1, len(self.results()))

    def test_a_turns_end_said_to_the_second_opens_that_turn(self) -> None:
        # The live reading names a turn's end without its milliseconds, and that is what a page
        # with the conversation in sight sends.
        session = self.opened()
        self.hook(session, "stop", f"{ago(minutes=9)[:19]}.250Z")
        self.hook(session, "stop", f"{ago(minutes=4)[:19]}.640Z")
        (row,) = self.results()
        response = api.handle_post(
            self.conn, OPEN, {"session": session, "until": f"{row['at'][:19]}Z"}
        )
        assert response is not None
        self.assertEqual({"event_id": row["event_id"]}, response[1])
        self.assertEqual([], self.results())

    def test_opening_the_result_keeps_the_owners_question_pending(self) -> None:
        session = self.opened()
        task = self.item()
        request = requests.create(
            self.conn, task, kind="question", prompt="Proceed?", fields=[FIELD]
        )
        self.hook(session, "stop", ago(minutes=2))
        (row,) = self.results()
        self.opened_result(row)
        self.assertEqual([], self.results())
        self.assertEqual("pending", requests.get(self.conn, request["request_id"])["status"])
        answer = requests.resolve(
            self.conn,
            request["request_id"],
            status="answered",
            expected_revision=request["revision"],
            answers={"answer": "yes"},
        )
        self.assertEqual("answered", answer["status"])
        self.assertEqual([], self.results())

    def test_a_subagent_stop_an_open_turn_and_a_permission_prompt_are_no_result(self) -> None:
        session = self.opened()
        self.hook(session, "user-prompt-submit", ago(minutes=9))
        self.hook(session, "notification", ago(minutes=8), notification_type="permission_prompt")
        self.hook(session, "stop", ago(minutes=5), agent="worker")
        self.assertEqual([], self.results())
        self.hook(session, "stop", ago(minutes=2))
        self.assertEqual([session], [row["session"] for row in self.results()])


def said(session: str, text: str, *, ends: bool = False) -> dict:
    """One message of the agent in its journal; `ends` marks the answer that ended a turn."""

    body = {"role": "assistant", "content": [{"type": "text", "text": text}]}
    return {
        "sessionId": session,
        "type": "assistant",
        "message": body | ({"stop_reason": "end_turn"} if ends else {}),
        "timestamp": "2026-11-01T10:22:51Z",
    }


class NamedResultTests(ResultsCase):
    """What a row calls the session and quotes of it, both from the session's own journal."""

    def setUp(self) -> None:
        super().setUp()
        # A transcript is read only by its real path, and a temporary folder may be a short name.
        self.directory = os.path.realpath(self.directory)
        session_transcript._messages.clear()
        self.addCleanup(session_transcript._messages.clear)
        self.enterContext(
            mock.patch.object(transcript_roots, "read_roots", return_value=(self.directory,))
        )

    def ended(self, *records: dict, folder: str = "", session: str = "") -> tuple[str, str]:
        """A session whose turn ended, with a journal that begins by proving whose it is."""

        session = session or str(uuid.uuid4())
        path = os.path.join(self.directory, f"{session}.jsonl")
        self.write(path, said(session, "Starting."), *records)
        self.hook(
            session,
            "session-start",
            ago(minutes=30),
            transcript_path=path,
            **({"cwd": folder} if folder else {}),
        )
        self.hook(session, "user-prompt-submit", ago(minutes=9))
        self.hook(session, "stop", ago(minutes=2))
        self.conn.commit()
        return session, path

    def names(self, session: str) -> dict[str, tuple[str | None, str | None]]:
        """The title and the folder every read a person sees gives this session."""

        live = next(row for row in self.listed() if row["session"] == session)
        result = next(row for row in self.results() if row["session"] == session)
        _, page = api.handle_get(
            self.conn, "/api/planning/sessions", {"session_id": [session]}
        ) or (0, {})
        (named,) = page["sessions"]
        return {
            "live": (live["title"], live["folder"]),
            "result": (result["title"], result["folder"]),
            "session": (named["title"], named["folder"]),
        }

    def test_one_session_has_one_name_wherever_it_is_read(self) -> None:
        folder = os.path.join(self.directory, "orchard")
        named, _ = self.ended({"type": "ai-title", "aiTitle": "Build the demo"}, folder=folder)
        found = self.names(named)
        self.assertEqual({"Build the demo"}, {title for title, _ in found.values()}, found)

        bare, _ = self.ended(folder=folder)
        found = self.names(bare)
        self.assertEqual({(None, "orchard")}, set(found.values()), found)

    def test_a_task_the_turn_wrote_to_stands_beside_the_name_and_does_not_replace_it(self) -> None:
        session, _ = self.ended({"type": "ai-title", "aiTitle": "Build the demo"})
        ref = self.item()
        self.conn.execute(
            "UPDATE sessions SET work_item_id=? WHERE id=?", (self.identity(ref), session)
        )
        (row,) = self.results()
        self.assertEqual("Build the demo", row["title"])
        self.assertEqual(ref, row["reference"])
        self.assertTrue(row["task"])

    def test_a_row_quotes_the_answer_that_ended_the_turn_and_not_what_was_said_since(self) -> None:
        session = str(uuid.uuid4())
        self.ended(
            said(session, "The demo is up.\n\nSee the port below.", ends=True),
            said(session, "Looking at the next thing."),
            # What its tools have read since: more than the page of a transcript holds.
            *[{"sessionId": session, "type": "user", "content": "x" * 200_000}] * 4,
            session=session,
        )
        (row,) = self.results()
        self.assertEqual("The demo is up.\n\nSee the port below.", row["message"])

    def test_a_journal_with_no_marked_answer_gives_its_latest_message(self) -> None:
        session = str(uuid.uuid4())
        self.ended(said(session, "Done."), session=session)
        self.assertEqual("Done.", self.results()[0]["message"])

    def test_a_long_message_is_cut_at_a_word_and_a_control_sign_is_dropped(self) -> None:
        session = str(uuid.uuid4())
        self.ended(said(session, "a\x07b " + "word " * 400, ends=True), session=session)
        message = self.results()[0]["message"]
        self.assertTrue(message.startswith("a b word word"))
        self.assertTrue(message.endswith("word…"))
        self.assertLessEqual(len(message), 601)

    def test_an_answer_that_opens_with_a_table_begins_with_the_words_after_it(self) -> None:
        table = "| Status | Check |\n|---|---|\n| Done | tests |"
        for answer, told in (
            (f"{table}\n\nInstalled.\n\n{table}", f"Installed.\n\n{table}"),
            (table, table),
            (f"Installed.\n\n{table}", f"Installed.\n\n{table}"),
        ):
            with self.subTest(answer=answer):
                session = str(uuid.uuid4())
                self.ended(said(session, answer, ends=True), session=session)
                row = next(row for row in self.results() if row["session"] == session)
                self.assertEqual(told, row["message"])

    def test_a_journal_that_did_not_change_is_not_read_again(self) -> None:
        session = str(uuid.uuid4())
        _, path = self.ended(said(session, "First.", ends=True), session=session)
        self.assertEqual("First.", self.results()[0]["message"])
        with mock.patch.object(session_transcript, "Window") as window:
            self.assertEqual("First.", self.results()[0]["message"])
        window.assert_not_called()
        self.write(path, said(session, "Second.", ends=True))
        self.assertEqual("Second.", self.results()[0]["message"])

    def test_a_missing_journal_and_one_outside_the_roots_say_nothing(self) -> None:
        session = str(uuid.uuid4())
        _, path = self.ended(said(session, "Kept private.", ends=True), session=session)
        outside = os.path.join(self.directory, "other")
        with mock.patch.object(transcript_roots, "read_roots", return_value=(outside,)):
            (row,) = self.results()
        self.assertIsNone(row["message"])
        self.assertIsNone(row["title"])
        os.remove(path)
        live_sessions._titles.clear()
        self.assertIsNone(self.results()[0]["message"])

    def test_the_text_of_a_message_enters_no_table(self) -> None:
        session = str(uuid.uuid4())
        self.ended(said(session, "Nothing of this is stored.", ends=True), session=session)
        self.assertTrue(self.results()[0]["message"])
        self.assertNotIn("Nothing of this", json.dumps(list(self.conn.iterdump())))
