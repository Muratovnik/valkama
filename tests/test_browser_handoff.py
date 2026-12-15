"""The advisory browser selection includes what file names alone could miss."""

from __future__ import annotations

import unittest

from tests.browser_handoff import lines, suggest

ANALYTICS = {
    "production-analytics.spec.ts",
    "production-analytics-all-names.spec.ts",
    "production-analytics-pair-names.spec.ts",
    "production-analytics-quota.spec.ts",
}
GRAPH = {"production-graph.spec.ts", "production-graph-zoom-floor.spec.ts"}
CLIPBOARD = "production-analytics-quota-account-actions-clipboard.spec.ts"
SERVER = "server-store.spec.ts"
OTHER = "production-table.spec.ts"


class BrowserHandoffTests(unittest.TestCase):
    def test_graph_legend_selects_the_camera_regression_and_shared_changes_stay_visible(
        self,
    ) -> None:
        source = "web/src/widgets/work-item-graph/components/GraphLegend.vue"
        shared = "web/src/shared/i18n/ru.ts"
        result = suggest(
            [source, shared, "web/dist/index.html"], ANALYTICS | GRAPH, set(), lambda _: {}
        )
        self.assertEqual(tuple(sorted(GRAPH)), result.specs)
        self.assertEqual(("production-graph",), result.domains)
        self.assertEqual((shared,), result.unresolved)

    def test_sections_select_their_browser_families_once_and_keep_clipboard_and_server_separate(
        self,
    ) -> None:
        changed_helper = "web/tests/fixtures/analytics.ts"
        changes = [
            "web/src/pages/analytics/components/SpendingTable.vue",
            "web/src/widgets/work-item-graph/components/GraphLegend.vue",
            changed_helper,
        ]
        reached = {OTHER: "helper", SERVER: "helper", "removed.spec.ts": "helper"}
        available = ANALYTICS | GRAPH | {OTHER, CLIPBOARD, SERVER}
        expected = suggest(changes, available, {CLIPBOARD}, lambda _: reached)
        self.assertEqual(
            expected, suggest(reversed(changes * 2), available, {CLIPBOARD}, lambda _: reached)
        )
        self.assertEqual(tuple(sorted(ANALYTICS | GRAPH | {OTHER})), expected.specs)
        self.assertEqual((CLIPBOARD,), expected.clipboard)
        self.assertEqual((SERVER,), expected.server)
        self.assertEqual((), expected.unresolved)

    def test_no_candidate_is_emitted_for_an_unknown_or_suite_wide_change(self) -> None:
        root = "web/tests/browser/allowedRun.ts"
        shared = "web/src/shared/ui/ChartTable.vue"
        deleted = "web/tests/browser/removed.spec.ts"
        changes = [root, shared, deleted]
        result = suggest(changes, ANALYTICS, set(), lambda path: path)
        self.assertEqual(tuple(sorted(changes)), result.unresolved)
        rendered = list(lines(result))
        self.assertTrue(all(line.startswith("#") for line in rendered))
        self.assertIn("# Choose browser specs manually for this change.", rendered)


if __name__ == "__main__":
    unittest.main()
