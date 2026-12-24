"""Which label an answer names to an agent that gathers a topic by words.

A label's name in a query is mostly just a word, so the search names it only when its
own rows agree: half of them and at least three carry it, and three open items more
carry it that the page does not show.
"""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import mcp_surface, store
from server.planning import participation, service


class LabelTopicTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": str(Path(directory.name) / "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Main", key="MAIN")

    def add(self, title: str, *labels: str, count: int = 1, space: str = "MAIN") -> list[str]:
        return [
            str(
                service.create_work_item(
                    self.conn, space=space, title=f"{title} {number}", labels=list(labels)
                )["reference"]
            )
            for number in range(count)
        ]

    def named(self, **arguments: object) -> dict | None:
        return self.call("search_work_items", **arguments).get("try_label")

    def call(self, name: str, **arguments: object) -> dict:
        answer = mcp_surface.call_tool(self.conn, name, arguments)
        assert isinstance(answer, dict)
        return answer

    def topic(self) -> None:
        """Ten items say «gate» in the title and carry the label; five carry it alone."""

        self.add("The gate waits", "heavy-gate", count=10)
        self.add("Queue of runs", "heavy-gate", count=5)

    def test_a_query_that_says_the_label_most_rows_carry_is_told_of_it(self) -> None:
        self.topic()
        expected = {"label": "heavy-gate", "open_items": 15}
        self.assertEqual(expected, self.named(query="heavy-gate"))
        self.assertEqual(expected, self.named(query="Heavy Gate waits"))
        # Of several queries, each is held against the rows it found itself.
        self.assertEqual(expected, self.named(queries=["heavy gate", "no such words"]))

    def test_the_label_s_name_as_a_plain_word_says_nothing(self) -> None:
        self.add("Review of the plan", "docs", count=8)
        self.add("Another matter", "review", count=5)
        self.add("Review of the code", "review", count=2)
        self.assertIsNone(self.named(query="review plan"))
        self.assertIsNone(self.named(query="review", limit=8))

    def test_a_page_that_leaves_out_fewer_than_three_open_items_says_nothing(self) -> None:
        self.add("The gate waits", "gate", count=7)
        self.assertIsNone(self.named(query="gate", limit=5))
        self.add("The gate waits again", "gate")
        self.assertEqual({"label": "gate", "open_items": 8}, self.named(query="gate", limit=5))

    def test_only_the_open_items_of_the_space_searched_are_counted(self) -> None:
        self.topic()
        service.create_planning_space(self.conn, name="Other", key="OTHER")
        self.add("The gate waits", "heavy-gate", count=4, space="OTHER")
        closed = self.add("Old run", "heavy-gate")[0]
        service.set_summary(self.conn, closed, {"done": "Not needed.", "next": "Nothing."})
        service.transition_work_item(self.conn, closed, "cancelled")
        self.assertEqual(15, (self.named(query="heavy-gate", space="Main") or {})["open_items"])
        self.assertEqual(19, (self.named(query="heavy-gate") or {})["open_items"])

    def test_a_search_not_after_open_work_of_a_topic_says_nothing(self) -> None:
        self.topic()
        for narrowed in (
            {"label": "heavy-gate"},
            {"open": False},
            {"offset": 1},
            {"exact": True},
            {"similar": True},
        ):
            with self.subTest(narrowed):
                self.assertIsNone(self.named(query="heavy-gate", **narrowed))

    def test_a_space_names_its_most_used_labels_with_their_meaning(self) -> None:
        self.topic()
        self.add("Text", "docs", count=3)
        self.add("Rare", "once", count=2)
        participation.write_label(
            self.conn, None, "docs", ready=None, description="What a person reads."
        )
        space = self.call("get_planning_space", space="MAIN")
        self.assertEqual(
            [
                {"label": "heavy-gate", "open_items": 15},
                {"label": "docs", "open_items": 3, "description": "What a person reads."},
            ],
            space["labels"],
        )


if __name__ == "__main__":
    unittest.main()
