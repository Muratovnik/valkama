"""What the requests made while a skill ran spent: the window the reader writes beside the parts.

A skill's window runs from the record that brings its call into the context to the end of its
turn, and takes in every subagent launched within it, whole. The cases are transcripts made up
to show each edge: where a window starts and ends, a skill run as a `/` command, a subagent launched inside it and one launched
after it, two skills in one turn, a turn read in two passes, and a run read again. Every id,
name, time and count is invented.

The expected tokens are added up by hand from the usage each made-up request reports; an expected
cost is the cost the store gives a stretch of the same requests outside any window, so it does
not come from the window's own arithmetic.
"""

from __future__ import annotations

import json
from unittest import mock

from server.telemetry import usage_collect, usage_rebuild
from server.telemetry.usage_ledger import TOKEN_COLUMNS
from tests.usage_fixtures import HOUR, Case, CodexRun, stamp, usage

#: What a request inside a window spends in these cases, and what one outside spends.
INSIDE = usage(input_tokens=7, read=50, write_5m=11, output=3)
OUTSIDE = usage(input_tokens=1000, read=0, write_5m=0, output=1)


def inside(count: int) -> dict[str, int]:
    """The tokens `count` requests that each spent `INSIDE` add up to, by column."""

    return {
        "input_tokens": 7 * count,
        "cached_read_tokens": 50 * count,
        "cache_write_5m_tokens": 11 * count,
        "output_tokens": 3 * count,
    }


class WindowCase(Case):
    def windows(self, session: str = "sess-1", agent: str = "") -> dict[str | None, dict]:
        """A run's windows by skill, added up over its segments: requests, the four kinds a
        Claude request reports, cost and how many rows hold them."""

        found: dict[str | None, dict] = {}
        for row in self.reader.execute(
            "SELECT w.* FROM usage_skill_windows w JOIN usage_segments s ON s.id = w.segment_id"
            " WHERE s.session_id = ? AND s.agent_id = ?",
            (session, agent),
        ):
            into = found.setdefault(
                row[1], {"requests": 0, "rows": 0, "cost": 0.0, **dict.fromkeys(inside(0), 0)}
            )
            into["requests"] += row[2]
            into["rows"] += 1
            into["cost"] += row[9] or 0.0
            for column in inside(0):
                into[column] += row[3 + list(TOKEN_COLUMNS.values()).index(column)] or 0
        return found

    def window_rows(self) -> int:
        return int(self.reader.execute("SELECT COUNT(*) FROM usage_skill_windows").fetchone()[0])

    def spent(self, session: str = "sess-1", agent: str = "", since: float = 0.0) -> float:
        """The cost the store gives a run's segments from `since` on."""

        return sum(
            float(row["estimated_api_cost_usd"] or 0.0)
            for row in self.segments(session, agent)
            if row["started_at"] >= stamp(since)
        )

    def assert_window(self, found: dict, requests: int, cost: float) -> None:
        self.assertEqual(
            {"requests": requests, **inside(requests)},
            {key: found[key] for key in ("requests", *inside(0))},
        )
        self.assertAlmostEqual(cost, found["cost"], places=9)


class WindowTests(WindowCase):
    def test_a_window_runs_from_the_skills_call_to_the_end_of_its_turn(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        # The request that calls the skill has not read it: it is outside the window.
        run.skill(10, "s1", "planning", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "planning")
        run.reply(30, tools=(("t1", "Read"),), spent=INSIDE)
        run.result(40, "t1")
        run.end_turn(50, spent=INSIDE)
        # The next turn is a turn of its own, the window closed.
        run.prompt(600)
        run.end_turn(610, spent=INSIDE)
        self.read()

        found = self.windows()
        self.assertEqual(["planning"], list(found))
        # The turn after holds one request like each of the window's: its cost is the measure.
        self.assert_window(found["planning"], 2, 2 * self.spent(since=600))
        self.assert_parts_add_up()

    def test_a_skill_run_as_a_slash_command_is_named_by_its_prompt(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        # What the client writes for `/review`: the prompt naming the command, then the body.
        run.prompt(
            0,
            "<command-message>review</command-message>\n<command-name>/review</command-name>"
            "\n<command-args>the change</command-args>",
        )
        run.prompt(1, "Base directory for this skill: x\n\nbody", origin=None, isMeta=True)
        run.reply(10, tools=(("t1", "Read"),), spent=INSIDE)
        run.result(20, "t1")
        run.end_turn(30, spent=INSIDE)
        # A plain prompt names no command: a body after it, which no call asked for, is unnamed.
        run.prompt(600, "<command-name>")
        run.prompt(601, "Base directory for this skill: y\n\nbody", origin=None, isMeta=True)
        run.end_turn(610, spent=INSIDE)
        self.read()
        found = self.windows()
        self.assertEqual({"review": 2, None: 1}, {k: v["requests"] for k, v in found.items()})

        # Read again a record at a time, the prompt and its body in chunks of their own.
        with mock.patch.object(usage_collect, "CHUNK_BYTES", 256):
            report = usage_rebuild.rebuild(self.reader, self.store_path, session="sess-1")
        self.assertEqual([usage_rebuild.REBUILT], [line.outcome for line in report.runs])
        self.assertEqual(found, self.windows())

    def test_two_skills_in_one_turn_each_count_from_their_own_call(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "alpha", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "alpha")
        run.skill(30, "s2", "beta", spent=INSIDE)
        run.skill_loaded(40, "s2", "beta")
        # Calling a skill already running opens no second window of it.
        run.skill(50, "s3", "alpha", spent=INSIDE)
        run.skill_loaded(60, "s3", "alpha")
        run.end_turn(70, spent=INSIDE)
        run.prompt(600)
        run.end_turn(610, spent=INSIDE)
        self.read()

        found = self.windows()
        one = self.spent(since=600)
        self.assert_window(found["alpha"], 3, 3 * one)
        self.assert_window(found["beta"], 2, 2 * one)
        # The windows overlap: together they hold more requests than the turn made after its
        # first call, and nothing adds them up.
        self.assertGreater(found["alpha"]["requests"] + found["beta"]["requests"], 3)

    def test_a_subagent_launched_in_the_window_counts_whole_and_one_launched_after_does_not(
        self,
    ) -> None:
        run = self.session()
        inner = self.subagent("sess-1", "a-inner")
        later = self.subagent("sess-1", "a-later")
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "review", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "review")
        run.reply(30, tools=(("t1", "Agent"),), spent=INSIDE)
        inner.prompt(31, origin=None)
        inner.reply(35, tools=(("i1", "Read"),), spent=INSIDE)
        inner.result(38, "i1")
        inner.end_turn(40, spent=INSIDE)
        run.agent_done(50, "t1", "a-inner")
        run.end_turn(60, spent=INSIDE)
        # In the next turn the window is closed: a subagent launched now is outside it.
        run.prompt(600)
        run.reply(610, tools=(("t2", "Agent"),), spent=OUTSIDE)
        later.prompt(611, origin=None)
        later.end_turn(620, spent=INSIDE)
        run.agent_done(630, "t2", "a-later")
        run.end_turn(640, spent=OUTSIDE)
        self.read()

        self.assert_window(self.windows()["review"], 2, 2 * self.spent("sess-1", "a-later"))
        self.assert_window(
            self.windows("sess-1", "a-inner")["review"],
            2,
            2 * self.spent("sess-1", "a-later"),
        )
        self.assertEqual({}, self.windows("sess-1", "a-later"))
        self.assertEqual(
            {"a-inner": ["review"]}, json.loads(self.run_row()["state"])["ledger"]["launched"]
        )

    def test_a_subagent_read_before_the_result_naming_it_is_read_again_with_its_window(
        self,
    ) -> None:
        run = self.session()
        inner = self.subagent("sess-1", "a-inner")
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "review", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "review")
        run.reply(30, tools=(("t1", "Agent"),), spent=INSIDE)
        inner.prompt(31, origin=None)
        inner.end_turn(40, spent=INSIDE)
        # Read while the subagent's call is still waiting: nothing names the subagent yet.
        self.read()
        self.assertEqual({}, self.windows("sess-1", "a-inner"))
        self.assertNotEqual(0, self.run_row("sess-1", "a-inner")["reading"])

        run.agent_done(50, "t1", "a-inner")
        run.end_turn(60, spent=INSIDE)
        self.read()
        # The result named it: its run is stale, and reading it again finds its window.
        self.assertEqual(0, self.run_row("sess-1", "a-inner")["reading"])
        report = usage_rebuild.rebuild(
            self.reader, self.store_path, session="sess-1", agent="a-inner"
        )
        self.assertEqual([usage_rebuild.REBUILT], [line.outcome for line in report.runs])
        self.assertEqual(["review"], list(self.windows("sess-1", "a-inner")))
        self.assertEqual(1, self.windows("sess-1", "a-inner")["review"]["requests"])
        # A later write of the main run leaves a subagent read with its window as it is.
        run.prompt(600)
        run.end_turn(610)
        self.read()
        self.assertNotEqual(0, self.run_row("sess-1", "a-inner")["reading"])

    def test_a_background_subagent_named_at_once_is_read_with_its_window(self) -> None:
        run = self.session()
        inner = self.subagent("sess-1", "a-back")
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "review", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "review")
        run.reply(30, tools=(("t1", "Agent"),), spent=INSIDE, background=True)
        run.agent_launched(31, "t1", "a-back")
        run.end_turn(40, spent=INSIDE)
        inner.prompt(32, origin=None)
        inner.end_turn(45, spent=INSIDE)
        self.read()

        self.assertEqual(1, self.windows("sess-1", "a-back")["review"]["requests"])
        self.assertNotEqual(0, self.run_row("sess-1", "a-back")["reading"])

    def test_a_turn_read_in_two_passes_keeps_one_row_of_its_window(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "planning", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "planning")
        run.reply(30, tools=(("t1", "Read"),), spent=INSIDE)
        self.read()
        self.assertEqual(1, self.windows()["planning"]["requests"])
        run.result(40, "t1")
        run.end_turn(50, spent=INSIDE)
        self.read()

        rows = self.window_rows()
        found = self.windows()["planning"]
        self.assertEqual((2, rows), (found["requests"], found["rows"]))

    def test_reading_a_run_again_writes_the_same_windows_once(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "planning", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "planning")
        run.end_turn(30, spent=INSIDE)
        run.prompt(600)
        run.skill(610, "s2", "planning", spent=OUTSIDE)
        run.skill_loaded(620, "s2", "planning")
        run.end_turn(630, spent=INSIDE)
        self.read()
        before = (self.windows(), self.window_rows())

        with mock.patch.object(usage_collect, "CHUNK_BYTES", 256):
            report = usage_rebuild.rebuild(self.reader, self.store_path, session="sess-1")
        self.assertEqual([usage_rebuild.REBUILT], [line.outcome for line in report.runs])
        self.assertEqual(before, (self.windows(), self.window_rows()))
        self.assertEqual(2, before[0]["planning"]["requests"])

    def test_the_windows_are_written_in_the_segments_transaction(self) -> None:
        run = self.session()
        self.ticks((0, HOUR))
        run.prompt(0)
        run.skill(10, "s1", "planning", spent=OUTSIDE)
        run.skill_loaded(20, "s1", "planning")
        run.end_turn(30, spent=INSIDE)

        # A failure after the rows are written, before the chunk commits, writes neither.
        with mock.patch.object(usage_collect, "mark_inheritors", side_effect=RuntimeError):
            self.read()
        self.assertEqual(["usage reader skipped a run: RuntimeError"], self.said)
        self.assertEqual((0, 0), (len(self.segments()), self.window_rows()))
        self.read()
        self.assertEqual(1, self.windows()["planning"]["requests"])


class CodexWindowTests(WindowCase):
    def test_a_skill_the_person_names_runs_from_its_message_to_the_end_of_the_turn(self) -> None:
        path = self.root / "codex" / "2030/03/04" / "rollout-sess-1.jsonl"
        run = CodexRun(path, "sess-1")
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES ('sess-1', 'codex', ?, 'active', ?, ?)",
            (str(path), stamp(0), stamp(0)),
        )
        self.conn.commit()
        self.ticks((0, HOUR))
        run.settings(1)
        run.started(1)
        run.message(2, role="user", text="<skill>\n<name>review</name>\nthe body</skill>")
        run.usage_record(10, input_tokens=100, cached=0, output=5)
        run.call(11, "c1")
        run.output(20, "c1")
        run.usage_record(30, input_tokens=200, cached=100, output=6)
        run.complete(31)
        run.started(600)
        run.message(601, role="user", text="something else")
        run.usage_record(610, input_tokens=300, cached=0, output=7)
        run.complete(611)
        self.read()

        (row,) = self.reader.execute(
            "SELECT skill, requests, input_tokens, cached_read_tokens, output_tokens"
            " FROM usage_skill_windows"
        ).fetchall()
        # Codex input includes the cache, which the reader takes out: 100 + (200 - 100).
        self.assertEqual(("review", 2, 200, 100, 11), tuple(row))
