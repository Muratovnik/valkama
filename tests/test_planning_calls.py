"""Who made a Planning write: the verification rules, and the browser's channel.

The MCP wire half lives with the stdio loop in `test_mcp_surface.py`. Here are
the rules on their own, where every combination a client can send is one line,
and the HTTP surface, where the authorized browser is the one writer the server
verifies without any client's help.
"""

from __future__ import annotations

import http.client
import json
import os
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock
from uuid import uuid4

from server import http_surface, store
from server.planning import api, calls, model, service

SESSION = "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"
THREAD = "019a3c2e-9999-7c11-9e0f-2f4b6d8a1c3e"
TOOL_USE = "toolu_01ABCdefGHIjklMNOpqrSTU"
HOOK = {"session_id": SESSION, "tool_use_id": TOOL_USE}


class VerificationTests(unittest.TestCase):
    def verdict(self, meta: object, argument: object = None, paired: object = None) -> tuple:
        identity = calls.verify_mcp(meta, argument, paired=paired)
        return identity.state, identity.source, identity.session_id, identity.agent_id

    def test_each_way_a_claude_call_finds_its_session(self) -> None:
        key = {"claudecode/toolUseId": TOOL_USE}
        cases = [
            ("the pair names the call", key, None, HOOK,
             ("confirmed", "claude-pair", SESSION, None)),
            ("the pair of a subagent's call", key, None, {**HOOK, "agent_id": "a1"},
             ("confirmed", "claude-pair", SESSION, "a1")),
            # The pair is what the hook was told; an `_identity` beside it is
            # the model's, or an older hook's for the same call, and changes nothing.
            ("a pair and a typed identity", key, {**HOOK, "session_id": "typed"}, HOOK,
             ("confirmed", "claude-pair", SESSION, None)),
            ("a pair for another call", key, None, {**HOOK, "tool_use_id": "toolu_other"},
             ("unconfirmed", "claude-no-pair", None, None)),
            ("a malformed pair", key, None, {"session_id": SESSION},
             ("unconfirmed", "claude-no-pair", None, None)),
            ("no pair, an older hook's identity", key, HOOK, None,
             ("confirmed", "claude-hook", SESSION, None)),
            ("the key and nothing else", key, None, None,
             ("unconfirmed", "claude-no-pair", None, None)),
            # Without the key there is no call to look up, whatever was found.
            ("a pair and no key", {}, None, HOOK, ("unconfirmed", "mcp", None, None)),
            ("a Codex call is never paired", {"sessionId": SESSION, **key}, None,
             {**HOOK, "session_id": "other"}, ("confirmed", "codex-meta", SESSION, None)),
        ]  # fmt: skip
        for label, meta, argument, paired, expected in cases:
            with self.subTest(label):
                self.assertEqual(expected, self.verdict(meta, argument, paired))

    def test_only_a_claude_call_is_looked_up(self) -> None:
        self.assertEqual(TOOL_USE, calls.claude_tool_use({"claudecode/toolUseId": TOOL_USE}))
        for meta in (
            {"sessionId": SESSION, "claudecode/toolUseId": TOOL_USE},
            {},
            "junk",
            None,
            {"claudecode/toolUseId": ""},
            {"claudecode/toolUseId": 7},
        ):
            with self.subTest(meta=meta):
                self.assertIsNone(calls.claude_tool_use(meta))

    def test_a_paired_call_holds_as_its_claude_session(self) -> None:
        identity = calls.verify_mcp(
            {"claudecode/toolUseId": TOOL_USE}, None, paired={**HOOK, "agent_id": "a7"}
        )
        with calls.bind(identity, "claim_work_item"):
            self.assertEqual(f"claude agent a7 (session {SESSION})", calls.holder("agent"))

    def test_each_combination_a_client_can_send(self) -> None:
        cases = [
            ("codex main thread", {"sessionId": SESSION, "threadId": SESSION}, None,
             ("confirmed", "codex-meta", SESSION, None)),
            ("codex subagent", {"sessionId": SESSION, "threadId": THREAD}, None,
             ("confirmed", "codex-meta", SESSION, THREAD)),
            ("codex with an agreeing hook", {"sessionId": SESSION, "callId": TOOL_USE}, HOOK,
             ("confirmed", "codex-meta", SESSION, None)),
            ("codex subagent with its hook",
             {"sessionId": SESSION, "threadId": THREAD, "callId": TOOL_USE},
             {**HOOK, "agent_id": THREAD},
             ("confirmed", "codex-meta", SESSION, THREAD)),
            ("codex, hook names another session", {"sessionId": SESSION},
             {**HOOK, "session_id": "other"},
             ("unconfirmed", "codex-meta-mismatch", SESSION, None)),
            ("codex, hook names another call", {"sessionId": SESSION, "callId": "call_1"}, HOOK,
             ("unconfirmed", "codex-meta-mismatch", SESSION, None)),
            ("claude, toolUseId matches", {"claudecode/toolUseId": TOOL_USE}, HOOK,
             ("confirmed", "claude-hook", SESSION, None)),
            ("claude subagent", {"claudecode/toolUseId": TOOL_USE}, {**HOOK, "agent_id": "a1"},
             ("confirmed", "claude-hook", SESSION, "a1")),
            ("claude, toolUseId differs", {"claudecode/toolUseId": "toolu_other"}, HOOK,
             ("unconfirmed", "claude-hook-mismatch", SESSION, None)),
            ("claude, no toolUseId to check", {}, HOOK,
             ("unconfirmed", "claude-hook-unverified", SESSION, None)),
            ("nothing", {}, None, ("unconfirmed", "mcp", None, None)),
            ("meta that is not an object", "junk", None, ("unconfirmed", "mcp", None, None)),
            ("an empty sessionId", {"sessionId": ""}, None, ("unconfirmed", "mcp", None, None)),
            ("a malformed hook", {"claudecode/toolUseId": TOOL_USE}, {"session_id": SESSION},
             ("unconfirmed", "claude-no-pair", None, None)),
        ]  # fmt: skip
        for label, meta, argument, expected in cases:
            with self.subTest(label):
                self.assertEqual(expected, self.verdict(meta, argument))

    def test_the_identity_argument_contract(self) -> None:
        self.assertEqual(HOOK, calls.identity_argument(HOOK))
        self.assertEqual(
            {**HOOK, "agent_id": "a1", "agent_type": "Explore"},
            calls.identity_argument({**HOOK, "agent_id": "a1", "agent_type": "Explore"}),
        )
        # A field the contract does not name is left behind, not refused.
        self.assertEqual(HOOK, calls.identity_argument({**HOOK, "prompt_id": "p"}))
        for malformed in (
            None,
            "session",
            [SESSION],
            {"session_id": SESSION},
            {"tool_use_id": TOOL_USE},
            {**HOOK, "session_id": ""},
            {**HOOK, "tool_use_id": 7},
            {**HOOK, "agent_id": 7},
            {**HOOK, "session_id": "s" * 201},
            {**HOOK, "session_id": "a\x00b"},
        ):
            with self.subTest(malformed=malformed):
                self.assertIsNone(calls.identity_argument(malformed))

    def test_every_value_written_is_one_the_code_declares(self) -> None:
        produced = {
            calls.verify_mcp(meta, argument, paired=paired)
            for meta, argument, paired in (
                ({"sessionId": SESSION}, None, None),
                ({"sessionId": SESSION}, {**HOOK, "session_id": "x"}, None),
                ({"claudecode/toolUseId": TOOL_USE}, None, HOOK),
                ({"claudecode/toolUseId": TOOL_USE}, None, None),
                ({"claudecode/toolUseId": TOOL_USE}, HOOK, None),
                ({"claudecode/toolUseId": "x"}, HOOK, None),
                ({}, HOOK, None),
                ({}, None, None),
            )
        } | {calls.browser(), calls.valkama(), calls.launch(SESSION, "claude", own_session=True)}
        self.assertLessEqual({identity.state for identity in produced}, set(calls.STATES))
        self.assertLessEqual({identity.source for identity in produced}, set(calls.SOURCES))

    def test_a_launch_proves_its_session_but_is_no_agent_writing(self) -> None:
        # What a person left waiting is handed only to an agent that hears the answer:
        # the launched agent never sees the answer to its launch's claim.
        launched = calls.launch(SESSION, "claude", own_session=True)
        self.assertEqual((calls.CONFIRMED, calls.LAUNCH), (launched.state, launched.source))
        with calls.bind(launched, "launch_work_item"):
            self.assertEqual(SESSION, calls.confirmed_session())
            self.assertFalse(calls.from_agent())
            self.assertFalse(calls.by_person())
            self.assertEqual(f"claude (session {SESSION})", calls.holder("claude:executor"))
        # The name is the launched client's; a client no holder opens with holds by its author.
        with calls.bind(calls.launch(SESSION, "codex", own_session=True), "launch_work_item"):
            self.assertEqual(f"codex (session {SESSION})", calls.holder("codex:executor"))
        with calls.bind(calls.launch(SESSION, "other", own_session=True), "launch_work_item"):
            self.assertEqual("other:executor", calls.holder("other:executor"))
        # A launch under its own id proves a session no client runs under: its signature holds.
        with calls.bind(calls.launch(SESSION, "codex", own_session=False), "launch_work_item"):
            self.assertEqual(SESSION, calls.confirmed_session())
            self.assertEqual("codex:executor", calls.holder("codex:executor"))

    def test_a_write_outside_any_call_points_at_nothing(self) -> None:
        conn = mock.Mock()
        self.assertIsNone(calls.call_id(conn, "item"))
        conn.execute.assert_not_called()


class BrowserWriteTests(unittest.TestCase):
    """A write through the authorized browser channel is the owner's."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        environment = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": str(self.root / "valkama.sqlite3"),
                "HOME": str(self.root),
                "USERPROFILE": str(self.root),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Owner", key="OWN")
        item = service.create_work_item(self.conn, space="OWN", title="By hand")
        self.reference = item["reference"]
        self.step = service.set_checklist(self.conn, self.reference, ["one"])["checklist"][0]["id"]
        self.conn.commit()
        self.server = http_surface.PlatformHTTPServer(
            ("127.0.0.1", 0), http_surface.Handler, token_path=self.root / "installation-token"
        )
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def post(self, path: str, payload: dict) -> tuple[int, dict]:
        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=60)
        try:
            client.request(
                "POST",
                path,
                body=json.dumps(payload),
                headers={
                    "Content-Type": "application/json",
                    "Origin": f"http://127.0.0.1:{self.server.server_port}",
                    "Sec-Fetch-Site": "same-origin",
                    "X-Valkama-Session": self.server.security_context.browser_session_token,
                },
            )
            response = client.getresponse()
            return response.status, json.loads(response.read())
        finally:
            client.close()

    def rows(self) -> list[dict]:
        return [
            dict(row)
            for row in self.conn.execute(
                "SELECT * FROM execution_events WHERE kind='planning_write' ORDER BY id"
            )
        ]

    def test_disconnected_retries_write_one_comment_and_one_task_per_intent(self) -> None:
        def drop(connection: http_surface.Handler, *_: object, **__: object) -> None:
            connection.close_connection = True

        for index, stop in enumerate(("_dispatch", "_answer")):
            # One request never reaches the writer. The other commits and then loses its reply.
            for path, data, field in (
                (
                    "/api/planning/work-item/comment",
                    {"id": self.reference, "body": "Hello"},
                    "comment_id",
                ),
                ("/api/planning/work-items", {"space": "OWN", "title": "Related"}, "work_item_id"),
                (
                    "/api/planning/work-items",
                    {
                        "space": "OWN",
                        "title": "From the form",
                        "kind": "bug",
                        "priority": "high",
                        "description": "Reproduce once",
                        "labels": ["import"],
                        "projects": [],
                        "checklist": ["It imports", "It says what it skipped"],
                        "source": "docs/plan.md#kb:a7f3",
                        "links": [{"other": self.reference, "kind": "discovered-from"}],
                    },
                    "work_item_id",
                ),
            ):
                with self.subTest(stop=stop, path=path):
                    payload = {**data, "intent_id": str(uuid4())}
                    before = len(self.rows())
                    with mock.patch.object(http_surface.Handler, stop, drop):
                        with self.assertRaises(http.client.RemoteDisconnected):
                            self.post(path, payload)
                    self.assertEqual(before + index, len(self.rows()))
                    status, written = self.post(path, payload)
                    self.assertEqual(200, status, written)
                    status, checked = self.post(path, dict(reversed(list(payload.items()))))
                    self.assertEqual(200, status, checked)
                    self.assertEqual(written[field], checked[field])
                    self.assertEqual(before + 1, len(self.rows()))

        for row in self.conn.execute(
            "SELECT checklist FROM work_items WHERE title = 'From the form'"
        ):
            self.assertEqual(
                ["It imports", "It says what it skipped"],
                [step["text"] for step in model.checklist(row["checklist"])],
            )
        # The links are written with the task and are not written again by a retry.
        self.assertEqual(
            2,
            self.conn.execute(
                "SELECT count(*) FROM work_item_links JOIN work_items ON from_id = work_item_id"
                " WHERE title = 'From the form' AND work_item_links.kind = 'discovered-from'"
                " AND source = 'docs/plan.md#kb:a7f3'"
            ).fetchone()[0],
        )
        # Another press with the same words, after success, is a new intent.
        item = service.get_work_item(self.conn, self.reference)
        self.assertEqual(["Hello", "Hello"], [entry["body"] for entry in item["comments"]])
        self.assertEqual(
            2,
            self.conn.execute(
                "SELECT count(*) FROM work_items WHERE title = 'From the form'"
            ).fetchone()[0],
        )
        self.assertEqual(
            2,
            self.conn.execute("SELECT count(*) FROM work_items WHERE title = 'Related'").fetchone()[
                0
            ],
        )

    def test_checking_an_intent_never_writes_even_when_the_result_is_missing(self) -> None:
        for path, body, key in (
            (
                "/api/planning/work-item/comment",
                {"id": self.reference, "body": "Draft"},
                "comment_id",
            ),
            (
                "/api/planning/work-items",
                {"space": "OWN", "title": "Related"},
                "work_item_id",
            ),
        ):
            payload = {**body, "intent_id": str(uuid4()), "author": "user"}
            check = {"check_intent": payload}
            before = len(self.rows())
            status, absent = self.post(path, check)
            self.assertEqual(409, status, absent)
            self.assertEqual("intent_missing", absent["error"]["code"])
            self.assertEqual(before, len(self.rows()))
            _, original = self.post(path, payload)
            status, observed = self.post(path, check)
            self.assertEqual(200, status, observed)
            self.assertEqual(original[key], observed[key])
            self.assertEqual(before + 1, len(self.rows()))
            status, _ = self.post(path, {**payload, **check})
            self.assertEqual(400, status)
            self.assertEqual(before + 1, len(self.rows()))

    def test_simultaneous_retries_cannot_take_each_others_receipts(self) -> None:
        path = "/api/planning/work-item/comment"
        request = {"id": self.reference, "body": "First", "intent_id": str(uuid4())}
        barrier = threading.Barrier(2, timeout=5)

        def publish() -> tuple[int, dict]:
            barrier.wait()
            return self.post(path, request)

        with ThreadPoolExecutor(max_workers=2) as pool:
            writes = [pool.submit(publish) for _ in range(2)]
            first, second = [future.result(timeout=10) for future in writes]
        self.assertEqual(200, first[0], first)
        self.assertEqual(first, second)
        self.assertEqual(1, len(self.rows()))
        self.assertNotIn("First", self.rows()[0]["event_uid"])
        for route, other in (
            (path, {**request, "body": "Second"}),
            (path, {**request, "checklist_item_id": self.step}),
            (
                "/api/planning/work-items",
                {"space": "OWN", "title": "Other", "intent_id": request["intent_id"]},
            ),
        ):
            status, error = self.post(route, other)
            self.assertEqual(400, status, error)
            self.assertEqual("invalid_request", error["error"]["code"])
        self.assertEqual(1, len(self.rows()))

    def test_a_rollback_leaves_no_false_receipt_and_a_saved_reply_keeps_its_parent(self) -> None:
        path = "/api/planning/work-item/comment"
        payload = {"id": self.reference, "body": "Hello", "intent_id": str(uuid4())}
        # _with_mentions runs after the comment, its event and its receipt have been inserted.
        refused = model.PlanningError("The mention was refused")
        with mock.patch.object(api, "_with_mentions", side_effect=refused) as mention:
            self.assertEqual(400, self.post(path, payload)[0])
            mention.assert_called_once()
        self.assertEqual([], self.rows())
        self.assertEqual([], service.get_work_item(self.conn, self.reference)["comments"])
        status, missing = self.post(path, {"check_intent": payload})
        self.assertEqual(409, status, missing)
        self.assertEqual("intent_missing", missing["error"]["code"])
        _, root = self.post(path, payload)
        reply = {**payload, "reply_to": root["comment_id"], "intent_id": str(uuid4())}
        status, written = self.post(path, reply)
        self.assertEqual(200, status, written)
        self.assertEqual(root["comment_id"], written["reply_to"])
        self.assertEqual((status, written), self.post(path, {"check_intent": reply}))
        self.assertEqual((status, written), self.post(path, reply))
        self.assertEqual(2, len(self.rows()))

    def test_reload_checks_a_reply_without_replaying_its_mentions(self) -> None:
        path = "/api/planning/work-item/comment"
        _, root = self.post(path, {"id": self.reference, "body": "Question"})
        target = service.create_work_item(self.conn, space="OWN", title="Mention target")
        self.conn.commit()
        restored = {
            "id": self.reference,
            "intent_id": str(uuid4()),
            "body": f"Ask {target['reference']}",
            "reply_to": root["comment_id"],
            "author": "user",
        }
        original = {**restored, "mentions": [target["reference"]]}
        check = {"check_intent": restored}
        # The tab reloads with text and ID only. Its check may beat the original
        # submission to the server. The late write must still win exactly once.
        self.assertEqual(409, self.post(path, check)[0])
        status, written = self.post(path, original)
        self.assertEqual(200, status, written)
        before = len(self.rows())
        status, observed = self.post(path, check)
        self.assertEqual(200, status, observed)
        self.assertEqual(written["comment_id"], observed["comment_id"])
        self.assertNotIn("mentions", observed)
        status, refused = self.post(path, restored)
        self.assertEqual(409, status, refused)
        self.assertEqual("intent_changed", refused["error"]["code"])
        for change in (
            {"body": "Different"},
            {"id": target["reference"]},
            {"reply_to": root["comment_id"] + 1},
            {"mentions": [self.reference]},
        ):
            status, _ = self.post(path, {"check_intent": {**restored, **change}})
            self.assertEqual(400, status)
        self.assertEqual(200, self.post(path, original)[0])
        self.assertEqual(before, len(self.rows()))
        mentions = self.conn.execute(
            "SELECT count(*) FROM work_item_events WHERE action = 'mentioned'"
        ).fetchone()[0]
        self.assertEqual(1, mentions)

    def test_invalid_keys_cannot_match_a_receipt_or_reuse_another_body(self) -> None:
        path = "/api/planning/work-items"
        payload = {"space": "OWN", "title": "Related", "intent_id": str(uuid4())}
        for key in ("*", "", "AA000000-0000-4000-8000-000000000000", SESSION):
            status, error = self.post(path, {**payload, "intent_id": key})
            self.assertEqual(400, status, error)
        self.assertEqual([], self.rows())
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = [pool.submit(self.post, path, payload) for _ in range(2)]
            first, second = [future.result(timeout=10) for future in replies]
        self.assertEqual(200, first[0], first)
        self.assertEqual(first[1]["work_item_id"], second[1]["work_item_id"])
        self.assertEqual(1, len(self.rows()))
        # Planning writes share the append-only log. An ordinary cleanup cannot
        # remove a receipt and make a later retry create the task a second time.
        with self.assertRaisesRegex(sqlite3.IntegrityError, "append-only"):
            self.conn.execute("DELETE FROM execution_events WHERE kind = 'planning_write'")
        self.conn.rollback()
        status, checked = self.post(path, {"check_intent": payload})
        self.assertEqual(200, status, checked)
        self.assertEqual(first[1]["work_item_id"], checked["work_item_id"])
        status, edited = self.post(path, {**payload, "description": "More detail"})
        self.assertEqual(400, status)
        self.assertEqual("invalid_request", edited["error"]["code"])
        self.assertIn("[intent_saved]", edited["error"]["message"])
        self.assertEqual(1, len(self.rows()))

    def test_a_deleted_or_merged_result_cannot_be_created_again_or_linked_by_a_retry(self) -> None:
        create = "/api/planning/work-items"
        comment = "/api/planning/work-item/comment"
        for action in ("delete", "merge"):
            create_body = {"space": "OWN", "title": action, "intent_id": str(uuid4())}
            _, item = self.post(create, create_body)
            reference = item["reference"]
            note = {"id": reference, "body": "My words", "intent_id": str(uuid4())}
            self.assertEqual(200, self.post(comment, note)[0])
            if action == "delete":
                service.delete_work_item(self.conn, reference)
            else:
                service.merge_work_items(self.conn, self.reference, [reference])
            self.conn.commit()
            before = len(self.rows())
            for path, body in ((create, create_body), (comment, note)):
                status, error = self.post(path, body)
                self.assertEqual(409, status, error)
                self.assertEqual("intent_changed", error["error"]["code"])
            self.assertEqual(before, len(self.rows()))

    def test_a_claim_and_a_tick_by_hand_are_signed_by_the_owner(self) -> None:
        status, claimed = self.post("/api/planning/work-item/claim", {"id": self.reference})
        self.assertEqual(200, status, claimed)
        self.assertEqual("user", claimed["claim_ref"])
        status, ticked = self.post(
            "/api/planning/work-item/checklist/tick", {"id": self.reference, "item_id": self.step}
        )
        self.assertEqual(200, status, ticked)
        self.assertEqual("user", ticked["checklist"][0]["done_by"])
        events = {event["action"]: event for event in ticked["events"]}
        for action in ("claimed", "checklist_completed"):
            with self.subTest(action):
                self.assertEqual("user", events[action]["author"])
                self.assertEqual(
                    {
                        "state": "confirmed",
                        "source": "browser",
                        "session_id": None,
                        "agent_id": None,
                    },
                    events[action]["identity"],
                )
        self.assertEqual(
            [
                ("/api/planning/work-item/claim", "browser", "confirmed"),
                ("/api/planning/work-item/checklist/tick", "browser", "confirmed"),
            ],
            [(row["tool"], row["client"], row["identity_state"]) for row in self.rows()],
        )

    def test_an_author_the_payload_names_is_kept(self) -> None:
        status, claimed = self.post(
            "/api/planning/work-item/claim", {"id": self.reference, "author": "nikolai"}
        )
        self.assertEqual((200, "nikolai"), (status, claimed["claim_ref"]))

    def test_a_refused_browser_write_leaves_no_row(self) -> None:
        status, answer = self.post(
            "/api/planning/work-item/transition", {"id": self.reference, "state": "dev"}
        )
        self.assertEqual(409, status, answer)
        self.assertEqual([], self.rows())

    def test_an_edit_that_logs_no_event_is_still_a_call(self) -> None:
        status, answer = self.post(
            "/api/planning/work-item/update", {"id": self.reference, "title": "Renamed"}
        )
        self.assertEqual(200, status, answer)
        [row] = self.rows()
        self.assertEqual(answer["work_item_id"], row["work_item_id"])


class PlaceArgumentTests(unittest.TestCase):
    """`place` in `_identity`: how a Claude session is open, as its hook read it."""

    def test_a_known_place_is_kept_and_anything_else_is_dropped_not_refused(self) -> None:
        self.assertEqual(
            {**HOOK, "place": "terminal"}, calls.identity_argument({**HOOK, "place": "terminal"})
        )
        for odd in ("", "browser", 7, None, ["ide"], "ide " * 3):
            with self.subTest(place=odd):
                self.assertEqual(HOOK, calls.identity_argument({**HOOK, "place": odd}))
        identity = calls.verify_mcp(
            {"claudecode/toolUseId": TOOL_USE}, {**HOOK, "place": "nowhere"}
        )
        self.assertEqual(("confirmed", None), (identity.state, identity.opened_in))

    def test_only_a_claude_hook_names_the_place(self) -> None:
        claude = calls.verify_mcp({"claudecode/toolUseId": TOOL_USE}, {**HOOK, "place": "ide"})
        self.assertEqual("ide", claude.opened_in)
        codex = calls.verify_mcp(
            {"sessionId": SESSION, "callId": TOOL_USE}, {**HOOK, "place": "ide"}
        )
        self.assertIsNone(codex.opened_in)


class HeartbeatPlaceTests(unittest.TestCase):
    """A confirmed call whose place differs moves `opened_in` and nothing else."""

    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        environment = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": str(root / "valkama.sqlite3"),
                "HOME": str(root),
                "USERPROFILE": str(root),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.conn.execute(
            "INSERT INTO sessions(id, client, started_at, last_seen, opened_in, opened_host,"
            " opened_folder, host_session_id) VALUES (?, 'claude', ?, ?, 'app',"
            " 'claude-desktop', 'C:/demo', 'local_0000-demo')",
            (SESSION, "2026-10-31T10:00:00Z", "2026-10-31T10:00:00Z"),
        )
        self.conn.commit()

    def call(self, argument: dict, meta: dict | None = None) -> None:
        identity = calls.verify_mcp(
            meta if meta is not None else {"claudecode/toolUseId": TOOL_USE}, argument
        )
        with calls.bind(identity, "comment_work_item"):
            calls.call_id(self.conn, None)
        self.conn.commit()

    def where(self) -> tuple:
        return tuple(
            self.conn.execute(
                "SELECT opened_in, opened_host, opened_folder, host_session_id FROM sessions"
                " WHERE id = ?",
                (SESSION,),
            ).fetchone()
        )

    def test_a_confirmed_call_from_another_place_changes_only_opened_in(self) -> None:
        self.call({**HOOK, "place": "terminal"})
        self.assertEqual(("terminal", "claude-desktop", "C:/demo", "local_0000-demo"), self.where())

    def test_a_pair_s_place_moves_it_as_an_identity_s_did(self) -> None:
        identity = calls.verify_mcp(
            {"claudecode/toolUseId": TOOL_USE}, None, paired={**HOOK, "place": "terminal"}
        )
        with calls.bind(identity, "comment_work_item"):
            calls.call_id(self.conn, None)
        self.conn.commit()
        self.assertEqual(("terminal", "claude-desktop", "C:/demo", "local_0000-demo"), self.where())

    def test_a_call_that_names_no_place_or_the_same_one_changes_nothing(self) -> None:
        self.call(HOOK)
        self.call({**HOOK, "place": "app"})
        self.assertEqual(("app", "claude-desktop", "C:/demo", "local_0000-demo"), self.where())

    def test_an_unconfirmed_call_moves_no_place(self) -> None:
        self.call({**HOOK, "place": "terminal"}, meta={"claudecode/toolUseId": "toolu_other"})
        self.call({**HOOK, "place": "terminal"}, meta={})
        self.assertEqual("app", self.where()[0])


if __name__ == "__main__":
    unittest.main()
