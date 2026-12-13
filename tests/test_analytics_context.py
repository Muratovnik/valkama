"""What agent work's context held, read over a period: the contract of the context read.

The period read grouped by `context` or `context_source` replaces each stretch of work with
the parts of its context, cut by time as the stretch is. Held here:

- for any period and filters the groups add up to the read's total without them, token by
  token and millionth by millionth, and to each step of its series; no group has seconds;
- the skills of the listing (`--by listing`) add up to the listing's part exactly, shared out
  by their largest remainders where rounding each share would lose a token;
- `valkama usage context --json`, `GET /api/analytics/context` and the MCP tool
  `read_context_usage` give one answer;
- the tool's answer is at most 12 000 characters as one line of JSON: past them its last
  skill windows go first, then its last sources go into `rest`, and `truncated` says so;
  `limit` is 10 by default and 50 at most;
- what the requests made while a skill ran spent (`skill_windows`) is read beside the split,
  cut and filtered as its stretch is, and added to no total, group, step or share.

The expected totals come from the period read without a context dimension, the figures this
change leaves as they were, and the hand-worked cuts from the rule the contract states. Every
value is made up.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import io
import json
import sqlite3
from collections.abc import Mapping, Sequence
from unittest import mock

from server import cli, mcp_surface, store
from server.analytics import api, context, usage, uses
from tests.analytics_fixtures import HOUR, UsageStore, day, stamp

TOOL = "read_context_usage"
PRICED = ("input", "cached_read", "cache_write_5m", "cache_write_1h", "output")


def micros(cost: float | None) -> int:
    return 0 if cost is None else round(cost * 1_000_000)


def added(lines: Sequence[Mapping]) -> dict:
    """What lines add up to, kind by kind, with absent kinds absent, and in whole millionths."""

    tokens: dict[str, int | None] = {}
    for kind in ("input", "cached_read", "cache_write_5m", "cache_write_1h", "output", "reasoning"):
        counts = [line["tokens"][kind] for line in lines if line["tokens"][kind] is not None]
        tokens[kind] = sum(counts) if counts else None
    return {
        "tokens": tokens,
        "micros": sum(micros(line["estimated_api_cost_usd"]) for line in lines),
        "unpriced": sum(line["unpriced_tokens"] for line in lines),
    }


def whole(line: Mapping) -> dict:
    return {
        "tokens": dict(line["tokens"]),
        "micros": micros(line["estimated_api_cost_usd"]),
        "unpriced": line["unpriced_tokens"],
    }


class ContextCase(UsageStore):
    """Two sessions' work with its parts: one stretch across the first hour's end, one with
    no parts, one with no price and one whose parts miss half a millionth of its cost."""

    def setUp(self) -> None:
        super().setUp()
        self.reference, self.item_id = self.item("Context work")
        self.session("s-1")
        self.session("s-2")
        # Two hours, cut by an hour boundary; its parts add up to it kind by kind.
        crossing = self.crossing = self.segment(
            "s-1", 0, 2 * HOUR, item=self.item_id, tokens=(150, 1000, 30, None, 9, 2), cost=0.0042
        )
        self.part(
            crossing,
            "base",
            "system",
            "base",
            tokens=(0, 600, 0, 0, 0, 0),
            cost=0.0012,
            estimated=600,
        )
        self.part(
            crossing,
            "tool",
            "Bash",
            "result",
            tokens=(100, 300, 20, 0, 0, 0),
            cost=0.0016,
            calls=3,
            appended=120,
        )
        self.part(
            crossing,
            "tool",
            "Read",
            "result",
            tokens=(50, 100, 10, 0, 0, 0),
            cost=0.0008,
            calls=1,
            appended=60,
            estimated=30,
        )
        self.part(
            crossing, "output", "response", "response", tokens=(0, 0, 0, 0, 9, 2), cost=0.0006
        )
        # A later stretch of the same session, by another model.
        later = self.segment(
            "s-1",
            3 * HOUR,
            4 * HOUR,
            model="claude-haiku-5",
            tokens=(7, 70, 0, None, 3, None),
            cost=0.0001,
        )
        self.part(
            later,
            "skill",
            "planning",
            "call",
            tokens=(7, 30, 0, 0, 0, 0),
            cost=0.00004,
            calls=1,
            appended=7,
        )
        self.part(later, "skill", None, "call", tokens=(0, 40, 0, 0, 0, 0), cost=0.00004)
        self.part(later, "output", "response", "response", tokens=(0, 0, 0, 0, 3, 0), cost=0.00002)
        # A stretch read before parts were kept: all of it is unattributed, not read again.
        self.segment("s-2", HOUR, 2 * HOUR, item=self.item_id, tokens=(5, 50, 5, None, 1, None))
        # A model with no price: its parts have none either.
        unpriced = self.unpriced = self.segment(
            "s-2", 2 * HOUR, 3 * HOUR, model="m-unknown", tokens=(4, 0, 0, None, 2, None), cost=None
        )
        self.part(unpriced, "user", "text", "text", tokens=(4, 0, 0, 0, 0, 0), calls=1)
        self.part(unpriced, "output", "response", "response", tokens=(0, 0, 0, 0, 2, 0))
        # Its cost is 10.5 millionths, which the read takes as 11; the parts keep 10.
        odd = self.segment(
            "s-2", 5 * HOUR, 5 * HOUR + 60, tokens=(2, 0, 0, None, 0, None), cost=0.0000105
        )
        self.part(odd, "hook", "SessionStart", "context", tokens=(1, 0, 0, 0, 0, 0), cost=0.000004)
        self.part(
            odd,
            "reminder",
            "todo",
            "attachment",
            tokens=(1, 0, 0, 0, 0, 0),
            cost=0.000006,
            estimated=1,
        )

    def usage(self, **parameters: str) -> dict:
        return self.read(**{"from": day(0), "to": day(1), **parameters})

    def command(self, *argv: str) -> str:
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            cli.main(["usage", "context", *argv])
        return stream.getvalue()

    def three(self, **arguments: object) -> tuple[dict, dict, dict]:
        """The command's `--json`, the HTTP read's and the tool's answer to one request."""

        argv = [item for name, value in arguments.items() for item in (f"--{name}", str(value))]
        command = json.loads(self.command("--json", *argv))
        names = {"since": "from", "until": "to"}
        status, body = api.handle_get(
            self.conn,
            api.CONTEXT_PATH,
            {names.get(name, name): [str(value)] for name, value in arguments.items()},
        ) or (0, {})
        self.assertEqual(200, status, body)
        tool = mcp_surface.call_tool(self.conn, TOOL, dict(arguments))
        assert isinstance(tool, dict)
        return command, body["context"], tool


class SourceRoundingTests(UsageStore):
    def test_reasoning_spends_only_the_output_of_the_same_slice(self) -> None:
        self.session("small")
        tokens = (0, 0, 0, 0, 2, 1)
        segment = self.segment("small", 0, 3, tokens=tokens, cost=0.000003)
        self.part(segment, "output", "response", "response", tokens=tokens, cost=0.000003)
        self.skill_window(segment, "planning", requests=1, tokens=tokens, cost=0.000003)
        expected = [(1, 1), (0, 0), (1, 0)]

        def pair(line: Mapping) -> tuple[int, int]:
            return line["tokens"]["output"], line["tokens"]["reasoning"]

        for start, counts in enumerate(expected):
            with self.subTest(second=start):
                period = {"from": stamp(start), "to": stamp(start + 1)}
                plain = self.read(**period)
                section = self.read(**period, group_by="context_source", compare="true")
                reported = context.read(
                    self.conn, context.query(since=period["from"], until=period["to"])
                )
                for line in (
                    plain["total"],
                    section["total"],
                    section["rows"][0],
                    section["series"][0],
                    section["series"][0]["groups"][0],
                    section["skill_windows"][0],
                    reported["total"],
                    reported["skill_windows"][0],
                ):
                    self.assertEqual(counts, pair(line))
                    self.assertEqual(1, micros(line["estimated_api_cost_usd"]))
                if start:
                    self.assertEqual(expected[start - 1], pair(section["comparison"]["total"]))
                    self.assertEqual(expected[start - 1], pair(section["comparison"]["rows"][0]))
        full = self.read(**{"from": stamp(0), "to": stamp(3)})
        self.assertEqual((2, 1), pair(full["total"]))
        self.assertEqual(3, micros(full["total"]["estimated_api_cost_usd"]))

    def test_each_source_keeps_its_own_output_including_reasoning(self) -> None:
        self.session("pieces")
        segment = self.segment("pieces", 0, 3 * HOUR, tokens=(0, 0, 0, 0, 2, 1), cost=None)
        for name, reasoning in (("A", 0), ("B", 1)):
            self.part(
                segment,
                "tool",
                name,
                "result",
                tokens=(0, 0, 0, 0, 1, reasoning),
                estimated=reasoning,
            )
        options = {"from": stamp(0), "to": stamp(3 * HOUR), "group_by": "context_source"}
        hourly = self.read(**options, step="hour")
        self.assertEqual(self.read(**options, step="day")["rows"], hourly["rows"])
        self.assertEqual([1, 0, 1], [step["tokens"]["output"] for step in hourly["series"]])
        self.assertEqual([1, 0, 0], [step["tokens"]["reasoning"] for step in hourly["series"]])
        for point in hourly["series"]:
            self.assertEqual(whole(point), added(point["groups"]))
            for line in point["groups"]:
                is_reasoning = line["group"]["context_source"]["subject"] == "B"
                output = line["tokens"]["output"]
                self.assertIn(output, (0, 1))
                self.assertEqual(output if is_reasoning else 0, line["tokens"]["reasoning"])
                self.assertEqual(output if is_reasoning else 0, line["estimated_tokens"])
        self.assertEqual(2, hourly["total"]["unpriced_tokens"])

    def test_missing_counts_stay_missing_when_the_period_cuts_a_stretch(self) -> None:
        self.session("incomplete")
        for index, (output, reasoning, expected) in enumerate(
            ((2, None, (1, None)), (None, 2, (None, 1)), (None, None, (None, None)), (0, 0, (0, 0)))
        ):
            start = index * 3
            tokens = (0, 0, 0, 0, output, reasoning)
            segment = self.segment("incomplete", start, start + 3, tokens=tokens)
            self.skill_window(segment, "planning", requests=1, tokens=tokens)
            found = self.read(
                **{"from": stamp(start), "to": stamp(start + 1), "group_by": "context_source"}
            )
            for line in (found["total"], found["rows"][0], found["skill_windows"][0]):
                self.assertEqual(expected, (line["tokens"]["output"], line["tokens"]["reasoning"]))

    def test_a_listing_cannot_give_reasoning_to_a_skill_with_no_output(self) -> None:
        self.session("weights")
        tokens = (0, 0, 0, 0, 5, 4)
        segment = self.segment("weights", 0, HOUR, tokens=tokens)
        self.part(segment, "skill", "*", "listing", tokens=tokens, version=1)
        # Rounding 5 and 4 separately by character count gives C no output but one reasoning.
        self.listing_shares("weights", 1, {"A": 5, "B": 3, "C": 1})
        section = self.read(
            **{"from": day(0), "to": day(1), "group_by": "context_source", "listing": "true"}
        )
        by_skill = {row["skill"]: row["tokens"] for row in section["listing"]}
        self.assertEqual({"A": 3, "B": 2, "C": 0}, {k: v["output"] for k, v in by_skill.items()})
        self.assertEqual(4, sum(v["reasoning"] for v in by_skill.values()))
        for counts in by_skill.values():
            self.assertLessEqual(counts["reasoning"], counts["output"])

    def test_estimates_follow_the_tokens_of_their_source_at_each_boundary(self) -> None:
        self.session("estimates")
        segment = self.segment("estimates", 0, 4, tokens=(3, 0, 0, None, 0, 0))
        for name in ("A", "B", "C"):
            self.part(
                segment,
                "tool",
                name,
                "result",
                tokens=(1, 0, 0, 0, 0, 0),
                estimated=int(name == "B"),
            )
        counted = 0
        for start, end in ((0, 3), (3, 4)):
            part = self.read(
                **{"from": stamp(start), "to": stamp(end), "group_by": "context_source"}
            )
            for row in part["rows"]:
                own = (
                    row["tokens"]["input"]
                    if row["group"]["context_source"]["subject"] == "B"
                    else 0
                )
                self.assertEqual(own, row["estimated_tokens"])
                counted += row["estimated_tokens"]
        self.assertEqual(1, counted)

    def test_changing_the_step_keeps_the_skill_shares_of_the_selected_stretch(self) -> None:
        self.session("listing")
        # The first hour belongs to the comparison. Two tokens are in the selected
        # period, so rounding the slice once gives each equal skill a token.
        tokens = (3, 0, 0, 0, 0, 0)
        segment = self.segment("listing", 0, 3 * HOUR, tokens=tokens, cost=0.000003)
        self.part(
            segment, "skill", "*", "listing", tokens=tokens, cost=0.000003, appended=3, version=1
        )
        self.listing_shares("listing", 1, {"A": 1, "B": 1})
        options = {
            "from": stamp(HOUR),
            "to": stamp(3 * HOUR),
            "group_by": "context_source",
            "listing": "true",
            "compare": "true",
        }
        hourly = self.read(step="hour", **options)
        daily = self.read(step="day", **options)
        self.assertEqual(["A", "B"], [row["skill"] for row in daily["listing"]])
        self.assertEqual([1, 1], [row["tokens"]["input"] for row in daily["listing"]])
        self.assertEqual(daily["listing"], hourly["listing"])
        self.assertEqual(whole(hourly["total"]), added(hourly["listing"]))

    def test_rejoining_adjacent_slices_restores_each_source(self) -> None:
        self.session("uneven")
        amounts = (1, 7, 0, 3, 9, 1)
        segment = self.segment(
            "uneven", 0, 13, tokens=(sum(amounts), 0, 0, None, 0, None), cost=None
        )
        for n, amount in enumerate(amounts):
            self.part(
                segment,
                "tool",
                f"name-{n}",
                "result",
                tokens=(amount, 0, 0, 0, 0, 0),
                appended=amount,
                calls=amount,
            )
        collected = [0] * len(amounts)
        for start, end in zip((0, 1, 3, 4, 8, 10), (1, 3, 4, 8, 10, 13), strict=True):
            sliced = self.read(
                **{"from": stamp(start), "to": stamp(end), "group_by": "context_source"}
            )
            self.assertEqual(whole(sliced["total"]), added(sliced["rows"]))
            for row in sliced["rows"]:
                value = row["tokens"]["input"]
                self.assertGreaterEqual(value, 0)
                self.assertEqual(value, row["unpriced_tokens"])
                self.assertEqual(value, row["calls"])
                self.assertEqual(value, row["appended_tokens"])
                collected[int(row["group"]["context_source"]["subject"].split("-")[1])] += value
        self.assertEqual(list(amounts), collected)

    def test_short_periods_never_borrow_a_token_or_call_from_another_source(self) -> None:
        self.session("pair")
        segment = self.segment("pair", 0, 3 * HOUR, tokens=(2, 0, 0, None, 0, 0), cost=0.000002)
        for name in ("A", "B"):
            self.part(
                segment,
                "tool",
                name,
                "result",
                tokens=(1, 0, 0, 0, 0, 0),
                calls=1,
                appended=1,
                estimated=1,
                cost=0.000001,
            )
        groups = {"group_by": "context_source", "step": "hour"}
        period = self.read(**groups, **{"from": stamp(0), "to": stamp(3 * HOUR)})
        self.assertEqual([1, 0, 1], [step["tokens"]["input"] for step in period["series"]])
        for index, step in enumerate(period["series"]):
            with self.subTest(hour=index):
                section = self.read(
                    **groups,
                    **{
                        "from": stamp(index * HOUR),
                        "to": stamp((index + 1) * HOUR),
                        "compare": "true",
                    },
                )
                rows = section["rows"]
                self.assertEqual(step["groups"], rows)
                self.assertEqual(whole(step), added(rows))
                if index:
                    self.assertEqual(
                        period["series"][index - 1]["groups"], section["comparison"]["rows"]
                    )
                for row in rows:
                    self.assertIn(row["tokens"]["input"], (0, 1))
                    self.assertIsNone(row["tokens"]["cache_write_1h"])
                    self.assertEqual(row["tokens"]["input"], micros(row["estimated_api_cost_usd"]))
                    for column in ("calls", "appended_tokens", "estimated_tokens"):
                        self.assertEqual(row["tokens"]["input"], row[column])
        self.assertEqual([1, 1], [row["calls"] for row in period["rows"]])


class GroupsAddUpTests(ContextCase):
    """For any period and filters the context's groups add up to the read's own total."""

    REQUESTS: tuple[dict[str, str], ...] = (
        {},
        {"step": "hour"},
        {"from": stamp(0), "to": stamp(HOUR + 1800), "step": "hour"},
        {"from": stamp(1800), "to": stamp(5 * HOUR + 30), "step": "minute"},
        {"model": "claude-opus-5-5"},
        {"executor": "s-2"},
        {"none": "work_item"},
        {"compare": "true"},
    )

    def test_the_groups_add_up_to_the_total_without_them(self) -> None:
        for parameters in self.REQUESTS:
            prior = self.usage(**parameters)
            for group_by in ("context", "context_source", "context,model", "work_item,context"):
                with self.subTest(parameters=parameters, group_by=group_by):
                    read = self.usage(**parameters, group_by=group_by)
                    self.assertEqual(whole(prior["total"]), whole(read["total"]))
                    self.assertEqual(whole(prior["total"]), added(read["rows"]))
                    for point, before in zip(read["series"], prior["series"], strict=True):
                        self.assertEqual(whole(before), whole(point))
                        if point["groups"]:
                            self.assertEqual(whole(point), added(point["groups"]))
                    if read["comparison"] is not None:
                        self.assertEqual(
                            whole(prior["comparison"]["total"]), added(read["comparison"]["rows"])
                        )

    def test_a_context_group_has_no_seconds_and_the_total_keeps_its_own(self) -> None:
        read = self.usage(group_by="context")
        self.assertEqual(self.usage()["total"]["agent_seconds"], read["total"]["agent_seconds"])
        self.assertGreater(read["total"]["agent_seconds"], 0)
        self.assertTrue(read["rows"])
        for row in read["rows"] + [g for point in read["series"] for g in point["groups"]]:
            self.assertEqual(
                (None, None, None),
                (row["agent_seconds"], row["estimated_seconds"], row["quality"]),
            )
            self.assertEqual(
                {"calls", "appended_tokens", "estimated_tokens", "attribution"},
                {"calls", "appended_tokens", "estimated_tokens", "attribution"} & set(row),
            )

    def test_a_cut_shares_each_part_by_time(self) -> None:
        # The first hour holds half of the two-hour stretch: of Bash's 100 input tokens 50,
        # of Read's 50 input tokens 25; and of the stretch with no parts nothing yet.
        read = self.usage(**{"from": stamp(0), "to": stamp(HOUR)}, group_by="context_source")
        found = {row["group"]["context_source"]["id"]: row for row in read["rows"]}
        self.assertEqual(50, found["tool/Bash"]["tokens"]["input"])
        self.assertEqual(25, found["tool/Read"]["tokens"]["input"])
        self.assertEqual(300, found["base/system"]["tokens"]["cached_read"])
        self.assertNotIn("unattributed/not_reread", found)

    def test_a_stretch_with_no_parts_is_unattributed_as_not_read_again(self) -> None:
        read = self.usage(executor="s-2", group_by="context_source")
        found = {row["group"]["context_source"]["id"]: row for row in read["rows"]}
        self.assertEqual(
            {
                "input": 5,
                "cached_read": 50,
                "cache_write_5m": 5,
                "cache_write_1h": None,
                "output": 1,
                "reasoning": None,
            },
            found["unattributed/not_reread"]["tokens"],
        )
        self.assertEqual(
            {
                "id": "unattributed/not_reread",
                "unknown": False,
                "class": "unattributed",
                "subject": "not_reread",
            },
            found["unattributed/not_reread"]["group"]["context_source"],
        )

    def test_a_subject_with_no_word_is_unknown_under_its_class(self) -> None:
        read = self.usage(group_by="context_source")
        nameless = [
            row["group"]["context_source"]
            for row in read["rows"]
            if row["group"]["context_source"]["subject"] is None
        ]
        self.assertEqual(
            [{"id": None, "unknown": True, "class": "skill", "subject": None}], nameless
        )

    def test_attribution_says_how_much_was_estimated(self) -> None:
        read = self.usage(group_by="context_source")
        found = {row["group"]["context_source"]["id"]: row["attribution"] for row in read["rows"]}
        self.assertEqual("estimated", found["base/system"])
        self.assertEqual("mixed", found["tool/Read"])
        self.assertEqual("measured", found["tool/Bash"])

    def test_context_dimensions_are_grouped_by_one_at_a_time_and_never_filtered(self) -> None:
        for parameters in (
            {"group_by": "context,context_source"},
            {"context": "tool"},
            {"context_source": "tool/Bash"},
            {"none": "context"},
        ):
            with self.subTest(parameters):
                status, body = self.answer(**{"from": day(0), "to": day(1), **parameters})
                self.assertEqual((400, "invalid_request"), (status, body["error"]["code"]))


#: The fields that say a skill's window, and the one a cut window sets: what a window may change.
WINDOW_FIELDS = ("skill_windows", "skill_windows_left", "truncated")


def without_windows(answer: Mapping) -> dict:
    """An answer with what says a skill's window taken out, its comparison's too."""

    kept = {name: value for name, value in answer.items() if name not in WINDOW_FIELDS}
    if isinstance(kept.get("comparison"), Mapping):
        kept["comparison"] = without_windows(kept["comparison"])
    return kept


class WindowReadTests(ContextCase):
    """A skill's window is read beside the split, cut and filtered as its stretch is, and added
    to no total, group, step or share."""

    def add_windows(self) -> None:
        # Two windows over the stretch across the hour, together more than it spent.
        self.skill_window(
            self.crossing, "planning", requests=4, tokens=(150, 1000, 30, None, 9, 2), cost=0.0042
        )
        self.skill_window(
            self.crossing, "review", requests=2, tokens=(100, 600, 20, None, 4, None), cost=0.003
        )
        # A window of a stretch with no price.
        self.skill_window(self.unpriced, "planning", requests=1, tokens=(4, 0, 0, None, 2, None))

    def test_no_read_adds_a_window_to_a_total_a_group_a_step_or_a_share(self) -> None:
        reads = [
            (parameters, group_by)
            for parameters in GroupsAddUpTests.REQUESTS
            for group_by in ("", "context", "context_source", "context,model", "model")
        ]
        answers = [
            {"by": by, "limit": limit, "since": day(0), "until": day(1)}
            for by in context.BY
            for limit in (2, 50)
        ]

        def summary(parameters: dict[str, str], group_by: str) -> dict:
            return self.usage(**parameters, **({"group_by": group_by} if group_by else {}))

        before = [summary(*one) for one in reads]
        told = [self.three(**arguments) for arguments in answers]
        self.add_windows()
        after = [summary(*one) for one in reads]
        told_after = [self.three(**arguments) for arguments in answers]

        self.assertEqual(
            [without_windows(answer) for answer in before],
            [without_windows(answer) for answer in after],
        )
        self.assertEqual(
            [[without_windows(answer) for answer in three] for three in told],
            [[without_windows(answer) for answer in three] for three in told_after],
        )
        # The control: the reads after did read the windows.
        self.assertTrue(all(answer["skill_windows"] for answer in after[1:4]))
        self.assertTrue(all(answer[0]["skill_windows"] for answer in told_after))

    def test_a_window_is_cut_by_time_and_filtered_as_its_stretch(self) -> None:
        self.add_windows()
        first_hour = self.usage(**{"from": stamp(0), "to": stamp(HOUR)}, group_by="context")
        self.assertEqual(
            [("planning", 2, 75, 500), ("review", 1, 50, 300)],
            [
                (
                    line["skill"],
                    line["requests"],
                    line["tokens"]["input"],
                    line["tokens"]["cached_read"],
                )
                for line in first_hour["skill_windows"]
            ],
        )
        (alone,) = self.usage(executor="s-2", group_by="context_source")["skill_windows"]
        self.assertEqual(
            {
                "skill": "planning",
                "requests": 1,
                "tokens": {
                    "input": 4,
                    "cached_read": 0,
                    "cache_write_5m": 0,
                    "cache_write_1h": None,
                    "output": 2,
                    "reasoning": None,
                },
                "estimated_api_cost_usd": None,
                "unpriced_tokens": 6,
            },
            alone,
        )

    def test_only_a_read_by_what_the_context_held_says_the_windows(self) -> None:
        # Any other read keeps the keys it had before the windows, its comparison's too.
        self.add_windows()
        for answer in (self.usage(group_by="model", compare="true"), self.usage()):
            self.assertNotIn("skill_windows", answer)
            self.assertNotIn("skill_windows", answer["comparison"] or {})
        by_context = self.usage(group_by="context", compare="true")
        self.assertEqual(
            ["planning", "review"], [line["skill"] for line in by_context["skill_windows"]]
        )
        self.assertEqual([], by_context["comparison"]["skill_windows"])

    def test_the_command_the_http_read_and_the_tool_say_the_windows_alike(self) -> None:
        self.add_windows()
        command, http, tool = self.three(since=day(0), until=day(1), limit=1)
        self.assertEqual(command, http)
        self.assertEqual(command, tool)
        self.assertEqual(
            (["planning"], 1, context.WINDOW_BASIS),
            (
                [line["skill"] for line in command["skill_windows"]],
                command["skill_windows_left"],
                command["window_basis"],
            ),
        )
        self.assertFalse(command["truncated"])

    def test_the_text_says_the_windows_apart_from_every_total(self) -> None:
        self.add_windows()
        text = self.command("--since", day(0), "--until", day(1))
        windows = text[text.index("While each skill ran") :]
        self.assertIn("in no total", windows)
        self.assertIn("planning, 5 requests", windows)
        self.assertIn("review, 2 requests", windows)


class ListingTests(UsageStore):
    """The listing's part shared out among its skills adds up to it exactly."""

    def setUp(self) -> None:
        super().setUp()
        self.session("s-1")
        segment = self.segment("s-1", 0, HOUR, tokens=(10, 7, 0, None, 0, None), cost=0.00001)
        # Three skills of equal lines: a third of 10 rounds to 3, and three of them lose one.
        self.part(
            segment,
            "skill",
            "*",
            "listing",
            tokens=(10, 7, 0, 0, 0, 0),
            cost=0.00001,
            calls=2,
            appended=10,
            version=1,
        )
        self.listing_shares("s-1", 1, {"beta": 40, "alpha": 40, "gamma": 40})

    def answer(self, by: str) -> dict:  # type: ignore[override]
        return context.read(self.conn, context.query(since=day(0), until=day(1), by=by, limit=50))

    def test_the_skills_add_up_to_the_listing_by_largest_remainder(self) -> None:
        listing = self.answer("listing")
        self.assertEqual(
            [("alpha", 4, 3), ("beta", 3, 2), ("gamma", 3, 2)],
            [
                (row["skill"], row["tokens"]["input"], row["tokens"]["cached_read"])
                for row in listing["sources"]
            ],
        )
        (part,) = [row for row in self.answer("source")["sources"] if row["subject"] == "*"]
        self.assertEqual(added([part]), added(listing["sources"]))
        self.assertEqual(
            [4, 3, 3], [micros(row["estimated_api_cost_usd"]) for row in listing["sources"]]
        )
        self.assertEqual([0.4118, 0.2941, 0.2941], [row["share"] for row in listing["sources"]])

    def test_a_skills_share_is_estimated_and_has_no_records_of_its_own(self) -> None:
        for row in self.answer("listing")["sources"]:
            self.assertEqual(("estimated", None), (row["attribution"], row["calls"]))


class AnswerTests(ContextCase):
    """The command, the HTTP read and the tool give one answer, and the tool's is held short."""

    def test_the_command_the_http_read_and_the_tool_answer_alike(self) -> None:
        for arguments in (
            {"since": day(0), "until": day(1)},
            {"since": stamp(1800), "until": stamp(HOUR + 1800), "by": "class"},
            {"since": day(0), "until": day(1), "item": self.reference, "limit": 2},
            {"since": day(0), "until": day(1), "session": "s-2", "by": "listing"},
        ):
            with self.subTest(arguments):
                command, http, tool = self.three(**arguments)
                self.assertEqual(command, http)
                self.assertEqual(command, tool)
                self.assertEqual(context.INTERFACE, command["interface_version"])

    def test_only_successful_cli_and_mcp_reads_count_by_their_local_day(self) -> None:
        arguments = {"since": day(0), "until": day(1)}
        argv = ("--json", "--since", day(0), "--until", day(1))
        with self.assertRaises(SystemExit):
            self.command(*argv, "--limit", "51")
        with self.assertRaises(usage.UsageQueryError):
            mcp_surface.run_tool_call(self.conn, TOOL, {**arguments, "limit": 51})
        status, _ = api.handle_get(
            self.conn, api.CONTEXT_PATH, {"from": [day(0)], "to": [day(1)]}
        ) or (0, {})
        self.assertEqual(200, status)
        self.assertEqual([], self.conn.execute("SELECT * FROM analytics_surface_uses").fetchall())

        read_at = dt.datetime(2030, 3, 4, 23, 45, tzinfo=dt.UTC)
        with mock.patch.object(uses, "_now", return_value=read_at):
            answer = json.loads(self.command(*argv))
            self.assertEqual(answer, mcp_surface.run_tool_call(self.conn, TOOL, arguments))
            self.assertEqual(answer, json.loads(self.command(*argv)))
        self.assertEqual(
            [
                (read_at.astimezone().date().isoformat(), "context_cli", 2),
                (read_at.astimezone().date().isoformat(), "context_mcp", 1),
            ],
            [
                tuple(row)
                for row in self.conn.execute(
                    "SELECT day, kind, count FROM analytics_surface_uses ORDER BY kind"
                )
            ],
        )

    def test_a_writer_holding_the_counter_store_does_not_change_the_read(self) -> None:
        arguments = {"since": day(0), "until": day(1)}
        answer = context.read(self.conn, context.query(since=day(0), until=day(1)))
        with contextlib.closing(sqlite3.connect(store.db_path())) as writer:
            writer.execute("BEGIN IMMEDIATE")
            self.assertEqual(
                answer, json.loads(self.command("--json", "--since", day(0), "--until", day(1)))
            )
            self.assertEqual(answer, mcp_surface.run_tool_call(self.conn, TOOL, arguments))
        self.assertEqual([], self.conn.execute("SELECT * FROM analytics_surface_uses").fetchall())

    def test_the_classes_and_the_sources_add_up_to_the_period(self) -> None:
        prior = self.usage()["total"]
        answer = context.read(self.conn, context.query(since=day(0), until=day(1), limit=2))
        self.assertEqual(whole(prior), added(answer["classes"]))
        self.assertEqual(whole(prior), whole(answer["total"]))
        self.assertEqual(2, len(answer["sources"]))
        lines = [*answer["sources"], answer["rest"], *answer["unattributed"]]
        self.assertEqual(whole(prior), added(lines))
        self.assertEqual(
            len({(row["class"], row["subject"]) for row in self.sources()}) - 2,
            answer["rest"]["count"],
        )

    def sources(self) -> list[dict]:
        return context.read(self.conn, context.query(since=day(0), until=day(1), limit=50))[
            "sources"
        ]

    def test_an_item_reads_its_own_work(self) -> None:
        answer = context.read(
            self.conn, context.query(since=day(0), until=day(1), item=self.reference)
        )
        prior = self.usage(work_item=self.item_id)["total"]
        self.assertEqual(whole(prior), whole(answer["total"]))
        self.assertEqual(
            ("item", self.reference), (answer["item"]["scope"], answer["item"]["reference"])
        )

    def test_a_goal_reads_the_work_under_it(self) -> None:
        goal, goal_id = self.item("A goal", kind="goal")
        _, task_id = self.item("Under it", parent=goal_id)
        segment = self.segment(
            "s-1", 6 * HOUR, 7 * HOUR, item=task_id, tokens=(3, 0, 0, None, 1, None)
        )
        self.part(segment, "user", "text", "text", tokens=(3, 0, 0, 0, 0, 0), calls=1)
        self.part(segment, "output", "response", "response", tokens=(0, 0, 0, 0, 1, 0))
        answer = context.read(self.conn, context.query(since=day(0), until=day(1), item=goal))
        self.assertEqual(
            ("tree", 3, 1),
            (
                answer["item"]["scope"],
                answer["total"]["tokens"]["input"],
                answer["total"]["tokens"]["output"],
            ),
        )

    def test_an_item_the_store_does_not_hold_is_not_found(self) -> None:
        status, body = api.error_response(context.ItemNotFoundError("no work item MAIN-999"))
        self.assertEqual((404, "not_found"), (status, body["error"]["code"]))
        with self.assertRaises(context.ItemNotFoundError):
            context.read(self.conn, context.query(item="MAIN-999"))

    def test_limit_is_ten_by_default_and_fifty_at_most(self) -> None:
        self.assertEqual(10, context.query().limit)
        self.assertEqual(50, context.query(limit=50).limit)
        for limit in (0, 51, True, 2.0, "3"):
            with self.subTest(limit=limit), self.assertRaises(usage.UsageQueryError):
                context.query(limit=limit)
        for refused in ({"limit": 51}, {"by": "skill"}, {"colour": "red"}):
            with self.subTest(refused):
                with self.assertRaises(usage.UsageQueryError):
                    mcp_surface.call_tool(self.conn, TOOL, refused)

    def test_the_text_names_each_class(self) -> None:
        text = self.command("--since", day(0), "--until", day(1))
        for klass in ("base", "tool", "output", "unattributed"):
            self.assertIn(f"\n  {klass} ", text)


class CapTests(UsageStore):
    """The tool's answer is at most `MAX_CHARACTERS` long: what it leaves out is in `rest`."""

    SOURCES = 50

    def setUp(self) -> None:
        super().setUp()
        self.session("s-1")
        segment = self.segment(
            "s-1", 0, HOUR, tokens=(self.SOURCES * 1000, 0, 0, None, 0, None), cost=0.5
        )
        for index in range(self.SOURCES):
            # Long made-up names make fifty sources longer than the cap.
            self.part(
                segment,
                "tool",
                f"mcp:server-{index:02d}/{'a-long-tool-name-' * 4}{index}",
                "result",
                tokens=(1000, 0, 0, 0, 0, 0),
                cost=0.01,
                calls=1,
                appended=1000,
            )

    def test_the_tools_answer_stays_under_the_cap_and_rest_takes_what_was_cut(self) -> None:
        arguments = {"since": day(0), "until": day(1), "limit": 50}
        full = context.read(self.conn, context.query(**arguments))  # type: ignore[arg-type]
        self.assertGreater(context.characters(full), context.MAX_CHARACTERS)
        self.assertEqual((50, None, False), (len(full["sources"]), full["rest"], full["truncated"]))
        tool = mcp_surface.call_tool(self.conn, TOOL, arguments)
        assert isinstance(tool, dict)
        text = mcp_surface.tool_result(tool)["content"][0]["text"]  # type: ignore[index]
        self.assertLessEqual(len(text), context.MAX_CHARACTERS)
        shown = len(tool["sources"])
        self.assertTrue(tool["truncated"])
        self.assertLess(0, shown)
        self.assertEqual(full["sources"][:shown], tool["sources"])
        self.assertEqual(self.SOURCES - shown, tool["rest"]["count"])
        self.assertEqual(added(full["sources"][shown:]), whole(tool["rest"]))
        # One more source would not have fitted.
        wider = {**tool, "sources": full["sources"][: shown + 1]}
        self.assertGreater(context.characters(wider), context.MAX_CHARACTERS)
        self.assertEqual(
            {**full, "sources": [], "rest": None, "truncated": None},
            {**tool, "sources": [], "rest": None, "truncated": None},
        )

    def test_the_windows_are_cut_before_the_sources(self) -> None:
        arguments = {"since": day(0), "until": day(1), "limit": 50}
        (segment,) = [int(row[0]) for row in self.conn.execute("SELECT id FROM usage_segments")]
        for index in range(self.SOURCES):
            self.skill_window(
                segment, f"skill-{index:02d}", requests=1, tokens=(10, 0, 0, None, 0, None)
            )
        full = context.read(self.conn, context.query(**arguments))  # type: ignore[arg-type]
        self.assertEqual(
            (self.SOURCES, 0), (len(full["skill_windows"]), full["skill_windows_left"])
        )
        tool = mcp_surface.call_tool(self.conn, TOOL, arguments)
        assert isinstance(tool, dict)
        self.assertLessEqual(context.characters(tool), context.MAX_CHARACTERS)
        # The sources alone pass the cap: every window went before the first source did.
        self.assertEqual(
            ([], self.SOURCES, True),
            (tool["skill_windows"], tool["skill_windows_left"], tool["truncated"]),
        )
        self.assertLess(0, len(tool["sources"]))
        self.assertEqual(full["sources"][: len(tool["sources"])], tool["sources"])

    def test_an_answer_under_the_cap_is_not_cut(self) -> None:
        tool = mcp_surface.call_tool(self.conn, TOOL, {"since": day(0), "until": day(1)})
        assert isinstance(tool, dict)
        self.assertEqual(
            (10, 40, False), (len(tool["sources"]), tool["rest"]["count"], tool["truncated"])
        )
