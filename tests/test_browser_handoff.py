"""The advisory browser selection includes what file names alone could miss."""

from __future__ import annotations

import unittest

from tests.browser_handoff import FIRST, lines, listed_specs, nearest, split, suggest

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


class SplitTests(unittest.TestCase):
    """A long list as two: what the change is likeliest to break, and every other spec of it."""

    SOURCE = """<template><div class="wide shell-commands" data-bar-room /></template>
<style scoped>.shell-commands { flex-basis: 20rem }</style>"""

    def test_a_spec_is_nearer_the_fewer_others_name_what_it_names(self) -> None:
        specs = {
            "by-class.spec.ts": "page.locator('.shell-commands')",
            "by-both.spec.ts": "page.locator('.shell-commands [data-bar-room]')",
            "by-name.spec.ts": "/** The room `CommandBar` leaves. */",
            "none.spec.ts": "page.getByRole('main')",
            "part-of-a-word.spec.ts": "page.locator('.shell-commands-old')",
            "long.spec.ts": "test.setTimeout(600_000); page.locator('[data-bar-room]')",
        }
        found = nearest({"web/src/widgets/CommandBar.vue": self.SOURCE}, specs)
        self.assertEqual("by-both.spec.ts", found[0])
        self.assertEqual({"by-both.spec.ts", "by-name.spec.ts", "by-class.spec.ts"}, set(found))
        self.assertEqual("by-class.spec.ts", found[-1])

    def test_a_word_every_spec_names_brings_none_forward(self) -> None:
        specs = {f"{name}.spec.ts": "page.locator('.shell-commands')" for name in "abc"}
        self.assertEqual([], nearest({"web/src/widgets/CommandBar.vue": self.SOURCE}, specs))

    def test_the_two_lists_hold_each_spec_once_and_the_edited_come_first(self) -> None:
        listed = [f"s{number:03}.spec.ts" for number in range(100)]
        near = ["elsewhere.spec.ts", *reversed(listed)]
        first, rest = split(listed, ["s001.spec.ts", "s099.spec.ts", "gone.spec.ts"], near)
        self.assertEqual(["s001.spec.ts", "s099.spec.ts", "s098.spec.ts"], first[:3])
        self.assertEqual(FIRST + 2, len(first))
        self.assertEqual(sorted(listed), sorted([*first, *rest]))

    def test_the_whole_suite_is_every_spec_but_those_that_run_apart(self) -> None:
        available = ANALYTICS | {CLIPBOARD, SERVER}
        self.assertEqual(ANALYTICS, listed_specs("# all\n", available, {CLIPBOARD, SERVER}))
        named = f"# a comment\n{SERVER}\n"
        self.assertEqual({SERVER}, listed_specs(named, available, {CLIPBOARD, SERVER}))
        for text, said in (("# none\n", "names no spec"), ("typo.spec.ts\n", "no such spec")):
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, said):
                listed_specs(text, available, set())


if __name__ == "__main__":
    unittest.main()
