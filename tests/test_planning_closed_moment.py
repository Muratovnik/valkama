"""A finished item closed at one moment, whichever read gives it.

That moment is when it last entered its finished state: its last `created`,
`transitioned` or `opened` event in history order, or its creation when the history
holds none (`standing.ENTERED_AT`). The full record, the brief of a list, a chain's
member and the Volumes read all give it, so a card's close date, a chain's pace and the
Work filter's «Closed in a period» agree with the Volumes count. Three tasks under one
accepted goal of MAIN: one filed straight into Done that never moved and was edited
after the period, one closed, reopened and closed again, and one still open. Their
moments are written here, so each expected day is counted by hand.
"""

from __future__ import annotations

import json
import unittest

from server.planning import chain, read_model, service, standing, views
from tests.test_planning_volumes import VolumesCase

#: Where each task's history stands, the period being 2026-11-10 to 2026-11-16 at UTC+3.
FILED = "2026-11-12T10:00:00Z"
LATER = "2026-11-25T10:00:00Z"
FIRST_CLOSE = "2026-11-05T10:00:00Z"
REOPENED = "2026-11-06T10:00:00Z"
SECOND_CLOSE = "2026-11-14T10:00:00Z"
OPENED = "2026-11-13T10:00:00Z"


class ClosedMomentTests(VolumesCase):
    def setUp(self) -> None:
        super().setUp()
        self.place("MAIN", "goal", kind="goal", state="container")
        self.filed = self.place("MAIN", "filed", parent="goal", state="done", created=FILED)
        self.reclosed = self.place(
            "MAIN",
            "reclosed",
            parent="goal",
            state="done",
            entries=(FIRST_CLOSE, REOPENED, SECOND_CLOSE),
        )
        self.open = self.place("MAIN", "open", parent="goal", state="ready", entries=(OPENED,))
        self.conn.commit()
        # An edit after the period writes the item, but it is no state entry.
        service.update_work_item(self.conn, self.trees["MAIN"].refs["filed"], title="Renamed")
        self.conn.execute(
            "UPDATE work_items SET updated_at = ? WHERE work_item_id = ?", (LATER, self.filed)
        )
        self.conn.commit()

    def reads(self) -> dict[str, dict[str, str | None]]:
        """Each task's `closed_at` by the read that gives it: record, brief and chain member."""

        refs = self.trees["MAIN"].refs
        names = {refs[name]: name for name in ("filed", "reclosed", "open")}
        briefs = {
            names[row["reference"]]: row["closed_at"]
            for row in service.list_work_items(self.conn, space="MAIN", limit=None)
            if row["reference"] in names
        }
        members = {
            names[member["reference"]]: member["closed_at"]
            for member in chain.chain(self.conn, refs["goal"], "chain")["members"]
        }
        return {
            name: {
                "record": service.get_work_item(self.conn, ref)["closed_at"],
                "brief": briefs[name],
                "member": members[name],
            }
            for ref, name in names.items()
        }

    def test_every_read_gives_the_moment_it_last_entered_its_finished_state(self) -> None:
        reads = self.reads()
        self.assertEqual(
            {
                "filed": dict.fromkeys(("record", "brief", "member"), FILED),
                "reclosed": dict.fromkeys(("record", "brief", "member"), SECOND_CLOSE),
                "open": dict.fromkeys(("record", "brief", "member")),
            },
            reads,
        )
        rows = self.conn.execute(
            "SELECT * FROM work_items WHERE work_item_id IN (?, ?)", (self.filed, self.reclosed)
        ).fetchall()
        entered = standing.entered(self.conn, rows)
        self.assertEqual(
            (entered[self.filed], entered[self.reclosed]),
            (reads["filed"]["record"], reads["reclosed"]["record"]),
        )

    def test_space_waiting_clocks_follow_state_and_recorded_work_independently(self) -> None:
        def visible():
            return {
                item["work_item_id"]: item.get("timing")
                for item in views.planning_payload(self.conn, space="MAIN")["work_items"]
            }

        self.conn.execute(
            "UPDATE work_items SET created_at=? WHERE work_item_id=?", (FIRST_CLOSE, self.open)
        )
        self.assertEqual(OPENED, visible()[self.open]["state_since"])
        self.conn.execute(
            "INSERT INTO work_item_comments(work_item_id, body, created_at) VALUES(?, 'Owner reply', ?)",
            (self.open, SECOND_CLOSE),
        )
        self.conn.execute(
            "INSERT INTO work_item_events(work_item_id, action, created_at)"
            " VALUES(?, 'execution_attached', ?)",
            (self.open, LATER),
        )
        self.conn.execute(
            "UPDATE work_items SET updated_at=? WHERE work_item_id=?", (LATER, self.open)
        )
        self.conn.commit()
        self.assertEqual(
            {"state_since": OPENED, "last_activity_at": SECOND_CLOSE}, visible()[self.open]
        )
        before = self.conn.total_changes
        again = visible()
        self.assertEqual(before, self.conn.total_changes)
        self.assertEqual(SECOND_CLOSE, again[self.open]["last_activity_at"])
        self.assertIsNone(again[self.reclosed])
        goal = service.get_work_item(self.conn, self.trees["MAIN"].refs["goal"])
        self.assertIsNone(again[goal["work_item_id"]]["state_since"])

    def test_link_advances_only_activity_then_transition_resets_both_clocks(self) -> None:
        refs = self.trees["MAIN"].refs
        ref = refs["open"]

        def verify(action: str, activity: str, entered: str) -> None:
            history = service.get_work_item(self.conn, ref)["events"]
            self.assertEqual((action, activity), (history[-1]["action"], history[-1]["at"]))
            items = views.planning_payload(self.conn, space="MAIN")["work_items"]
            item = next(row for row in items if row["reference"] == ref)
            self.assertEqual({"state_since": entered, "last_activity_at": activity}, item["timing"])

        def date_event(action: str, stamp: str) -> None:
            self.conn.execute(
                "UPDATE work_item_events SET created_at=? WHERE work_item_id=? AND action=?"
                " AND id=(SELECT MAX(id) FROM work_item_events WHERE work_item_id=?)",
                (stamp, self.open, action, self.open),
            )
            self.conn.commit()

        service.link_work_items(self.conn, ref, refs["filed"], "relates-to")
        date_event("linked", "2027-01-10T10:00:00Z")
        verify("linked", "2027-01-10T10:00:00Z", OPENED)
        service.link_work_items(self.conn, ref, refs["reclosed"], "relates-to")
        date_event("linked", "2027-01-14T10:00:00Z")
        verify("linked", "2027-01-14T10:00:00Z", OPENED)
        service.claim_work_item(self.conn, ref, author="worker")
        date_event("transitioned", "2027-01-14T11:00:00Z")
        verify("transitioned", "2027-01-14T11:00:00Z", "2027-01-14T11:00:00Z")

    def test_the_volumes_read_counts_each_on_the_day_its_closed_at_falls_on(self) -> None:
        volumes = self.volumes("MAIN")
        closed = {day["day"]: day["closed"] for day in volumes["flow"]["days"] if day["closed"]}
        # At UTC+3 the filed task closed on the 12th and the reclosed one on the 14th; the
        # first close and the edit fall outside the period.
        self.assertEqual({"2026-11-12": 1, "2026-11-14": 1}, closed)
        self.assertEqual(2, self.categories(volumes)["completed"]["tasks"])

    def test_the_read_of_many_closes_opens_no_row_of_the_history(self) -> None:
        # The history is the store's largest table, and a list of a space reads the close of
        # every finished item: a page of the table for each event of theirs is what it cost.
        ids = json.dumps([self.filed, self.reclosed])
        steps = [
            str(row[3])
            for row in self.conn.execute("EXPLAIN QUERY PLAN " + read_model._CLOSINGS, (ids, ids))
        ]
        history = [step for step in steps if "work_item_events" in step]
        self.assertEqual(3, len(history), steps)
        for step in history:
            self.assertIn("COVERING INDEX", step)


if __name__ == "__main__":
    unittest.main()


class RepeatedCloseTests(VolumesCase):
    """A move into the finished state an item already stands in is no new entry.

    A held task closes in the period; the same close sent again after the period must
    keep its moment, its last holder and its history, so the Volumes read and the
    «Closed in a period» filter still find it in the period. A reopen and a second close
    is a new entry, and so is a move from one finished state into another.
    """

    def setUp(self) -> None:
        super().setUp()
        self.place("MAIN", "goal", kind="goal", state="container")
        self.held = self.place("MAIN", "held", parent="goal", state="dev", holder="worker")
        self.conn.commit()
        self.ref = self.trees["MAIN"].refs["held"]
        service.set_summary(self.conn, self.ref, {"done": "Built", "next": "Nothing"})
        self.move("done")
        # The close happened inside the period; any write from now on comes after it.
        self.conn.execute(
            "UPDATE work_item_events SET created_at = ? WHERE work_item_id = ?"
            " AND action = 'transitioned'",
            (SECOND_CLOSE, self.held),
        )
        self.conn.commit()

    def move(self, state: str) -> dict:
        return service.transition_work_item(self.conn, self.ref, state, author="worker")

    def record(self) -> dict:
        return service.get_work_item(self.conn, self.ref)

    def closed_days(self) -> dict[str, int]:
        flow = self.volumes("MAIN")["flow"]["days"]
        return {day["day"]: day["closed"] for day in flow if day["closed"]}

    def test_a_repeated_close_keeps_the_moment_the_holder_and_the_history(self) -> None:
        before = self.record()
        self.assertEqual((SECOND_CLOSE, "worker"), (before["closed_at"], before["last_claim_ref"]))

        answer = self.move("done")

        after = self.record()
        self.assertEqual("done", answer["state"]["key"])
        self.assertEqual(
            (SECOND_CLOSE, "worker", before["revision"]),
            (after["closed_at"], after["last_claim_ref"], after["revision"]),
        )
        self.assertEqual(before["events"], after["events"])
        self.assertEqual({"2026-11-14": 1}, self.closed_days())

    def test_a_reopen_and_a_second_close_are_new_entries(self) -> None:
        self.move("ready")
        closed = self.move("done")

        self.assertNotEqual(SECOND_CLOSE, closed["closed_at"])
        self.assertEqual({}, self.closed_days())

    def test_a_move_between_finished_states_is_a_new_entry(self) -> None:
        moved = self.move("cancelled")

        self.assertEqual("cancelled", moved["state"]["key"])
        self.assertNotEqual(SECOND_CLOSE, moved["closed_at"])
        self.assertEqual({}, self.closed_days())
