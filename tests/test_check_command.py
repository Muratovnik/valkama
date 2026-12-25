"""`valkama check add` and what waits on what it registered.

The expectations are the plan's: the shell alone registers; the script is tried at once in
the environment it will live in; 0, 10 and 20 are its answers and anything else is none; a
changed file ends the wait and says so; the owner's switch stops every script; nobody is ever
asked. The scripts are stubs run by the interpreter the tests run on, whose answer stands in a
file outside their folder.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from server import (
    check_command,
    cli,
    housekeeping,
    http_surface,
    launcher,
    mcp_surface,
    store_lock,
    watch_runner,
    writable_store,
)
from server.ops import doctor
from server.planning import (
    composed,
    condition_kind,
    conditions,
    deferral,
    leases,
    participation,
    service,
    watch_scripts,
)
from server.telemetry import liveness
from tests.test_planning_closing import APPLY, AS_A, AS_B, NOW
from tests.test_planning_watches import Watches, stamp

STARTED = "2026-11-17T09:00:00Z"
UNTIL = "2027-03-01"


class Scripts(Watches):
    """A stub in a folder of its own that exits with the code in `answer.txt`, elsewhere."""

    def setUp(self) -> None:
        super().setUp()
        self.now = NOW
        clock = mock.patch.object(leases, "utc_now", lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        self.home = self.base / "check"
        self.home.mkdir()
        self.script = self.home / "check.py"
        self.code = self.base / "answer.txt"
        self.runs = self.base / "runs.txt"
        self.answers(10)
        self.write()
        self.enterContext(mock.patch.dict(os.environ, {launcher.LAUNCHER_ENV: str(self.base)}))
        self.enterContext(
            mock.patch.object(launcher, "watch_runner_command", lambda *_a, **_k: ([], self.base))
        )

    # -- the stub ----------------------------------------------------------------------------

    def write(self, more: str = "") -> None:
        self.script.write_text(
            f"import os, sys\nopen({str(self.runs)!r}, 'a').write('x')\n{more}\n"
            f"code = open({str(self.code)!r}).read()\nprint('stands at', code)\n"
            "sys.exit(int(code))\n",
            encoding="utf-8",
        )

    def answers(self, code: int) -> None:
        self.code.write_text(str(code), encoding="utf-8")

    def ran(self) -> int:
        return len(self.runs.read_text(encoding="utf-8")) if self.runs.exists() else 0

    # -- the command and the runner ------------------------------------------------------------

    def add(self, *, every: int = 5, timeout: int = 60, argv: list[str] | None = None) -> str:
        command = argv or [sys.executable, str(self.script)]
        return check_command.add(command, str(self.base), every=every, timeout=timeout).check_id

    def add_refused(self, **options: Any) -> str:
        with self.assertRaises(check_command.RefusedError) as caught:
            self.add(**options)
        self.assertEqual(0, self.kept(), "a refusal registers nothing")
        return str(caught.exception)

    def kept(self) -> int:
        return int(self.conn.execute("SELECT COUNT(*) FROM registered_checks").fetchone()[0])

    def later(self, **more: float) -> bool:
        self.now += timedelta(**more)
        return watch_runner.one_pass(self.conn, STARTED)

    # -- the carriers ---------------------------------------------------------------------------

    def waits(self, check: str, **more: object) -> dict:
        return self.put({"on": "script", "check": check, **more})

    def defer(self, check: str) -> dict:
        entry = {"until": UNTIL, "reason": "wait", "when": {"on": "script", "check": check}}
        answer = self.agent("apply_work_item_changes", AS_B, id=self.beta, defer=entry)
        return dict(answer["applied"]["defer"]["deferred"]["when"])

    def outcome(self) -> tuple[str, dict, str | None]:
        """What the last return of beta brought: its key, values and note."""

        row = self.conn.execute(
            "SELECT o.outcome_key, o.outcome_values, o.note FROM work_item_return_outcomes o"
            " JOIN work_item_events e ON e.id = o.event_id WHERE e.work_item_id = ?"
            " ORDER BY e.id DESC LIMIT 1",
            (self.identity(self.beta),),
        ).fetchone()
        return str(row[0]), json.loads(row[1]), row[2]

    def when(self) -> dict:
        return dict(service.get_work_item(self.conn, self.beta)["deferred"]["when"])

    def switch(self, value: str) -> None:
        self.person("/api/planning/participation", space=None, key="agent_scripts", value=value)

    def asked(self) -> int:
        return int(self.conn.execute("SELECT COUNT(*) FROM work_item_requests").fetchone()[0])


class AddTests(Scripts):
    def test_a_script_that_says_not_yet_is_registered_and_can_be_waited_for(self) -> None:
        with (
            contextlib.redirect_stdout(io.StringIO()) as said,
            contextlib.chdir(self.base),
            mock.patch.object(sys, "argv", ["valkama", *self.command("--every", "15")]),
        ):
            cli.main()
        (check, every, timeout, files) = self.conn.execute(
            "SELECT check_id, every_minutes, timeout_seconds, files FROM registered_checks"
        ).fetchone()
        self.assertEqual((15, 60), (every, timeout))
        self.assertIn(str(self.script), json.loads(files))
        self.assertIn("stands at 10", said.getvalue())
        self.assertIn(json.dumps({"on": "script", "check": check}), said.getvalue())
        found = self.waits(check)
        self.assertIn("check.py` exits 0, run every 15 min", found["condition"])
        self.assertEqual(0, self.asked())

    def command(self, *options: str) -> list[str]:
        return ["check", "add", *options, "--", sys.executable, "check/check.py"]

    def test_the_same_script_keeps_its_id_and_a_changed_one_gets_another(self) -> None:
        first = self.add()
        self.assertEqual(first, self.add())
        self.write("# changed")
        self.assertNotEqual(first, self.add())

    def test_what_is_settled_or_gives_no_answer_is_not_registered(self) -> None:
        self.answers(0)
        self.assertRegex(self.add_refused(), "settled already.*it has come")
        self.answers(20)
        self.assertRegex(self.add_refused(), "settled already.*it will not come")
        self.answers(3)
        self.assertIn("exit code 3", self.add_refused())
        self.write("raise ValueError('no such host')")
        said = self.add_refused()
        self.assertIn("exit code 1, which is no answer", said)
        self.assertIn("  | ValueError: no such host", said)
        self.write("import time; time.sleep(60)")
        self.assertIn("did not end in 1 s", self.add_refused(timeout=1))

    def test_a_script_that_needs_a_variable_of_the_shell_is_told_at_once(self) -> None:
        self.write("os.environ['GH_TOKEN']")
        with mock.patch.dict(os.environ, {"GH_TOKEN": "a-secret-value"}):
            said = self.add_refused()
        self.assertIn("KeyError: 'GH_TOKEN'", said)
        self.assertIn("no variable of your shell", said)
        self.assertNotIn("a-secret-value", said)

    def test_a_script_that_writes_code_beside_itself_is_refused(self) -> None:
        self.write(f"open({str(self.home / 'state.py')!r}, 'a').write('x')")
        self.assertRegex(self.add_refused(), r"the run changed .*state\.py")

    def test_the_log_it_follows_and_the_state_it_keeps_may_change(self) -> None:
        log, state = self.base / "build.log", self.home / "state.json"
        log.write_text("started\n", encoding="utf-8")
        self.write(f"open({str(state)!r}, 'a').write('x')")
        command = [sys.executable, str(self.script), str(log)]
        added = check_command.add(command, str(self.base), every=5, timeout=60)
        said = added.lines()
        self.assertIn(f"  {self.script}", said, "the answer names what is fixed")
        self.assertFalse([line for line in said if "build.log" in line or "state.json" in line])
        self.waits(added.check_id)
        log.write_text("started\ndone\n", encoding="utf-8")
        self.answers(0)
        self.later(minutes=5)
        self.assertEqual(["watch_fired"], [action for action, _detail in self.ended()])

    def test_bounds_are_held(self) -> None:
        for options in ({"every": 4}, {"every": 1441}, {"timeout": 0}, {"timeout": 121}):
            with self.subTest(options=options):
                self.assertIn("a whole number from", self.add_refused(**options))
        self.assertEqual(0, self.ran())

    def test_where_nothing_could_run_it_later_the_script_is_not_even_tried(self) -> None:
        with mock.patch.dict(os.environ, {launcher.LAUNCHER_ENV: ""}):
            self.assertIn("installed valkama command", self.add_refused())
        with mock.patch.object(
            launcher, "watch_runner_command", side_effect=launcher.LauncherError("not Windows")
        ):
            self.assertRegex(self.add_refused(), "not Windows.*send a signal")
        self.switch("off")
        self.assertIn("turned the scripts of agents off", self.add_refused())
        self.assertEqual(0, self.ran())

    def test_a_store_closed_to_writes_says_to_leave_the_sandbox(self) -> None:
        def closed() -> Any:
            conn = store_connect()
            conn.execute("PRAGMA query_only = ON")
            return conn

        store_connect = writable_store.store.connect
        with (
            mock.patch.object(writable_store.store, "connect", closed),
            mock.patch.object(
                writable_store, "immediate_write", side_effect=read_only("a readonly database")
            ),
        ):
            said = self.add_refused()
        self.assertRegex(said, "sandbox forbids it.*not run.*outside the sandbox")
        self.assertRegex(said, "github, package or http.*send yourself.*apply_work_item_changes")
        self.assertEqual(0, self.ran())

    def test_a_signal_to_a_closed_store_says_the_same_and_no_traceback(self) -> None:
        closed = mock.patch.object(
            writable_store.store, "connect", side_effect=read_only("unable to open database file")
        )
        newer = mock.patch.object(
            writable_store.store,
            "connect",
            side_effect=writable_store.store.StoreTooNewError(99, 1),
        )
        for how, words in (
            (closed, "sandbox forbids it.*No signal was sent.*apply_work_item_changes"),
            (newer, "written by a newer Valkama.*No signal was sent"),
        ):
            with (
                self.subTest(words=words),
                how,
                contextlib.redirect_stderr(io.StringIO()) as said,
                self.assertRaises(SystemExit) as ended,
            ):
                cli.signal_main(self.alpha, "built", None)
            self.assertEqual(1, ended.exception.code)
            self.assertRegex(said.getvalue(), f"^valkama signal: .*{words}")

    def test_a_store_another_process_writes_is_not_called_a_sandbox(self) -> None:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            with mock.patch.object(writable_store.store, "connect", self.impatient()):
                with self.assertRaises(check_command.RefusedError) as caught:
                    self.add()
        finally:
            self.conn.rollback()
        self.assertIn("again in a minute", str(caught.exception))
        self.assertNotIn("sandbox", str(caught.exception))

    def impatient(self) -> Callable[[], Any]:
        connect = writable_store.store.connect

        def opened() -> Any:
            conn = connect()
            conn.execute("PRAGMA busy_timeout = 10")
            return conn

        return opened


def read_only(message: str) -> Exception:
    import sqlite3

    error = sqlite3.OperationalError(message)
    error.sqlite_errorcode = sqlite3.SQLITE_READONLY
    return error


class DoorTests(Scripts):
    """No tool and no address registers a script or gives one to run."""

    NAMED: tuple[dict[str, object], ...] = (
        {"on": "script", "argv": ["python", "check.py"], "cwd": "C:/work"},
        {"on": "script", "command": "python check.py"},
        {"on": "script", "check": "k7f3", "argv": ["python"]},
        {"on": "script", "check": "k7f3"},
        {"on": "script"},
    )

    def test_a_tool_and_the_interface_take_the_id_of_a_registered_script_alone(self) -> None:
        for entry in self.NAMED:
            until = {"until": UNTIL, "reason": "wait", "when": entry}
            for write in (
                lambda entry=entry: self.watch(**entry),
                lambda until=until: self.agent(
                    "apply_work_item_changes", AS_B, id=self.beta, defer=until
                ),
                lambda until=until: self.person(APPLY, id=self.beta, defer=until),
                lambda until=until: self.agent(
                    "apply_work_item_changes",
                    AS_B,
                    id=self.alpha,
                    questions=[self.question(until)],
                ),
            ):
                with self.subTest(entry=entry):
                    _status, code, message = self.refused(write)
                    self.assertEqual("invalid_request", code)
                    self.assertRegex(message, "check")
        self.assertEqual((0, 0), (self.kept(), self.ran()))

    def question(self, until: dict[str, object]) -> dict[str, object]:
        option = {"id": "later", "label": "Later", "actions": [{"do": "defer", **until}]}
        field = {"id": "way", "label": "Way", "type": "choice", "required": True}
        return {
            "kind": "question",
            "prompt": "When?",
            "fields": [{**field, "options": [option, {"id": "no", "label": "No"}]}],
        }

    def test_no_tool_takes_a_command_and_none_is_named_for_it(self) -> None:
        def names(schema: object) -> set[str]:
            if isinstance(schema, dict):
                own = schema.get("properties")
                found = set(own) if isinstance(own, dict) else set()
                return found.union(*map(names, schema.values()))
            if isinstance(schema, list):
                return set().union(*map(names, schema))
            return set()

        for tool in mcp_surface.catalogue():
            with self.subTest(tool=tool["name"]):
                self.assertFalse(names(tool["inputSchema"]) & {"argv", "cwd", "timeout_seconds"})
                self.assertNotIn("check_add", str(tool["name"]))

    def test_every_write_to_the_table_is_one_module_s_and_no_server_loads_the_command(self) -> None:
        root = Path(http_surface.__file__).parent
        writers = {
            path.name
            for path in root.rglob("*.py")
            if "INTO registered_checks" in path.read_text(encoding="utf-8")
        }
        self.assertEqual({"watch_scripts.py"}, writers)
        callers = {
            path.name
            for path in root.rglob("*.py")
            if "watch_scripts.keep(" in path.read_text(encoding="utf-8")
        }
        self.assertEqual({"check_command.py"}, callers)
        found = subprocess.run(
            [
                sys.executable,
                "-c",
                "import sys\n"
                "from server import cli, http_surface, mcp_front, mcp_surface, on_demand\n"
                "print([name in sys.modules for name in ('server.check_command',"
                " 'server.watch_runner', 'server.mcp_surface')])",
            ],
            cwd=root.parent,
            capture_output=True,
            check=True,
        )
        self.assertEqual(b"[False, False, True]", found.stdout.strip())


class WaitTests(Scripts):
    def test_not_yet_waits_and_shows_what_it_said_and_then_the_work_comes_back(self) -> None:
        self.defer(self.add())
        self.assertTrue(self.later(minutes=5))
        self.assertEqual((2, "deferred"), (self.ran(), self.category(self.beta)))
        checked = self.when()["checked"]
        self.assertEqual(
            {"key": "script", "values": {"said": "stands at 10"}}, checked["seen_message"]
        )
        self.assertEqual(deferral.stamp(self.now + timedelta(minutes=5)), checked["next_at"])
        self.later(minutes=1)
        self.assertEqual(2, self.ran(), "it is not due")
        self.answers(0)
        self.assertFalse(self.later(minutes=5), "nothing waits any more")
        self.assertEqual("ready", self.category(self.beta))
        self.assertEqual(("script", {"did": None}, "stands at 0"), self.outcome())
        self.assertEqual(0, self.asked())

    def test_a_script_that_says_never_and_one_that_fails_are_told_apart(self) -> None:
        self.waits(self.add())
        self.answers(1)
        self.later(minutes=5)
        self.assertEqual([], self.ended(), "an uncaught error of Python is no answer")
        (shown,) = service.get_work_item(self.conn, self.alpha)["watches"]
        self.assertEqual(
            {"key": "script_exit", "values": {"code": 1, "said": "stands at 1"}},
            shown["checked"]["error_message"],
        )
        self.answers(20)
        self.later(minutes=6)
        ((action, detail),) = self.ended()
        self.assertEqual("watch_expired", action)
        self.assertIn("it will not come (exit code 20)", detail)
        self.assertIn("(untrusted text): stands at 20", detail)

    def test_a_day_of_the_machine_s_work_without_an_answer_ends_the_wait(self) -> None:
        self.defer(self.add())
        self.answers(7)
        database = str(self.conn.execute("PRAGMA database_list").fetchone()[2])
        while self.category(self.beta) == "deferred" and self.now < NOW + timedelta(days=2):
            for minute in range(0, 60, 2):
                liveness.tick(database, self.now.timestamp() + minute * 60)
            self.later(hours=1)
        key, values, _note = self.outcome()
        self.assertEqual(("unreadable", "script_exit"), (key, values["error"]["key"]))
        self.assertGreaterEqual(self.now, NOW + timedelta(days=1))

    def test_a_changed_file_is_not_run_and_ends_every_wait_with_that_reason(self) -> None:
        check = self.add()
        self.waits(check)
        self.defer(check)
        before = self.ran()
        self.answers(0)
        self.write("# another text")
        self.later(minutes=5)
        self.assertEqual(before, self.ran())
        key, values, _note = self.outcome()
        self.assertEqual(("script_changed", [str(self.script)]), (key, values["files"]))
        self.assertEqual("ready", self.category(self.beta))
        ((action, detail),) = self.ended()
        self.assertEqual("watch_expired", action, "the end of a watch wakes its setter")
        self.assertIn("register it again", detail)
        self.assertIn("script_changed", composed.NOT_COME)

    def test_a_script_changed_while_it_runs_answers_nothing(self) -> None:
        self.defer(self.add())
        self.write("")
        real = watch_runner.run

        def swapped(*given: Any) -> Any:
            found = real(*given)
            self.write("# put there meanwhile")
            return found

        self.answers(0)
        with mock.patch.object(watch_runner, "run", swapped):
            self.later(minutes=5)
        self.assertEqual("script_changed", self.outcome()[0])

    def test_a_folder_or_a_registration_that_is_gone_ends_the_wait(self) -> None:
        place = self.base / "place"
        place.mkdir()
        check = check_command.add(
            [sys.executable, str(self.script)], str(place), every=5, timeout=60
        ).check_id
        self.defer(check)
        place.rmdir()
        self.later(minutes=5)
        self.assertEqual(("script_changed", {"files": [str(place)]}), self.outcome()[:2])
        self.waits(self.add())
        self.conn.execute("DELETE FROM registered_checks")
        self.conn.commit()
        self.later(minutes=5)
        self.assertIn("registered no more", self.ended()[0][1])

    def test_one_run_answers_all_who_wait_and_starts_come_five_minutes_apart(self) -> None:
        check = self.add()
        self.waits(check)
        self.defer(check)
        self.later(minutes=1)
        self.assertEqual(1, self.ran(), "it ran a minute ago, as it was registered")
        self.later(minutes=4)
        self.assertEqual(2, self.ran())
        self.answers(0)
        self.later(minutes=5)
        self.assertEqual((3, "ready"), (self.ran(), self.category(self.beta)))
        self.assertEqual(["watch_fired"], [action for action, _detail in self.ended()])

    def test_a_run_ends_with_the_last_wait_on_it(self) -> None:
        watch = self.waits(self.add())
        self.write("")
        looks: list[int] = []

        def cancel(*given: Any) -> Any:
            allowed = given[-1]
            looks.append(allowed())
            self.agent(
                "apply_work_item_changes", AS_B, id=self.alpha, watch_cancel=watch["watch_id"]
            )
            looks.append(allowed())

        with mock.patch.object(watch_runner, "run", cancel):
            self.assertFalse(self.later(minutes=5))
        self.assertEqual([True, False], looks)

    def test_a_run_owed_since_the_machine_was_off_comes_before_the_expiry(self) -> None:
        database = str(self.conn.execute("PRAGMA database_list").fetchone()[2])
        for minute in range(-60, 1, 2):
            liveness.tick(database, NOW.timestamp() + minute * 60)
        self.waits(self.add(), expires_days=1)
        self.answers(0)
        after = NOW + timedelta(days=3)
        self.sweep(after)
        self.assertEqual([], self.ended())
        self.now = after
        self.later(minutes=1)
        self.assertEqual(["watch_fired"], [action for action, _detail in self.ended()])

    def test_an_expiry_does_not_wait_for_a_runner_that_never_comes(self) -> None:
        database = str(self.conn.execute("PRAGMA database_list").fetchone()[2])
        self.waits(self.add(), expires_days=1)
        for minute in range(0, 60, 2):
            liveness.tick(database, (NOW + timedelta(days=3, minutes=minute)).timestamp())
        self.sweep(NOW + timedelta(days=3, hours=1))
        self.assertEqual(["watch_expired"], [action for action, _detail in self.ended()])


class UnrunTests(Scripts):
    """A wait whose script nobody ran says so, and not that what it waited for did not come."""

    def test_the_card_says_since_when_an_overdue_script_has_not_run(self) -> None:
        check = self.add()
        self.waits(check)
        self.defer(check)
        self.now += timedelta(minutes=14)
        self.assertNotIn("unrun_since", self.when()["checked"], "the runner may still come")
        self.now += timedelta(minutes=2)
        (shown,) = service.get_work_item(self.conn, self.alpha)["watches"]
        for checked in (self.when()["checked"], shown["checked"]):
            self.assertEqual(stamp(NOW), checked["unrun_since"])
        self.later()
        self.assertNotIn("unrun_since", self.when()["checked"], "it ran")

    def test_a_machine_that_was_off_is_not_a_script_that_does_not_run(self) -> None:
        database = str(self.conn.execute("PRAGMA database_list").fetchone()[2])
        for minute in range(-60, 1, 2):
            liveness.tick(database, NOW.timestamp() + minute * 60)
        self.defer(self.add())
        self.now += timedelta(days=2)
        self.assertNotIn("unrun_since", self.when()["checked"])

    def nobody_looked(self, off: bool) -> None:
        check = self.add()
        self.waits(check, expires_days=1)
        self.defer(check)
        if off:
            self.switch("off")
        self.sweep(datetime.fromisoformat(f"{UNTIL}T01:00:00+00:00"))
        self.assertEqual(("script_idle", {"since": stamp(NOW), "off": off}), self.outcome()[:2])
        [(action, detail)] = self.ended()
        self.assertEqual("watch_expired", action)
        self.assertIn(f"has not run since {stamp(NOW)}", detail)

    def test_the_end_of_a_wait_nobody_looked_at_says_so(self) -> None:
        self.nobody_looked(off=False)
        self.assertIn("script_idle", composed.NOT_COME)

    def test_so_does_the_end_of_one_the_owner_switched_off(self) -> None:
        self.nobody_looked(off=True)

    def test_a_script_that_ran_to_the_end_leaves_the_plain_outcome(self) -> None:
        self.waits(self.add(every=1440), expires_days=1)
        self.later(days=1)
        self.sweep(self.now + timedelta(minutes=1))
        self.assertIn("the time ran out", self.ended()[-1][1])


class SwitchTests(Scripts):
    def test_turned_off_nothing_runs_the_card_says_so_and_the_day_still_comes(self) -> None:
        check = self.add()
        self.waits(check)
        self.defer(check)
        self.assertNotIn("off", self.when()["checked"])
        self.switch("off")
        self.answers(0)
        self.assertFalse(self.later(minutes=5), "the runner has nothing to stay for")
        self.assertEqual((1, []), (self.ran(), self.ended()))
        self.assertIs(True, self.when()["checked"]["off"])
        (shown,) = service.get_work_item(self.conn, self.alpha)["watches"]
        self.assertIs(True, shown["checked"]["off"])
        self.assertEqual([], doctor._watch_runner_check(), "a runner nobody wants is not missed")
        _status, code, message = self.refused(lambda: self.waits(check))
        self.assertEqual(("watch_impossible", True), (code, "turned the scripts" in message))
        self.sweep(datetime.fromisoformat(f"{UNTIL}T01:00:00+00:00"))
        self.assertEqual(("ready", "script_idle"), (self.category(self.beta), self.outcome()[0]))

    def test_whoever_waits_for_a_script_goes_on_by_itself_only_while_scripts_run(self) -> None:
        wait = condition_kind.Wait({}, STARTED)
        comes = conditions.KINDS["script"].comes
        self.assertEqual(condition_kind.SOON, comes(self.conn, wait, NOW))
        self.switch("off")
        self.assertEqual(condition_kind.BY_OTHERS, comes(self.conn, wait, NOW))

    def test_turned_off_it_stops_a_script_that_runs(self) -> None:
        self.waits(self.add())
        self.write("")
        looks: list[bool] = []

        def turned(*given: Any) -> Any:
            looks.append(given[-1]())
            participation.write_value(self.conn, None, "agent_scripts", "off")
            self.conn.commit()
            looks.append(given[-1]())

        with mock.patch.object(watch_runner, "run", turned):
            self.later(minutes=5)
        self.assertEqual(([True, False], []), (looks, self.ended()))


class TidyTests(Scripts):
    def test_a_script_is_forgotten_a_month_after_the_last_wait_on_it(self) -> None:
        waited, idle = self.add(), self.add(every=10)
        self.defer(waited)
        self.sweep(NOW + timedelta(days=29))
        self.assertEqual(2, self.kept())
        self.sweep(NOW + timedelta(days=31))
        self.assertIsNone(watch_scripts.registered(self.conn, idle))
        self.now = NOW + timedelta(days=31)
        self.agent("claim_work_item", AS_A, id=self.beta)
        self.sweep(NOW + timedelta(days=60))
        self.assertIsNotNone(watch_scripts.registered(self.conn, waited), "its wait just ended")
        self.sweep(NOW + timedelta(days=62))
        self.assertEqual(0, self.kept())


class StartTests(Scripts):
    """Who starts the runner, and when it goes."""

    def rounds(self, seconds: float = 0.3) -> tuple[list[object], list[str]]:
        started: list[object] = []
        said: list[str] = []

        def start(directory: object, **_options: object) -> int:
            started.append(directory)
            return 1

        with (
            mock.patch.object(housekeeping, "CONDITIONS_START_SECONDS", 0.0),
            mock.patch.object(housekeeping, "CONDITIONS_PAUSE_SECONDS", 0.01),
            mock.patch.object(launcher, "start_watch_runner", start),
        ):
            loop = housekeeping.start_condition_checks(said.append)
            time.sleep(seconds)
            loop.stop()
        return started, said

    def test_the_maintenance_starts_it_once_and_only_while_one_is_wanted(self) -> None:
        self.assertEqual(([], []), self.rounds(), "nothing waits")
        self.waits(self.add())
        self.assertEqual(([str(self.base)], []), self.rounds())
        with mock.patch.dict(os.environ, {launcher.LAUNCHER_ENV: ""}):
            self.assertEqual(([], []), self.rounds(), "a checkout starts nobody else's")
        self.later(minutes=1)
        self.assertEqual(([], []), self.rounds(), "one passes")
        self.now += timedelta(minutes=6)
        self.assertEqual(([str(self.base)], []), self.rounds(), "it died")
        self.switch("off")
        self.assertEqual(([], []), self.rounds())

    def test_it_ends_by_itself_and_takes_its_heartbeat_away(self) -> None:
        self.waits(self.add())
        self.answers(0)
        self.now += timedelta(minutes=5)
        self.assertEqual(0, watch_runner.serve(pause=self.fail))
        self.assertEqual(["watch_fired"], [action for action, _detail in self.ended()])
        self.assertIsNone(watch_scripts.runner(self.conn).passed_at)

    def test_a_second_one_runs_nothing(self) -> None:
        self.waits(self.add())
        self.now += timedelta(minutes=5)
        with (
            store_lock.listener_lease(os.environ["VALKAMA_DB"], role="watch-runner") as held,
            contextlib.redirect_stderr(io.StringIO()) as said,
        ):
            self.assertTrue(held)
            self.assertEqual(0, watch_runner.serve(pause=self.fail))
        self.assertIn("already", said.getvalue())
        self.assertEqual(1, self.ran())

    def test_a_replaced_release_lets_the_new_one_take_over_while_a_script_waits(self) -> None:
        self.waits(self.add())
        named = [str(launcher.source_script())]
        free: list[bool] = []

        def start(_directory: object, **_options: object) -> int:
            with store_lock.listener_lease(os.environ["VALKAMA_DB"], role="watch-runner") as held:
                free.append(held)
            return 1

        with (
            mock.patch.object(launcher, "pinned_source_reader", lambda: lambda: named[0]),
            mock.patch.object(launcher, "start_watch_runner", start),
        ):
            code = watch_runner.serve(
                pause=lambda _seconds: named.__setitem__(0, str(self.base / "valkama.py"))
            )
        self.assertEqual((0, [True]), (code, free))
        self.assertIsNone(watch_scripts.runner(self.conn).passed_at)

    def test_a_store_that_stays_closed_ends_it_in_time(self) -> None:
        self.waits(self.add())
        pauses: list[float] = []
        with (
            mock.patch.object(watch_runner, "one_pass", side_effect=OSError("no store")),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            self.assertEqual(1, watch_runner.serve(pause=pauses.append))
        self.assertEqual(watch_runner.MOST_FAILED - 1, len(pauses))
