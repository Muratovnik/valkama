"""The owner's result receipt belongs to one turn, separately from any pending question."""

from __future__ import annotations

import uuid

from server import store
from server.planning import api, model, requests
from server.store_identity.metadata import read_store_metadata
from tests.test_planning_held import FIELD
from tests.test_planning_live_sessions import SessionsCase
from tests.test_planning_live_work import ago

READ = "/api/planning/turn-results"
OPEN = READ + "/opened"


class OwnerResultsTests(SessionsCase):
    def results(self, **filters: list[str]) -> list[dict]:
        response = api.handle_get(self.conn, READ, filters)
        self.assertIsNotNone(response)
        assert response is not None
        return response[1]["items"]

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
        self.assertEqual({"event_id", "session", "at", "client", "title", "reference"}, set(latest))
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
        self.conn.executemany(
            "INSERT INTO execution_events(event_uid,kind,identity_state,identity_source,"
            "session_id,work_item_id,received_at) VALUES (?, 'planning_write',"
            " 'confirmed','hook',?,?,?)",
            [
                (str(index), session, item, when)
                for item, when, indexes in (
                    (self.identity(previous), ago(minutes=9), range(1)),
                    (self.identity(current), ago(minutes=6), range(1, 501)),
                )
                for index in indexes
            ],
        )
        self.hook(session, "stop", ago(minutes=5), agent="worker")
        self.hook(session, "stop", ago(minutes=4))
        self.hook(session, "user-prompt-submit", ago(minutes=2))
        # Leave room for several passes over the history, but not one per write.
        self.conn.set_progress_handler(lambda: 1, 500_000)
        try:
            (row,) = self.results()
        finally:
            self.conn.set_progress_handler(None, 0)
        self.assertEqual(current, row["reference"])

        # A late stop with no intervening prompt must not inherit the previous turn's writes.
        self.hook(session, "stop", ago(minutes=3), delivery="spooled")
        (late,) = self.results()
        self.assertNotEqual(row["event_id"], late["event_id"])
        self.assertIsNone(late["reference"])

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
