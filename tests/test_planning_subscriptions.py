"""A session follows an item it does not hold, mutes one it holds, and lets both go.

These drive the write the way an agent makes it, through `apply_work_item_changes`
with a proved session, and read back what the card will draw from: who follows the
item. What a subscription makes the hook tell is in `test_hooks_agent_notices`.
"""

from __future__ import annotations

import os
import tempfile
import time
import unittest
from unittest import mock

from server import mcp_surface, store
from server.hooks import notify
from server.planning import api, calls, model, service, subscriptions, sweep

SESSION = "019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e"
CHILD = "019a3c2e-9999-7c11-9e0f-2f4b6d8a1c3e"
OTHER = "019a3c2e-7777-7c11-9e0f-2f4b6d8a1c3e"
ORCHESTRATOR = {"sessionId": SESSION}
SUBAGENT = {"sessionId": SESSION, "threadId": CHILD}
ELSEWHERE = {"sessionId": OTHER}


class Harness(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.space = service.create_planning_space(self.conn, name="Crew")
        self.ref = self.item("Watched")
        self.conn.commit()

    def item(self, title: str) -> str:
        return str(
            service.create_work_item(self.conn, space=self.space["key"], title=title)["reference"]
        )

    def agent(self, tool: str, meta: object = ORCHESTRATOR, **arguments: object) -> dict:
        answer = mcp_surface.run_tool_call(self.conn, tool, arguments, meta=meta)
        self.conn.commit()
        assert isinstance(answer, dict)
        return answer

    def subscribe(
        self, follows: object, meta: object = ORCHESTRATOR, ref: str | None = None
    ) -> str:
        answer = self.agent("apply_work_item_changes", meta, id=ref or self.ref, subscribe=follows)
        return str(answer["applied"]["subscribe"])

    def refused(self, meta: object, **groups: object) -> dict:
        with self.assertRaises((model.PlanningError, api.PlanningHttpError)) as caught:
            mcp_surface.run_tool_call(
                self.conn, "apply_work_item_changes", {"id": self.ref, **groups}, meta=meta
            )
        self.conn.rollback()
        error = api.error_response(caught.exception)[1]["error"]
        assert isinstance(error, dict)
        return error

    def followers(self, ref: str | None = None) -> list[dict]:
        return service.get_work_item(self.conn, ref or self.ref)["subscribers"]

    def rows(self) -> list[tuple]:
        return [
            tuple(row)
            for row in self.conn.execute(
                "SELECT session_id, agent_id, follows FROM work_item_subscriptions"
                " ORDER BY session_id, agent_id"
            )
        ]


class WriteTests(Harness):
    def test_a_subscription_is_listed_with_its_session_client_agent_and_time(self) -> None:
        before = service.get_work_item(self.conn, self.ref)
        self.assertEqual([], before["subscribers"])
        self.assertEqual(subscriptions.FOLLOWING, self.subscribe(True))
        self.assertEqual(subscriptions.FOLLOWING, self.subscribe(True, SUBAGENT))
        [mine, child] = self.followers()
        self.assertEqual(
            ({"session": SESSION, "client": "codex", "agent": None}, CHILD),
            ({key: mine[key] for key in ("session", "client", "agent")}, child["agent"]),
        )
        self.assertRegex(mine["since"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        after = service.get_work_item(self.conn, self.ref)
        self.assertEqual(
            (before["revision"], len(before["events"])),
            (after["revision"], len(after["events"])),
            "not a change to the item: no revision, no event",
        )

    def test_a_subscriber_is_labelled_as_the_claim_of_its_session_names_its_holder(self) -> None:
        """The label is what a claim by the same call records, whatever the handshake said."""

        hook = {"claudecode/toolUseId": "toolu_label"}
        long_id = "agent-" + "0123456789" * 5
        cases = {
            "a session that named another client": (ORCHESTRATOR, {}, "gemini-cli"),
            "a subagent": (SUBAGENT, {}, "codex"),
            "an agent id longer than a label carries": (
                {"sessionId": OTHER, "threadId": long_id},
                {},
                "codex",
            ),
            "a claude code session": (
                hook,
                {"_identity": {"session_id": CHILD, "tool_use_id": "toolu_label"}},
                "claude-code",
            ),
        }
        labels = {}
        for case, (meta, extra, client) in cases.items():
            with self.subTest(case):
                ref = self.item(case)
                self.conn.commit()
                for tool, group in (
                    ("apply_work_item_changes", {"subscribe": True}),
                    ("claim_work_item", {}),
                ):
                    mcp_surface.run_tool_call(
                        self.conn,
                        tool,
                        {"id": ref, **group, **extra},
                        meta=meta,
                        client=mcp_surface._Client(client),
                    )
                    self.conn.commit()
                held = service.get_work_item(self.conn, ref)["claim_ref"]
                [listed] = self.followers(ref)
                self.assertEqual(held, listed["label"])
                self.assertEqual(client, listed["client"], "the handshake's name is kept beside it")
                labels[case] = listed["label"]
        self.assertEqual(
            {
                "a session that named another client": f"codex (session {SESSION})",
                "a subagent": f"codex agent {CHILD} (session {SESSION})",
                "a claude code session": f"claude (session {CHILD})",
            },
            {case: label for case, label in labels.items() if "longer" not in case},
        )
        long = labels["an agent id longer than a label carries"]
        self.assertNotIn(long_id, long, "an id a label cannot carry is its digest")
        self.assertRegex(long, rf"^codex agent [0-9a-f]{{16}} \(session {OTHER}\)$")

    def test_the_tool_says_what_a_mute_lets_through_and_how_long_it_holds(self) -> None:
        """An agent reads the field's description, not this module: it says what the write does."""

        from server.planning import tools

        [apply] = [tool for tool in tools.TOOLS if tool["name"] == "apply_work_item_changes"]
        said = " ".join(apply["inputSchema"]["properties"]["subscribe"]["description"].split())
        for promise in (
            "a person's acts at its next call",
            "while it holds it",
            "the replies to its own awaits_reply",
        ):
            self.assertIn(promise, said)

    def test_asking_again_writes_nothing_and_another_session_stands_apart(self) -> None:
        self.subscribe(True)
        self.conn.execute("UPDATE work_item_subscriptions SET created_at = '2026-01-01T00:00:00Z'")
        self.conn.commit()
        self.subscribe(True)
        self.assertEqual("2026-01-01T00:00:00Z", self.followers()[0]["since"])
        self.subscribe(True, ELSEWHERE)
        self.assertEqual([SESSION, OTHER], [entry["session"] for entry in self.followers()])

    def test_false_forgets_an_item_not_held_and_mutes_one_held(self) -> None:
        self.subscribe(True)
        self.assertEqual(subscriptions.NOT_FOLLOWING, self.subscribe(False))
        self.assertEqual([], self.rows())
        self.agent("claim_work_item", id=self.ref)
        self.assertEqual(subscriptions.MUTED, self.subscribe(False))
        self.assertEqual([(SESSION, "", 0)], self.rows())
        self.assertEqual([], self.followers(), "a mute is not a subscriber")
        self.assertEqual(subscriptions.FOLLOWING, self.subscribe(True), "a mute is lifted")
        self.assertEqual([(SESSION, "", 1)], self.rows())

    def test_a_subagent_mutes_only_what_it_holds_itself(self) -> None:
        self.agent("apply_work_item_changes", id=self.ref, checklist={"items": ["one"]})
        step = service.get_work_item(self.conn, self.ref)["checklist"][0]["id"]
        self.agent("claim_work_item_checklist_item", SUBAGENT, id=self.ref, item_id=step)
        self.assertEqual(subscriptions.MUTED, self.subscribe(False, SUBAGENT))
        self.assertEqual(subscriptions.MUTED, self.subscribe(False), "its session holds the step")
        self.assertEqual(subscriptions.NOT_FOLLOWING, self.subscribe(False, ELSEWHERE))
        self.assertEqual([(SESSION, "", 0), (SESSION, CHILD, 0)], self.rows())

    def test_only_a_proved_agent_session_subscribes(self) -> None:
        error = self.refused(None, subscribe=True)
        self.assertIn("proved none", error["message"])
        with calls.bind(calls.browser(), "/api/planning/work-item/apply"):
            with self.assertRaises((model.PlanningError, api.PlanningHttpError)):
                api.handle_post(
                    self.conn, "/api/planning/work-item/apply", {"id": self.ref, "subscribe": True}
                )
        self.conn.rollback()
        error = self.refused(ORCHESTRATOR, subscribe="yes")
        self.assertEqual("subscribe must be a boolean", error["message"])
        self.assertEqual([], self.rows())

    def test_a_refused_step_after_it_takes_the_subscription_back(self) -> None:
        self.refused(ORCHESTRATOR, subscribe=True, checklist_ticks=[{"item_id": "nope"}])
        self.assertEqual([], self.rows())


class ContainerMuteTests(Harness):
    """Working under a goal or stage is holding it, so `false` mutes it; following one is not.

    Goal G holds stage S with task T; goal H holds task U, which is elsewhere.
    """

    def setUp(self) -> None:
        super().setUp()
        key = self.space["key"]
        self.goal = self.made(key, "G", "goal")
        self.stage = self.made(key, "S", "stage", self.goal)
        self.task = self.made(key, "T", parent=self.stage)
        self.other = self.made(key, "H", "goal")
        self.elsewhere = self.made(key, "U", parent=self.other)

    def made(self, key: str, title: str, kind: str = "task", parent: str | None = None) -> str:
        made = service.create_work_item(self.conn, space=key, title=title, kind=kind, parent=parent)
        self.conn.commit()
        return str(made["reference"])

    def test_false_mutes_a_goal_and_a_stage_a_claim_under_them_holds(self) -> None:
        self.agent("claim_work_item", id=self.task)
        self.assertEqual(subscriptions.MUTED, self.subscribe(False, ref=self.goal))
        self.assertEqual(subscriptions.MUTED, self.subscribe(False, ref=self.stage))
        self.assertEqual([(SESSION, "", 0), (SESSION, "", 0)], self.rows())
        self.assertEqual([], self.followers(self.goal), "a mute is not a subscriber")
        self.assertEqual(subscriptions.NOT_FOLLOWING, self.subscribe(False, ELSEWHERE, self.goal))
        self.assertEqual(subscriptions.FOLLOWING, self.subscribe(True, ref=self.goal), "lifted")

    def test_a_subagent_mutes_a_goal_only_over_what_it_holds_itself(self) -> None:
        self.agent("apply_work_item_changes", id=self.task, checklist={"items": ["one"]})
        step = service.get_work_item(self.conn, self.task)["checklist"][0]["id"]
        self.agent("claim_work_item_checklist_item", SUBAGENT, id=self.task, item_id=step)
        self.assertEqual(subscriptions.MUTED, self.subscribe(False, SUBAGENT, self.goal))
        self.assertEqual(
            subscriptions.MUTED, self.subscribe(False, ref=self.goal), "its session holds the step"
        )
        another = {"sessionId": SESSION, "threadId": OTHER}
        self.assertEqual(subscriptions.NOT_FOLLOWING, self.subscribe(False, another, self.goal))
        self.agent(
            "apply_work_item_changes",
            SUBAGENT,
            id=self.task,
            checklist_ticks=[{"item_id": step, "evidence": {"skip": "Done by hand"}}],
        )
        self.assertEqual(
            subscriptions.NOT_FOLLOWING,
            self.subscribe(False, SUBAGENT, self.stage),
            "a step done holds nothing",
        )

    def test_false_forgets_a_goal_only_followed_or_with_work_held_elsewhere(self) -> None:
        self.assertEqual(subscriptions.FOLLOWING, self.subscribe(True, ref=self.goal))
        self.assertEqual(subscriptions.NOT_FOLLOWING, self.subscribe(False, ref=self.goal))
        self.assertEqual([], self.rows(), "following alone is no hold: the row goes")
        self.agent("claim_work_item", id=self.elsewhere)
        self.assertEqual(subscriptions.NOT_FOLLOWING, self.subscribe(False, ref=self.goal))
        self.assertEqual([], self.rows())


class LifetimeTests(Harness):
    def ended(self, hours: float) -> None:
        self.conn.execute(
            "UPDATE sessions SET status = 'ended',"
            " ended_at = strftime('%Y-%m-%dT%H:%M:%SZ','now',?) WHERE id = ?",
            (f"-{int(hours * 60)} minutes", SESSION),
        )
        self.conn.commit()

    def sweep(self) -> None:
        sweep.run_pass(self.conn)

    def test_a_session_ended_within_its_grace_still_follows(self) -> None:
        self.subscribe(True)
        self.ended(1)
        self.sweep()
        self.assertEqual([SESSION], [entry["session"] for entry in self.followers()])

    def test_a_lapsed_session_is_read_as_gone_and_swept_with_the_claims(self) -> None:
        self.subscribe(True)
        self.agent("claim_work_item", id=self.ref)
        self.subscribe(False, ref=self.ref)
        other = self.item("Followed elsewhere")
        self.conn.commit()
        self.subscribe(True, ELSEWHERE, ref=other)
        self.ended(13)
        self.assertEqual([], self.followers(), "read as gone before any sweep")
        self.sweep()
        self.assertEqual([(OTHER, "", 1)], self.rows(), "the mute went too; the live one stays")
        self.assertEqual("", service.get_work_item(self.conn, self.ref)["claim_ref"])

    def test_a_silent_session_lapses_after_its_quiet_period(self) -> None:
        self.subscribe(True)
        self.conn.execute(
            "UPDATE sessions SET last_seen = strftime('%Y-%m-%dT%H:%M:%SZ','now','-15 days')"
        )
        self.conn.commit()
        self.assertEqual([], self.followers())
        self.sweep()
        self.assertEqual([], self.rows())

    def test_a_subscription_keeps_its_own_fourteen_days_of_silence(self) -> None:
        # A lease lapses after three days; a subscription is kept for fourteen,
        # here and in the hook, which reads the rule from its own SQL.
        self.subscribe(True)
        self.subscribe(True, ELSEWHERE)
        silent = {SESSION: "-4 days", OTHER: "-20161 minutes"}  # 14 days and a minute
        for session, quiet in silent.items():
            self.conn.execute(
                "UPDATE sessions SET last_seen = strftime('%Y-%m-%dT%H:%M:%SZ','now',?)"
                " WHERE id = ?",
                (quiet, session),
            )
        self.conn.commit()
        self.sweep()
        self.assertEqual([(SESSION, "", 1)], self.rows())
        now = time.time()
        cutoffs = (
            time.strftime(
                "%Y-%m-%dT%H:%M:%S", time.gmtime(now - notify.SUBSCRIPTION_QUIET_SECONDS)
            ),
            time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - notify.ENDED_GRACE_SECONDS)),
        )
        stands = {
            session: bool(
                self.conn.execute("SELECT " + notify._STANDS, (session, *cutoffs)).fetchone()[0]
            )
            for session in silent
        }
        self.assertEqual({SESSION: True, OTHER: False}, stands)

    def test_a_merge_carries_it_to_the_survivor_and_the_item_takes_it_away(self) -> None:
        survivor = self.item("Survivor")
        self.conn.commit()
        self.subscribe(True)
        self.subscribe(True, ELSEWHERE)
        self.subscribe(True, ELSEWHERE, ref=survivor)
        self.agent("merge_work_items", id=survivor, items=[self.ref])
        self.assertEqual([], self.followers())
        self.assertEqual([SESSION, OTHER], [entry["session"] for entry in self.followers(survivor)])
        service.delete_work_item(self.conn, survivor)
        self.conn.commit()
        self.assertEqual([], self.rows())


if __name__ == "__main__":
    unittest.main()
