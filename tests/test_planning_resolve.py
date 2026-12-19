"""A retired thread command never applies part of an old request."""

import sqlite3
import tempfile
import unittest
from pathlib import Path

from server.planning import api, service
from server.projects import scopes
from tests import schema9
from tests.test_planning_threads import ThreadTestCase


class DiscussionContractTests(ThreadTestCase):
    def test_old_route_is_absent_and_obsolete_fields_are_rejected(self) -> None:
        root = self.comment("First")["comment_id"]
        old = {"comment_id": root, "resolution": "Closed"}
        self.assertIsNone(
            api.handle_post(
                self.conn, "/api/planning/work-item/comment/resolve", {"id": self.ref, **old}
            )
        )
        with self.assertRaisesRegex(api.PlanningHttpError, "resolutions"):
            api.handle_post(
                self.conn,
                "/api/planning/work-item/apply",
                {"id": self.ref, "comment": {"body": "Unwanted"}, "resolutions": [old]},
            )
        for params in ({}, {"parts": ["comments"]}):
            with self.assertRaisesRegex(api.PlanningHttpError, "unresolved"):
                self.read({**params, "unresolved": ["true"]})
        card = self.read({"parts": ["card,comments"]})
        self.assertNotIn("unresolved_total", card)
        self.assertNotIn("unresolved", card["parts"]["comments"])
        self.assertEqual([root], [c["id"] for c in card["comments"]])
        self.assertEqual(root, self.comment("Reply", reply_to=root)["reply_to"])

    def test_a_store_older_than_threads_is_still_searched(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
            path = str(Path(directory) / "older.sqlite3")
            schema9.build(path)
            raw = sqlite3.connect(path)
            schema9.populate(raw)
            raw.commit()
            raw.close()
            conn = scopes.open_readonly({"name": "older", "path": path})
            try:
                found = service.search_work_items(conn, "Held")
            finally:
                conn.close()
        self.assertGreater(len(found), 0)


if __name__ == "__main__":
    unittest.main()
