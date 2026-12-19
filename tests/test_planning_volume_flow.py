"""The flow of the Volumes read: a scope's work day by day, and its pace.

The registry binds `app` to MAIN and `lib` to ALPHA (`test_planning_volumes`). Items
are placed straight in SQL with the moments each case needs; questions are asked and
answered through the real calls, a person's under the identity the HTTP surface binds
(`calls.browser()`), an agent's through its tool; commits are rows of the commit
tables. Each expected day is counted by hand from the moments written here, on the
clock of a caller three hours east of UTC unless a case says otherwise.
"""

from __future__ import annotations

import unittest
from datetime import UTC, datetime
from unittest import mock

from server import mcp_surface
from server.planning import api, calls, chain
from tests.test_planning_questions import CHOICE
from tests.test_planning_volumes import VolumesCase

#: The days of the period of `PERIOD`, on the caller's clock.
DAYS = tuple(f"2026-11-{day}" for day in range(10, 17))
MEASURES = ("created", "closed", "decisions", "commits")


class FlowCase(VolumesCase):
    def flow(self, space: str = "MAIN", **more: str) -> dict:
        return self.volumes(space, **more)["flow"]

    @staticmethod
    def busy(flow: dict) -> dict[str, dict[str, int]]:
        """The days with anything in them, each with its four counts."""

        return {
            day["day"]: {measure: day[measure] for measure in MEASURES}
            for day in flow["days"]
            if any(day[measure] for measure in MEASURES)
        }

    # -- questions -------------------------------------------------------------

    def ask(self, name: str) -> dict:
        space, _, short = name.partition(":")
        answer = mcp_surface.call_tool(
            self.conn,
            "create_work_item_request",
            {
                "id": self.trees[space].refs[short],
                "kind": "decision",
                "prompt": "Which way?",
                "fields": [CHOICE],
                "author": "asking-agent",
            },
        )
        self.conn.commit()
        return answer

    def by_person(self, operation: str, request: dict, **others: object) -> dict:
        path = f"/api/planning/request/{operation}"
        with calls.bind(calls.browser(), path):
            answer = api.handle_post(
                self.conn,
                path,
                {"id": request["request_id"], "expected_revision": request["revision"], **others},
            )
        self.conn.commit()
        assert answer is not None
        return answer[1]

    def by_agent(self, request: dict, path: str, **others: object) -> dict:
        answer = mcp_surface.call_tool(
            self.conn,
            "answer_work_item_request",
            {
                "id": request["request_id"],
                "answers": {"path": path},
                "expected_revision": request["revision"],
                "author": "an-agent",
                **others,
            },
        )
        self.conn.commit()
        return answer

    def closed_at(self, request: dict, stamp: str) -> None:
        """Put the moment a request was last answered or declined on the day the case needs."""

        self.conn.execute(
            "UPDATE work_item_requests SET resolved_at = ? WHERE request_id = ?",
            (stamp, request["request_id"]),
        )
        self.conn.commit()

    # -- commits ---------------------------------------------------------------

    def commit(
        self,
        project: str | None,
        hash_text: str,
        made: str,
        *,
        attached: tuple[str, ...] = (),
        rewritten_to: int | None = None,
    ) -> int:
        """A commit a session reported, made at `made`, attached to the named items."""

        found = self.conn.execute(
            "INSERT INTO commits(project_id, hash, committed_at, session_id, reported_at,"
            " rewritten_to) VALUES (?, ?, ?, 'sess-a', '2026-11-20T00:00:00Z', ?)",
            (project, hash_text, made, rewritten_to),
        ).lastrowid
        assert found is not None
        for identity in self.ids(*attached):
            self.conn.execute(
                "INSERT INTO work_item_commits(work_item_id, commit_id, attached_by)"
                " VALUES (?, ?, 'manual')",
                (identity, found),
            )
        return found


class DayTests(FlowCase):
    def test_a_day_can_gain_half_an_hour(self) -> None:
        for i, stamp in enumerate(("2026-04-05T13:29:59Z", "2026-04-05T13:30:00Z")):
            self.place("MAIN", f"t{i}", created=stamp, state="done", entries=(stamp,))
        self.conn.commit()
        days = {"from": "2026-04-05", "to": "2026-04-06"}
        report = self.volumes("MAIN", **days, utc_offset="660", day_offsets="0:660,29588580:630")
        self.assertEqual("2026-04-06T00:00:00+10:30", report["period"]["to"])
        self.assertEqual(1, report["flow"]["totals"]["closed"])
        self.assertEqual(1, self.categories(report)["completed"]["tasks"])
        self.assertEqual(2, self.flow(**days, utc_offset="0")["totals"]["closed"])

    def test_a_missing_midnight_and_a_skipped_date(self) -> None:
        times = {"from": "2018-11-04", "to": "2018-11-05", "utc_offset": "-120"}
        result = self.volumes("MAIN", **times, day_offsets="0:-180,25688340:-120")
        self.assertEqual("2018-11-04T01:00:00-02:00", result["period"]["from"])
        across = {
            "from": "2011-12-29",
            "to": "2012-01-01",
            "utc_offset": "-600",
            "day_offsets": "0:-600,22087320:840",
        }
        self.assertEqual(
            ["2011-12-29", "2011-12-31"], [day["day"] for day in self.flow(**across)["days"]]
        )
        self.assertIn(
            "day_offsets", self.refused({**across, "scope_kind": "global", "to": "2011-12-30"})
        )

    def test_the_limit_counts_calendar_days_including_a_long_one(self) -> None:
        params = {
            "from": "2020-04-07",
            "to": "2026-11-02",
            "utc_offset": "-240",
            "day_offsets": "0:-240,29891880:-300",
        }
        self.assertEqual(2400, len(self.flow(**params)["days"]))
        self.assertIn(
            "2400", self.refused({**params, "scope_kind": "global", "from": "2020-04-06"})
        )

    def test_calendar_changes_apply_to_each_day_and_the_whole_read(self) -> None:
        # Two changes at 01:00 UTC. The first Sunday has 23 hours, the second has 25.
        changes = "0:60,29579100:120,29881500:60"
        for i, stamp in enumerate(
            (
                "03-28T22:59:59.999999",
                "03-28T23:00:00",
                "03-29T21:59:59.999999",
                "03-29T22:00:00",
                "10-24T21:59:59",
                "10-24T22:00:00",
                "10-25T00:30:00",
                "10-25T01:30:00",
                "10-25T22:59:59",
                "10-25T23:00:00",
            )
        ):
            moment = f"2026-{stamp}Z"
            self.place(
                "MAIN",
                f"t{i}",
                state="cancelled" if i == 7 else "done",
                created=moment,
                entries=(moment,),
            )
        self.place(
            "MAIN",
            "again",
            state="dev",
            created="2026-03-29T18:00:00Z",
            entries=("2026-03-29T22:00:00Z",),
        )
        self.conn.commit()
        for day, after, offset, done, cancelled, created, beginning, end in (
            ("03-29", "03-30", "60", 2, 0, 3, "+01:00", "+02:00"),
            ("10-25", "10-26", "120", 3, 1, 4, "+02:00", "+01:00"),
        ):
            request = {"from": f"2026-{day}", "to": f"2026-{after}", "utc_offset": offset}
            result = self.volumes("MAIN", day_offsets=changes, **request)
            self.assertEqual(f"2026-{day}T00:00:00{beginning}", result["period"]["from"])
            self.assertEqual(f"2026-{after}T00:00:00{end}", result["period"]["to"])
            categories = self.categories(result)
            self.assertEqual(done, categories["completed"]["tasks"])
            self.assertEqual(cancelled, categories["cancelled"]["tasks"])
            totals = {"created": created, "closed": done + cancelled, "decisions": 0, "commits": 0}
            self.assertEqual([{"day": f"2026-{day}", **totals}], result["flow"]["days"])
            self.assertEqual(totals, result["flow"]["totals"])
        # Fixed-offset callers still count the extra hour on the short day.
        fixed = self.flow(**{"from": "2026-03-29", "to": "2026-03-30", "utc_offset": "60"})
        self.assertEqual(3, fixed["totals"]["closed"])
        with mock.patch.object(
            chain, "utc_now", return_value=datetime(2026, 10, 30, 23, 30, tzinfo=UTC)
        ):
            spring = self.flow(
                **{
                    "from": "2026-03-01",
                    "to": "2026-04-01",
                    "utc_offset": "60",
                    "day_offsets": changes,
                }
            )
        self.assertEqual(31, len(spring["days"]))
        self.assertEqual([1, 2, 1], [row["closed"] for row in spring["days"][27:30]])
        self.assertEqual(4, spring["totals"]["closed"])
        self.assertEqual(5, spring["totals"]["created"])
        self.assertEqual(5, spring["pace"]["recent"]["closed"])
        self.assertEqual([1, 2, 1, 1, 4, 1], [row["closed"] for row in spring["pace"]["series"]])

    def test_days_count_the_store_in_the_callers_day(self) -> None:
        # Tasks: created and closed on both sides of the caller's midnight, 21:00 UTC.
        self.place("MAIN", "t1", state="triage", created="2026-11-10T21:30:00Z")
        self.place(
            "MAIN",
            "t2",
            state="done",
            created="2026-11-05T10:00:00Z",
            entries=("2026-11-12T20:59:00Z",),
        )
        self.place(
            "MAIN",
            "t3",
            state="cancelled",
            created="2026-11-12T22:00:00Z",
            entries=("2026-11-13T21:00:00Z",),
        )
        # Closed at 23:00 on the 9th for the caller, before the period.
        self.place(
            "MAIN",
            "t4",
            state="done",
            created="2026-11-01T10:00:00Z",
            entries=("2026-11-09T20:00:00Z",),
        )
        # Created at the period's end, which the period does not hold.
        self.place("MAIN", "t5", state="triage", created="2026-11-16T21:00:00Z")
        # A task of another space naming the space's project counts; one naming another does not.
        self.place(
            "ALPHA",
            "u",
            state="done",
            projects=("app",),
            created="2026-11-14T08:00:00Z",
            entries=("2026-11-15T09:00:00Z",),
        )
        self.place("ALPHA", "v", state="triage", projects=("lib",), created="2026-11-14T09:00:00Z")
        # Goals made and closed in the period are no work flowing.
        self.place("MAIN", "G", kind="goal", state="triage", created="2026-11-11T08:00:00Z")
        self.place(
            "MAIN",
            "H",
            kind="goal",
            state="done",
            created="2026-11-11T09:00:00Z",
            entries=("2026-11-12T10:00:00Z",),
        )
        self.conn.commit()

        # Two questions the owner closed in the interface, one an agent answered, and one
        # the owner answered on an item outside the scope.
        answered = self.by_person("answer", self.ask("MAIN:t1"), answers={"path": "keep"})
        self.closed_at(answered, "2026-11-11T12:00:00Z")
        declined = self.by_person("decline", self.ask("MAIN:t1"))
        self.closed_at(declined, "2026-11-13T21:30:00Z")
        by_agent = self.by_agent(self.ask("MAIN:t1"), "keep")
        self.closed_at(by_agent, "2026-11-12T12:00:00Z")
        outside = self.by_person("answer", self.ask("ALPHA:v"), answers={"path": "keep"})
        self.closed_at(outside, "2026-11-12T12:00:00Z")

        # Commits: made at their own offsets, attached, rewritten, of no known repository,
        # on no card of the space's project and of another space's.
        first = self.commit(
            "app", "a1" * 20, "2026-11-12T23:30:00+03:00", attached=("MAIN:t1", "MAIN:t2")
        )
        self.commit("app", "b2" * 20, "2026-11-13T22:00:00+05:00", attached=("ALPHA:u",))
        self.commit(None, "3f2a9c1", "2026-11-12T10:00:00Z", attached=("MAIN:t1",))
        self.commit(
            "app", "c3" * 20, "2026-11-12T10:00:00Z", attached=("MAIN:t1",), rewritten_to=first
        )
        self.commit("app", "d4" * 20, "2026-11-15T10:00:00Z")
        self.commit("lib", "e5" * 20, "2026-11-15T10:00:00Z")
        self.commit("app", "f6" * 20, "2026-11-14T10:00:00Z", attached=("ALPHA:v",))
        self.commit("app", "a7" * 20, "2026-11-09T20:00:00Z", attached=("MAIN:t1",))
        self.conn.commit()

        flow = self.flow()
        self.assertEqual(list(DAYS), [day["day"] for day in flow["days"]])
        quiet = dict.fromkeys(MEASURES, 0)
        self.assertEqual(
            {
                "2026-11-11": {**quiet, "created": 1, "decisions": 1},
                "2026-11-12": {**quiet, "closed": 1, "commits": 1},
                "2026-11-13": {**quiet, "created": 1, "commits": 1},
                "2026-11-14": {**quiet, "created": 1, "closed": 1, "decisions": 1},
                "2026-11-15": {**quiet, "closed": 1, "commits": 1},
            },
            self.busy(flow),
        )
        self.assertEqual({"created": 3, "closed": 3, "decisions": 2, "commits": 3}, flow["totals"])
        self.assertEqual(
            flow["totals"],
            {measure: sum(day[measure] for day in flow["days"]) for measure in MEASURES},
        )
        # Open now: t1 and t5 of the space; u is done, v outside it.
        self.assertEqual(2, flow["pace"]["open"])


class DecisionTests(FlowCase):
    def test_an_agents_answer_and_a_changed_one_are_no_decisions_of_the_owner(self) -> None:
        self.place("MAIN", "t", state="triage", created="2026-11-01T10:00:00Z")
        self.conn.commit()
        # The owner answers and then changes the answer: one decision, not two.
        changed = self.by_person("answer", self.ask("MAIN:t"), answers={"path": "keep"})
        changed = self.by_person("change", changed, answers={"path": "drop"})
        self.closed_at(changed, "2026-11-12T12:00:00Z")
        # An agent answers: no decision of the owner.
        agents = self.by_agent(self.ask("MAIN:t"), "keep")
        self.closed_at(agents, "2026-11-12T12:00:00Z")
        # The owner answers and an agent changes it: the latest call says whose it is.
        taken_over = self.by_person("answer", self.ask("MAIN:t"), answers={"path": "keep"})
        taken_over = self.by_agent(taken_over, "drop", change=True)
        self.closed_at(taken_over, "2026-11-12T12:00:00Z")
        self.assertEqual(
            {"2026-11-12": 1},
            {day["day"]: day["decisions"] for day in self.flow()["days"] if day["decisions"]},
        )


class FilterTests(FlowCase):
    def test_a_filter_keeps_the_flow_of_its_tasks(self) -> None:
        # A bug and a task created on the 12th, each with an owner's decision and an attached
        # commit that day, both done that day; open, a bug and a task made before the period.
        for name, kind in (("x", "bug"), ("y", "task")):
            self.place("MAIN", name, kind=kind, created="2026-11-12T08:00:00Z")
        self.place("MAIN", "z", kind="bug", created="2026-11-01T08:00:00Z")
        self.place("MAIN", "w", kind="task", created="2026-11-01T09:00:00Z")
        self.conn.commit()
        for name, digits in (("x", "a1"), ("y", "b2")):
            decided = self.by_person("answer", self.ask(f"MAIN:{name}"), answers={"path": "keep"})
            self.closed_at(decided, "2026-11-12T13:00:00Z")
            self.commit("app", digits * 20, "2026-11-12T10:00:00Z", attached=(f"MAIN:{name}",))
            self.trees["MAIN"].move(name, "done", started=True)
            self.conn.execute(
                "INSERT INTO work_item_events(work_item_id, action, detail, author, created_at)"
                " VALUES (?, 'transitioned', 'done', 'case', '2026-11-12T15:00:00Z')",
                tuple(self.ids(f"MAIN:{name}")),
            )
        # A commit on no card of the space's project, made the same day.
        self.commit("app", "c3" * 20, "2026-11-12T11:00:00Z")
        self.conn.commit()

        quiet = dict.fromkeys(MEASURES, 0)
        bugs = self.flow(kind="bug")
        self.assertEqual(
            {"2026-11-12": {**quiet, "created": 1, "closed": 1, "decisions": 1, "commits": 1}},
            self.busy(bugs),
        )
        self.assertEqual(1, bugs["pace"]["open"])
        # Without the filter both tasks flow, with the commit on no card besides.
        self.assertEqual(
            {"2026-11-12": {**quiet, "created": 2, "closed": 2, "decisions": 2, "commits": 3}},
            self.busy(self.flow()),
        )
        self.assertEqual(2, self.flow()["pace"]["open"])


class PaceTests(FlowCase):
    def test_pace_is_the_chains_shape(self) -> None:
        self.place("MAIN", "G", kind="goal", state="container")
        self.place(
            "MAIN",
            "a",
            state="done",
            parent="G",
            created="2026-11-10T08:00:00Z",
            entries=("2026-11-12T23:30:00Z",),
        )
        self.place("MAIN", "b", state="ready", parent="G", created="2026-11-11T08:00:00Z")
        self.place(
            "MAIN",
            "c",
            state="cancelled",
            parent="G",
            created="2026-11-13T08:00:00Z",
            entries=("2026-11-14T08:00:00Z",),
        )
        self.place(
            "MAIN", "d", state="dev", parent="G", started=True, created="2026-11-14T23:30:00Z"
        )
        self.conn.commit()
        with mock.patch.object(chain, "utc_now", lambda: datetime(2026, 11, 15, 12, tzinfo=UTC)):
            read = chain.chain(self.conn, self.trees["MAIN"].refs["G"], "tree")
            pace = self.flow(utc_offset="0")["pace"]
        self.assertEqual(
            {"open": read["open"], "recent": read["recent"], "series": read["series"]}, pace
        )
        self.assertEqual(2, pace["open"])
        self.assertEqual({"days": 7, "created": 4, "closed": 2, "trend": "growing"}, pace["recent"])


if __name__ == "__main__":
    unittest.main()
