"""The read the Analytics section «Context composition» draws, against `valkama usage context`.

The section reads the period read grouped by `context_source` with `listing=true`, so it takes
the page's filters and scope as every other section does; the command reads the context read.
On one store of made-up work both say the same figures: each class, each source, each reason
of what is unattributed, each skill's share of the listing and each skill's window, token by
token and millionth by millionth. Beside them the section's read says:

- each skill's share of the listing apart from the rows (`listing`), which still add up to the
  total, and only grouped by `context_source` alone;
- which groups hold a turn still running (`running`), whose figures a later write can move;
- how far reading the runs again has come (`reading`).

The two answers are also kept under `web/tests/fixtures/context-section/`, where the web's
section model is held to the command's figures (`web/tests/contextSection.test.ts`); this test
fails while they are stale. Refresh them with:

    python -m tests.test_analytics_context_section --write

Every value is made up.
"""

from __future__ import annotations

import contextlib
import io
import json
import sqlite3
import sys
import unittest
from collections.abc import Mapping, Sequence
from pathlib import Path
from unittest import mock

from server import cli, store
from server.analytics import api, context_parts, usage
from server.telemetry.usage_store import READING
from tests.analytics_fixtures import HOUR, UsageStore, day

FIXTURES = Path(__file__).resolve().parents[1] / "web" / "tests" / "fixtures" / "context-section"
#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("web/tests/fixtures/context-section",)
KINDS = ("input", "cached_read", "cache_write_5m", "cache_write_1h", "output", "reasoning")


def figures(line: Mapping) -> dict:
    """A line's figures as both answers give them: tokens by kind, cost and the context's own."""

    return {
        "tokens": dict(line["tokens"]),
        "estimated_api_cost_usd": line["estimated_api_cost_usd"],
        "unpriced_tokens": line["unpriced_tokens"],
        "calls": line["calls"],
        "appended_tokens": line["appended_tokens"],
        "estimated_tokens": line["estimated_tokens"],
        "attribution": line["attribution"],
    }


def summed(lines: Sequence[Mapping]) -> dict:
    """Lines added up kind by kind, absent kinds absent, the cost in whole millionths."""

    tokens: dict[str, int | None] = {}
    for kind in KINDS:
        counts = [line["tokens"][kind] for line in lines if line["tokens"][kind] is not None]
        tokens[kind] = sum(counts) if counts else None
    micros = [line["estimated_api_cost_usd"] for line in lines]
    return {
        "tokens": tokens,
        "micros": sum(round(cost * 1_000_000) for cost in micros if cost is not None),
    }


class SectionStore(UsageStore):
    """Three sessions' work: tools, a skill's call and the listing with its shares, a turn still
    running, a stretch read before parts were kept and growth no record explains."""

    def setUp(self) -> None:
        super().setUp()
        for session in ("s-1", "s-2", "s-3"):
            self.session(session)
        first = self.segment(
            "s-1", 0, HOUR, tokens=(300, 5000, 400, None, 60, 10), cost=0.02, quality="observed"
        )
        for klass, subject, part, tokens, cost, calls, appended, estimated, version in (
            ("base", "system", "base", (0, 2000, 0, 0, 0, 0), 0.004, 0, 0, 2000, None),
            ("tool", "Bash", "result", (150, 1500, 200, 0, 0, 0), 0.007, 4, 340, 0, None),
            ("tool", "Read", "result", (50, 500, 100, 0, 0, 0), 0.003, 2, 140, 60, None),
            (
                "tool",
                "mcp:valkama/get_work_item",
                "result",
                (40, 300, 50, 0, 0, 0),
                0.002,
                1,
                80,
                0,
                None,
            ),
            ("skill", "*", "listing", (30, 400, 30, 0, 0, 0), 0.001, 1, 60, 0, 1),
            ("skill", "release-notes", "call", (20, 200, 20, 0, 0, 0), 0.0009, 1, 40, 0, None),
            ("instructions", "project", "file", (10, 100, 0, 0, 0, 0), 0.0003, 1, 10, 10, None),
            ("output", "response", "response", (0, 0, 0, 0, 60, 10), 0.0018, 0, 0, 0, None),
        ):
            self.part(
                first,
                klass,
                subject,
                part,
                tokens=tokens,
                cost=cost,
                calls=calls,
                appended=appended,
                estimated=estimated,
                version=version,
            )
        self.listing_shares("s-1", 1, {"release-notes": 300, "code-review": 200, "test-plan": 100})
        self.skill_window(
            first, "release-notes", requests=3, tokens=(20, 1500, 40, None, 30, None), cost=0.005
        )
        # A turn still running: a later write can move its stretch to another item.
        running = self.segment(
            "s-2", 2 * HOUR, 3 * HOUR, tokens=(100, 800, 50, None, 20, None), cost=0.006
        )
        self.conn.execute("UPDATE usage_segments SET provisional = 1 WHERE id = ?", (running,))
        for klass, subject, part, tokens, cost, calls, appended in (
            ("tool", "Bash", "result", (60, 500, 30, 0, 0, 0), 0.003, 2, 90),
            ("user", "text", "text", (40, 300, 20, 0, 0, 0), 0.002, 1, 60),
            ("output", "response", "response", (0, 0, 0, 0, 20, 0), 0.001, 0, 0),
        ):
            self.part(
                running,
                klass,
                subject,
                part,
                tokens=tokens,
                cost=cost,
                calls=calls,
                appended=appended,
            )
        # Read before parts were kept, and its run waits to be read again: not read again.
        self.segment("s-3", 4 * HOUR, 5 * HOUR, tokens=(5, 50, 5, None, 1, None), cost=0.0004)
        # Growth no record explains.
        silent = self.segment(
            "s-1", 6 * HOUR, 7 * HOUR, tokens=(10, 90, 0, None, 2, None), cost=0.0005
        )
        self.part(
            silent, "unattributed", "no_records", None, tokens=(10, 90, 0, 0, 0, 0), cost=0.0004
        )
        self.part(silent, "output", "response", "response", tokens=(0, 0, 0, 0, 2, 0), cost=0.0001)
        self.conn.execute("UPDATE usage_runs SET reading = ?", (READING,))
        self.conn.execute("UPDATE usage_runs SET reading = 0 WHERE id = ?", (self.add_run("s-3"),))
        self.conn.commit()

    def section(self, **parameters: str) -> dict:
        """The section's read: the period by `context_source`, with the listing's shares."""

        return self.read(
            **{
                "from": day(0),
                "to": day(1),
                "group_by": "context_source",
                "listing": "true",
                **parameters,
            }
        )

    def command(self, by: str) -> dict:
        """`valkama usage context --json` over the same day, every source and window shown."""

        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            cli.main(
                [
                    "usage",
                    "context",
                    "--since",
                    day(0),
                    "--until",
                    day(1),
                    "--by",
                    by,
                    "--limit",
                    "50",
                    "--json",
                ]
            )
        return json.loads(stream.getvalue())


class SameFiguresTests(SectionStore):
    """The section's read and the command say one figure for every line of the section."""

    def setUp(self) -> None:
        super().setUp()
        self.drawn = self.section()
        self.by_source = self.command("source")
        self.by_listing = self.command("listing")
        self.rows = {
            (
                row["group"]["context_source"]["class"],
                row["group"]["context_source"]["subject"],
            ): row
            for row in self.drawn["rows"]
        }

    def test_the_total_is_the_commands(self) -> None:
        self.assertEqual(summed([self.by_source["total"]]), summed([self.drawn["total"]]))

    def test_each_class_is_its_sources_and_the_commands_class(self) -> None:
        classes = {line["class"]: line for line in self.by_source["classes"]}
        self.assertEqual(
            {"base", "tool", "skill", "instructions", "output", "user", "unattributed"},
            set(classes),
        )
        for klass, line in classes.items():
            with self.subTest(klass=klass):
                rows = [row for (owner, _), row in self.rows.items() if owner == klass]
                self.assertGreaterEqual(len(rows), 1)
                self.assertEqual(summed([line]), summed(rows))

    def test_each_source_is_the_commands(self) -> None:
        sources = {(line["class"], line["subject"]): line for line in self.by_source["sources"]}
        self.assertEqual(9, len(sources))
        self.assertEqual(set(sources), {key for key in self.rows if key[0] != "unattributed"})
        for key, line in sources.items():
            with self.subTest(source=key):
                self.assertEqual(figures(line), figures(self.rows[key]))

    def test_each_reason_of_what_is_unattributed_is_the_commands(self) -> None:
        reasons = {line["reason"]: line for line in self.by_source["unattributed"]}
        self.assertEqual({"not_reread", "no_records"}, set(reasons))
        for reason, line in reasons.items():
            with self.subTest(reason=reason):
                self.assertEqual(figures(line), figures(self.rows["unattributed", reason]))

    def test_each_skills_share_of_the_listing_is_the_commands(self) -> None:
        listed = self.by_listing["sources"]
        self.assertEqual(
            ["release-notes", "code-review", "test-plan"], [line["skill"] for line in listed]
        )
        self.assertEqual(
            [(line["skill"], line["share"], figures(line)) for line in listed],
            [(line["skill"], line["share"], figures(line)) for line in self.drawn["listing"]],
        )

    def test_each_skills_window_is_the_commands(self) -> None:
        self.assertEqual(1, len(self.by_source["skill_windows"]))
        self.assertEqual(self.by_source["skill_windows"], self.drawn["skill_windows"])


class ListingTests(SectionStore):
    """The listing's shares stand apart from the rows, and only grouped by the source alone."""

    def test_the_shares_add_up_to_the_listings_row_and_are_in_no_row(self) -> None:
        answer = self.section()
        (listing,) = [
            row for row in answer["rows"] if row["group"]["context_source"]["id"] == "skill/*"
        ]
        self.assertEqual(3, len(answer["listing"]))
        self.assertEqual(summed([listing]), summed(answer["listing"]))
        self.assertEqual(summed([answer["total"]]), summed(answer["rows"]))
        for step in answer["series"]:
            self.assertEqual(summed([step]), summed(step["groups"]))

    def test_the_comparison_holds_no_share_and_still_adds_up(self) -> None:
        answer = self.section(compare="true")
        comparison = answer["comparison"]
        self.assertNotIn("listing", comparison)
        self.assertEqual(summed([comparison["total"]]), summed(comparison["rows"]))

    def test_unplaced_figures_count_the_listing_once_in_both_periods(self) -> None:
        self.conn.execute("UPDATE usage_segments SET organization = 'org-a'")
        self.conn.commit()
        for offset in (0, 1):
            with self.subTest(offset=offset):
                options = {
                    "from": day(offset),
                    "to": day(offset + 1),
                    "seat": "org-a/acct-1",
                    "compare": "true",
                }
                answer = self.section(**options)
                self.assertEqual([], answer["listing"])
                period = answer if not offset else answer["comparison"]
                unplaced = period["unplaced"]
                self.assertTrue(unplaced["rows"])
                self.assertEqual(summed([unplaced["total"]]), summed(unplaced["rows"]))
                self.assertEqual(
                    self.section(listing="false", **options),
                    {k: v for k, v in answer.items() if k != "listing"},
                )

    def test_shares_round_per_part_and_keep_unpriced_tokens_separate(self) -> None:
        self.session("small")
        for n, cost in enumerate((None, None, 0.000001)):
            tokens = (1, 0, 0, 0, 0, 0)
            stretch = self.segment("small", n * HOUR, (n + 1) * HOUR, tokens=tokens, cost=cost)
            self.part(stretch, "skill", "*", "listing", tokens=tokens, cost=cost, version=1)
        self.listing_shares("small", 1, {"b": 1, "a": 1})
        self.conn.execute("UPDATE usage_segments SET provisional=1 WHERE id=?", (stretch,))
        self.conn.commit()
        first, second = self.section(executor="small", step="hour")["listing"]
        self.assertEqual(["a", "b"], [first["skill"], second["skill"]])
        self.assertEqual([3, 0], [first["tokens"]["input"], second["tokens"]["input"]])
        self.assertEqual(2, first["unpriced_tokens"])
        self.assertEqual(0.000001, first["estimated_api_cost_usd"])
        self.assertTrue(first["running"] and second["running"])

    def test_without_listing_there_is_none(self) -> None:
        self.assertNotIn(
            "listing", self.read(**{"from": day(0), "to": day(1), "group_by": "context_source"})
        )

    def test_listing_is_refused_grouped_any_other_way(self) -> None:
        for group_by in ("context", "model", "context_source,model"):
            with self.subTest(group_by=group_by):
                status, body = self.answer(
                    **{"from": day(0), "to": day(1), "group_by": group_by, "listing": "true"}
                )
                self.assertEqual((400, "invalid_request"), (status, body["error"]["code"]))
        status, body = self.answer(
            **{"from": day(0), "to": day(1), "group_by": "context_source", "listing": "yes"}
        )
        self.assertEqual(400, status, body)


class WholeStretchTests(UsageStore):
    """Whole stretches with the same destination can add up before reaching the reader."""

    def report(self, **options: str) -> dict:
        return self.read(**{"from": day(0), "to": day(1), "group_by": "context_source", **options})

    def test_one_source_per_step_instead_of_one_addition_per_stretch(self) -> None:
        self.session("simple")
        for i in range(24):
            segment = self.segment(
                "simple", i * 300, (i + 1) * 300, tokens=(5, 0, 0, None, 2, 1), cost=0.000003
            )
            self.part(
                segment,
                "tool",
                "Read",
                "result",
                tokens=(5, 0, 0, 0, 2, 1),
                cost=0.000003,
                calls=1,
                appended=3,
                estimated=4,
            )
        with mock.patch.object(
            usage.Tally, "add_context", autospec=True, side_effect=usage.Tally.add_context
        ) as added:
            report = self.report(step="hour")
        self.assertEqual(1, len(report["rows"]))
        row = report["rows"][0]
        self.assertEqual(
            (120, 48, 24), tuple(row["tokens"][kind] for kind in ("input", "output", "reasoning"))
        )
        self.assertIsNone(row["tokens"]["cache_write_1h"])
        self.assertEqual(
            (24, 72, 96), (row["calls"], row["appended_tokens"], row["estimated_tokens"])
        )
        self.assertEqual(0.000072, row["estimated_api_cost_usd"])
        self.assertEqual(2, added.call_count)
        with mock.patch.object(usage, "_CONTEXT_BATCH", 1):
            self.assertEqual(report, self.report(step="hour"))

    def test_only_exact_whole_stretches_share_an_addition(self) -> None:
        self.session("first")
        self.session("second")
        for name, weights in (("first", {"A": 1, "B": 1}), ("second", {"C": 1, "D": 1})):
            self.listing_shares(name, 1, weights)
            for i, start in enumerate((0, 30, 60, 90, 120, HOUR - 10, HOUR + 45, HOUR + 90)):
                missing = i in (0, 1)
                price = None if missing else 0.000003
                segment = self.segment(
                    name,
                    start,
                    start + 20,
                    tokens=(6, 0, 0, None, 1, None if missing else 1),
                    cost=price,
                    model=name,
                )
                if i == 7:
                    self.conn.execute(
                        "UPDATE usage_segments SET provisional=1 WHERE id=?", (segment,)
                    )
                # The fourth stretch needs its own cost correction, the fifth its own token.
                self.part(
                    segment,
                    "skill",
                    "*",
                    "listing",
                    tokens=(1, 0, 0, 0, 1, 1),
                    cost=0.000001,
                    version=1,
                )
                self.part(
                    segment,
                    "tool",
                    "Read",
                    "result",
                    tokens=(4 if i == 4 else 5, 0, 0, 0, 0, 0),
                    cost=0.000001 if i == 3 else 0.000002,
                    calls=2,
                )
        for options in [
            {"listing": "true", "step": "hour"},
            {"group_by": "context"},
            {"group_by": "context_source,model"},
            {"listing": "true", "model": "second"},
            {"listing": "true", "step": "hour", "from": day(0) + "T00:00:10Z", "compare": "true"},
        ]:
            with self.subTest(options=options):
                with mock.patch.object(usage, "_CONTEXT_BATCH", 1):
                    separate = self.report(**options)
                self.assertTrue(separate["rows"])
                self.assertEqual(separate, self.report(**options))

    def test_combining_stretches_never_overflows_a_sqlite_integer(self) -> None:
        self.session("large")
        for i in range(3):
            segment = self.segment("large", i, i + 1, tokens=(1, 0, 0, 0, 0, 0), cost=None)
            self.part(segment, "tool", "Read", "result", tokens=(1, 0, 0, 0, 0, 0), calls=2**62)
        self.assertEqual(3 * 2**62, self.report()["rows"][0]["calls"])


class PeriodReadTests(SectionStore):
    def test_leaving_mid_read_skips_the_next_batch_and_releases_only_our_snapshot(self) -> None:
        # A filtered row leaves the boundary of the next batch between two raw rows.
        self.conn.execute(
            "UPDATE usage_segments SET model = CASE WHEN id = (SELECT min(id) FROM usage_segments)"
            " THEN 'skip' ELSE 'shown' END"
        )
        self.conn.commit()
        query = usage.query(
            start=day(0),
            end=day(1),
            group_by=["context_source"],
            filters={"model": ["shown"]},
            listing=True,
        )
        expected = self.section(model="shown")
        for outer in (False, True):
            with (
                self.subTest(outer=outer),
                mock.patch.object(usage, "_CONTEXT_BATCH", 2),
                mock.patch.object(context_parts, "Stored", wraps=context_parts.Stored) as batches,
            ):
                if outer:
                    self.conn.execute("BEGIN")

                def check() -> None:
                    if batches.called:
                        raise InterruptedError("left")

                with self.assertRaisesRegex(InterruptedError, "left"):
                    usage.read(self.conn, query, checkpoint=check)
                batches.assert_called_once()
                self.assertEqual(2, len(batches.call_args.args[1]))
                self.assertEqual(outer, self.conn.in_transaction)
                self.conn.rollback()
            self.assertEqual(expected, self.section(model="shown"))

    def test_a_write_between_batches_is_visible_only_to_the_next_read(self) -> None:
        original = context_parts.Stored

        def update_after_first(
            connection: sqlite3.Connection,
            segments: Sequence[int],
            *,
            listing: bool,
            whole: Mapping[int, context_parts.Whole] | None = None,
        ) -> context_parts.Stored:
            batch = original(connection, segments, listing=listing, whole=whole)
            if not changed:
                with contextlib.closing(sqlite3.connect(store.db_path())) as writer, writer:
                    writer.execute("UPDATE usage_context_parts SET calls = calls + 1")
                changed.append(True)
            return batch

        for read in (self.section, lambda: self.command("source")):
            with self.subTest(read=read.__name__):
                before = read()
                changed: list[bool] = []
                with (
                    mock.patch.object(usage, "_CONTEXT_BATCH", 1),
                    mock.patch.object(context_parts, "Stored", update_after_first),
                ):
                    during = read()
                self.assertEqual([True], changed)
                self.assertFalse(self.conn.in_transaction)
                self.assertNotEqual(before, read())
                self.assertEqual(before, during)

    def test_the_callers_changes_remain_visible_and_theirs_to_roll_back(self) -> None:
        before = self.section()
        self.conn.execute("UPDATE usage_context_parts SET calls = calls + 1")
        self.assertNotEqual(before, self.section())
        self.assertTrue(self.conn.in_transaction)
        self.conn.rollback()
        self.assertEqual(before, self.section())

    def test_a_failed_read_releases_its_own_snapshot(self) -> None:
        with (
            mock.patch.object(
                context_parts, "Stored", side_effect=sqlite3.OperationalError("read")
            ),
            self.assertRaisesRegex(sqlite3.OperationalError, "read"),
        ):
            self.section()
        self.assertFalse(self.conn.in_transaction)

    def test_an_empty_selection_reads_no_context_or_skill_details(self) -> None:
        queries: list[str] = []
        self.conn.set_trace_callback(queries.append)
        try:
            empty = self.section(executor="absent")
        finally:
            self.conn.set_trace_callback(None)
        self.assertEqual([], empty["rows"])
        self.assertEqual(
            [],
            [
                table
                for table in (
                    "usage_context_parts",
                    "usage_skill_windows",
                    "usage_skill_listing_shares",
                )
                if any(table in sql.lower() for sql in queries)
            ],
        )

    def test_the_same_source_across_batches_keeps_its_totals_steps_and_running_flag(self) -> None:
        together = self.section(step="hour")
        with mock.patch.object(usage, "_CONTEXT_BATCH", 1):
            separate = self.section(step="hour")
        self.assertEqual(together, separate)


class StandingTests(SectionStore):
    """What the section says about figures that will still change."""

    def test_the_groups_of_a_turn_still_running_say_so(self) -> None:
        running = {
            row["group"]["context_source"]["id"] for row in self.section()["rows"] if row["running"]
        }
        self.assertEqual({"tool/Bash", "user/text", "output/response"}, running)

    def test_reading_says_how_many_runs_are_current_and_how_many_wait(self) -> None:
        self.assertEqual({"runs_current": 2, "runs_waiting": 1}, self.section()["reading"])
        by_model = self.read(**{"from": day(0), "to": day(1), "group_by": "model"})
        self.assertNotIn("reading", by_model)
        self.assertNotIn("running", by_model["rows"][0])


def generate() -> dict[str, str]:
    """The section's read and the command's two answers over the made-up store, as text."""

    case = SectionStore("run")
    case.setUp()
    try:
        answers = {
            "usage.json": {
                "interface_version": api.ANALYTICS_API_INTERFACE,
                "usage": case.section(),
            },
            "command-source.json": case.command("source"),
            "command-listing.json": case.command("listing"),
        }
    finally:
        case.doCleanups()
    return {
        name: json.dumps(answer, indent=2, ensure_ascii=False) + "\n"
        for name, answer in answers.items()
    }


class FixtureTests(unittest.TestCase):
    def test_the_web_fixtures_are_what_the_read_and_the_command_answer(self) -> None:
        fresh = generate()
        committed = {
            path.name: json.loads(path.read_bytes().decode()) for path in FIXTURES.glob("*.json")
        }
        self.assertEqual(sorted(fresh), sorted(committed))
        for name, text in fresh.items():
            with self.subTest(fixture=name):
                self.assertEqual(
                    json.loads(text),
                    committed[name],
                    "refresh with: python -m tests.test_analytics_context_section --write",
                )


def write() -> None:
    fresh = generate()
    FIXTURES.mkdir(parents=True, exist_ok=True)
    for stale in FIXTURES.glob("*.json"):
        stale.unlink()
    for name, text in fresh.items():
        (FIXTURES / name).write_bytes(text.encode())


if __name__ == "__main__":
    if sys.argv[1:] == ["--write"]:
        write()
    else:
        unittest.main()
