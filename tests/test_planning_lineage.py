import sqlite3
import unittest
from contextlib import closing

from server.planning import event_detail, lineage


class LineageTests(unittest.TestCase):
    def test_each_member_once_in_a_damaged_tree(self) -> None:
        with closing(sqlite3.connect(":memory:")) as conn:
            conn.execute("CREATE TABLE work_items(work_item_id,parent_id)")
            conn.executemany(
                "INSERT INTO work_items VALUES(?,?)", [("a", "b"), ("b", "a"), ("c", "b")]
            )
            for cte, expected in [
                (lineage.down("t", "SELECT ?"), ["a", "b", "c"]),
                (lineage.up("t", "SELECT ?"), ["a", "b"]),
            ]:
                conn.set_progress_handler(lambda: 1, 10000)
                self.assertCountEqual(
                    expected,
                    [
                        r[0]
                        for r in conn.execute("WITH RECURSIVE " + cte + " SELECT id FROM t", ("a",))
                    ],
                )
            self.assertEqual({"b", "c"}, lineage.descendants("a", {"a": ["b"], "b": ["a", "c"]}))

    def test_ancestor_order_in_a_cycle(self) -> None:
        parents = {"a": "b", "b": "c", "c": "a"}
        self.assertEqual(["b", "c"], list(lineage.ancestors("a", parents.get)))

    def test_event_state_keeps_the_rest_of_the_reason(self) -> None:
        with closing(sqlite3.connect(":memory:")) as conn:
            for detail, reason in [
                ("done", ""),
                ("done: why: now", "why: now"),
                ("done:why", "why"),
            ]:
                self.assertEqual(("done", reason), event_detail.event_parts(detail))
                row = conn.execute(
                    "SELECT " + event_detail.STATE_KEY_SQL + " FROM (SELECT ? AS detail) e",
                    (detail,),
                ).fetchone()
                self.assertEqual(("done",), row)
