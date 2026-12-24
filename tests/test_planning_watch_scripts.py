"""Scripts of watches: nothing runs but the exact text the owner approved.

The tree and the sessions are those of `test_planning_watches`: B holds `alpha` and sets
the watches. Two real folders stand for two registered projects: `alpha` changes `one`
alone. The scripts are harmless stubs run by the interpreter the tests' own was made from;
each leaves a line in a file when it runs, so a run that must not happen is seen to be
missing there and not only in what the store says.

The expectations come from the owner's decision of the plan of watches: each text is
approved by its hash, by the owner in the interface and nobody else; another text is a new
question; an exit of 0 is the condition, 1 is not yet, anything else an error, three of
which in a row end the watch; and with any doubt nothing runs.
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
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from server import cli, launcher, processes, store_lock, watch_runner
from server.ops import doctor
from server.planning import calls, leases, model, service, sweep, watch_scripts
from server.projects import project_registry
from tests.test_planning_closing import AS_A, AS_B, NOW
from tests.test_planning_watches import ANSWER, CANCEL, Watches

REVOKE = "/api/planning/work-item/watch/revoke-script"
CHANGE = "/api/planning/request/change"
DECLINE = "/api/planning/request/decline"
#: The interpreter itself: one of a virtual environment is refused as a script's program.
PYTHON = str(getattr(sys, "_base_executable", sys.executable))
STARTED = "2026-11-17T09:00:00Z"


class Scripts(Watches):
    def setUp(self) -> None:
        super().setUp()
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.base = Path(os.path.realpath(directory.name))
        self.one, self.two = self.base / "one", self.base / "two"
        self.folder = self.one / "checks"
        self.folder.mkdir(parents=True)
        self.two.mkdir()
        self.marks = self.base / "marks.txt"
        self.registered("one", "two")
        self.person("/api/planning/work-item/update", id=self.alpha, projects=["one"])
        self.now = NOW
        clock = mock.patch.object(leases, "utc_now", lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.script("0")

    def registered(self, *projects: str) -> None:
        document = {
            "schema_version": project_registry.SCHEMA_VERSION,
            "projects": [
                {
                    "project_id": name,
                    "display_name": name,
                    "canonical_root": str(self.base / name),
                    "planning_binding": None,
                }
                for name in projects
            ],
        }
        patch = mock.patch.object(
            project_registry, "_read_registry_bytes", lambda: json.dumps(document).encode()
        )
        patch.start()
        self.addCleanup(patch.stop)

    def script(self, exits: str, *, before: str = "", name: str = "check.py") -> None:
        """A stub that marks its run, then exits with the expression `exits`."""

        (self.folder / name).write_text(
            f"import os, sys\nopen({str(self.marks)!r}, 'a').write('ran\\n')\n{before}\n"
            f"sys.exit({exits})\n",
            encoding="utf-8",
        )

    def set(self, reference: str | None = None, **entry: object) -> dict:
        given = {"argv": [PYTHON, "checks/check.py"], "cwd": str(self.one), **entry}
        return self.put({"on": "script", **given}, AS_B, reference)

    def question(self, watch: dict | None = None) -> dict:
        """The pending question about a script: the newest, or the one a watch waits for."""

        if watch is not None:
            (request_id,) = self.conn.execute(
                "SELECT s.request_id FROM watch_scripts s JOIN work_item_watches w"
                " ON w.script_hash = s.script_hash WHERE w.watch_id = ?",
                (watch["watch_id"],),
            ).fetchone()
        else:
            (request_id,) = self.conn.execute(
                "SELECT request_id FROM work_item_requests WHERE prompt_key = 'script_asked'"
                " AND status = 'pending' ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
        row = self.conn.execute(
            "SELECT * FROM work_item_requests WHERE request_id = ?", (request_id,)
        ).fetchone()
        return dict(row)

    def answer(self, choice: str = "approve", question: dict | None = None) -> dict:
        asked = question or self.question()
        return self.person(
            ANSWER,
            id=asked["request_id"],
            expected_revision=asked["revision"],
            answers={"answer": choice},
        )

    def runs(self) -> int:
        """One pass of the runner; how many times a stub has run by now."""

        watch_runner.one_pass(self.conn, STARTED)
        return self.ran()

    def ran(self) -> int:
        return self.marks.read_text("utf-8").count("ran") if self.marks.exists() else 0

    def later(self, **delta: float) -> datetime:
        self.now += timedelta(**delta)
        return self.now

    def card(self, watch: dict) -> dict:
        found = service.get_work_item(self.conn, self.alpha)["watches"]
        return next(one for one in found if one["watch_id"] == watch["watch_id"])

    def asked(self) -> int:
        return int(
            self.conn.execute(
                "SELECT COUNT(*) FROM work_item_requests WHERE prompt_key = 'script_asked'"
            ).fetchone()[0]
        )


class ApprovalTests(Scripts):
    def test_a_script_runs_only_after_the_owner_approved_its_text(self) -> None:
        watch = self.set()
        self.assertEqual("asked", watch["run"]["state"])
        self.assertEqual(0, self.runs())
        self.answer()
        self.assertEqual("approved", self.card(watch)["run"]["state"])
        self.assertEqual(1, self.runs())
        self.assertEqual(
            [("watch_fired", f"{watch['watch_id']} the script exited 0")], self.ended()
        )
        self.later(minutes=30)
        self.assertEqual(1, self.runs(), "a watch fires once")

    def test_the_same_text_is_approved_for_any_watch_and_another_text_is_not(self) -> None:
        self.script("1")
        self.set()
        self.answer()
        self.set(every_minutes=30)
        self.assertEqual(1, self.asked())
        self.set(argv=[PYTHON, "checks/check.py", "--deep"])
        self.assertEqual(2, self.asked())
        self.assertEqual(2, self.runs(), "the two of the approved text")

    def test_no_agent_can_answer_withdraw_or_decline_the_question(self) -> None:
        self.set()
        asked = self.question()
        named = {"id": asked["request_id"], "expected_revision": asked["revision"]}
        for tool, extra in (
            ("answer_work_item_request", {"answers": {"answer": "approve"}}),
            ("expire_work_item_request", {}),
        ):
            for meta in (AS_B, AS_A, None):
                with self.subTest(tool=tool, meta=meta), self.assertRaises(model.PlanningError):
                    self.agent(tool, meta, **named, **extra)
        # The same writes through the interface's own path, by an agent's call.
        for bound in (calls.valkama(), cli.SIGNAL_IDENTITY):
            with (
                self.subTest(bound=bound.source),
                self.assertRaises(model.OwnerOnlyError),
                calls.bind(bound, ANSWER),
            ):
                service_answer(self.conn, asked)
            self.conn.rollback()
        with self.assertRaises(model.PlanningError):
            self.person(DECLINE, **named)
        self.conn.rollback()
        self.assertEqual("pending", self.question()["status"])
        self.assertEqual(0, self.runs())

    def test_only_the_option_itself_approves(self) -> None:
        self.set()
        asked = self.question()
        incomplete: tuple[dict[str, dict[str, str]], ...] = (
            {"answers": {}, "own": {"answer": "approve, but only once"}},
            {"answers": {}},
        )
        for given in incomplete:
            with self.subTest(given=given), self.assertRaises(ValueError):
                self.person(
                    ANSWER, id=asked["request_id"], expected_revision=asked["revision"], **given
                )
            self.conn.rollback()
        self.assertEqual(0, self.runs())

    def test_a_question_an_agent_words_as_this_one_approves_nothing(self) -> None:
        self.set()
        forged = self.agent(
            "create_work_item_request",
            AS_B,
            work_item_id=self.alpha,
            kind="question",
            prompt=self.question()["prompt"],
            fields=json.loads(self.question()["fields_json"]),
        )
        self.answer(question=forged)
        self.assertEqual(0, self.runs())

    def test_a_row_that_says_approved_runs_nothing_without_the_owners_call(self) -> None:
        self.set()
        by_agent = self.conn.execute(
            "SELECT id FROM execution_events WHERE identity_source = 'codex-meta' LIMIT 1"
        ).fetchone()[0]
        for call in (None, by_agent):
            self.conn.execute(
                "UPDATE watch_scripts SET state = 'approved', decided_call = ?", (call,)
            )
            self.conn.commit()
            with self.subTest(call=call):
                self.assertEqual(0, self.runs())

    def test_a_text_changed_under_its_approved_hash_does_not_run(self) -> None:
        self.set()
        self.answer()
        other = watch_scripts.Text((PYTHON, "-c", "print(1)"), str(self.one)).json()
        self.conn.execute("UPDATE watch_scripts SET text_json = ?", (other,))
        self.conn.commit()
        self.assertEqual(0, self.runs())

    def test_a_refusal_ends_every_watch_of_the_text_and_wakes_its_setter(self) -> None:
        first, second = self.set(), self.set()
        self.answer("refuse")
        self.assertEqual(
            [
                ("watch_expired", f"{one['watch_id']} the owner refused the script")
                for one in (first, second)
            ],
            self.ended(),
        )
        self.set()
        self.assertIn("You refused this same text before", self.question()["prompt"])
        self.assertEqual(0, self.runs())

    def test_taking_the_approval_back_stops_every_watch_of_the_text(self) -> None:
        self.script("1")
        first, second = self.set(), self.set()
        other = self.set(argv=[PYTHON, "checks/check.py", "other"])
        self.answer(question=self.question(first))
        self.person(REVOKE, id=self.alpha, watch_id=first["watch_id"])
        self.assertEqual({first["watch_id"], second["watch_id"]}, self.ended_ids())
        self.assertEqual("asked", self.card(other)["run"]["state"])
        self.assertEqual(0, self.runs())

    def ended_ids(self) -> set[str]:
        return {detail.split(" ", 1)[0] for _action, detail in self.ended()}

    def test_the_command_line_lists_the_approvals_and_takes_one_back(self) -> None:
        self.set()
        self.answer()
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            cli.main(["watch-runner", "scripts"])
        (listed,) = json.loads(output.getvalue())
        self.assertEqual(1, listed["watches"])
        with contextlib.redirect_stdout(output):
            cli.main(["watch-runner", "revoke", listed["hash"]])
        self.assertEqual(0, self.runs())
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(output):
            cli.main(["watch-runner", "revoke", listed["hash"]])

    def test_an_answer_about_a_script_is_never_changed(self) -> None:
        self.set()
        asked = self.question()
        self.answer("refuse", asked)
        row = self.conn.execute(
            "SELECT revision FROM work_item_requests WHERE request_id = ?", (asked["request_id"],)
        ).fetchone()
        with self.assertRaises(model.PlanningError):
            self.person(
                CHANGE,
                id=asked["request_id"],
                expected_revision=row[0],
                answers={"answer": "approve"},
            )


def linked(target: Path, link: Path) -> None:
    """A link to a folder that any user may make: a junction on Windows."""

    if sys.platform == "win32":
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link)


def service_answer(conn, asked: dict) -> object:
    from server.planning import requests

    return requests.resolve(
        conn,
        asked["request_id"],
        status="answered",
        expected_revision=asked["revision"],
        answers={"answer": "approve"},
    )


class ChangedAfterApprovalTests(Scripts):
    def setUp(self) -> None:
        super().setUp()
        self.script("1")
        self.watched = self.set()
        self.answer()

    def test_a_changed_file_does_not_run_and_is_asked_about_anew(self) -> None:
        self.script("0")
        self.assertEqual(0, self.runs())
        self.assertEqual("asked", self.card(self.watched)["run"]["state"])
        self.assertEqual(2, self.asked())
        self.later(minutes=30)
        self.assertEqual(0, self.runs())
        self.answer()
        self.assertEqual(1, self.runs())

    def test_a_module_put_beside_the_script_does_not_run(self) -> None:
        # Python takes `import sys`'s neighbours from the script's own folder first.
        (self.folder / "json.py").write_text("", encoding="utf-8")
        self.assertEqual(0, self.runs())
        self.assertEqual(2, self.asked())

    def test_a_folder_replaced_by_a_link_does_not_run(self) -> None:
        evil = self.two / "one"
        (evil / "checks").mkdir(parents=True)
        (evil / "checks" / "check.py").write_bytes((self.folder / "check.py").read_bytes())
        os.rename(self.one, self.base / "moved")
        linked(evil, self.one)
        self.assertEqual(0, self.runs())
        self.assertEqual("start", self.card(self.watched)["run"]["result"]["failure"])

    def test_a_project_taken_out_of_the_registry_does_not_run(self) -> None:
        self.registered("two")
        self.assertEqual(0, self.runs())

    def test_a_file_changed_while_the_owner_read_is_not_approved(self) -> None:
        self.set(argv=[PYTHON, "checks/check.py", "again"])
        asked = self.question()
        self.script("0")
        answered = self.answer(question=asked)
        self.assertEqual("dropped", answered["carried_out"])
        self.assertIn("changed after the question was asked", answered["warnings"][0])
        self.assertEqual(0, self.runs())
        self.assertNotEqual(asked["request_id"], self.question()["request_id"])


class RefusedWhenSetTests(Scripts):
    def refusal(self, **entry: object) -> str:
        before = self.asked()
        _status, code, message = self.refused(lambda: self.set(None, **entry))
        self.assertEqual("invalid_request", code)
        self.assertEqual(before, self.asked())
        return message

    def test_a_folder_outside_the_items_projects(self) -> None:
        for cwd in (self.two, self.base):
            with self.subTest(cwd=cwd.name):
                self.assertIn("no registered project", self.refusal(cwd=str(cwd)))
        self.assertIn("absolute path", self.refusal(cwd="checks"))
        self.assertIn("network", self.refusal(cwd="//host/share"))

    def test_a_folder_reached_through_a_link(self) -> None:
        linked(self.two, self.one / "away")
        self.assertIn("goes through a link", self.refusal(cwd=str(self.one / "away")))
        self.assertIn("goes through a link", self.refusal(argv=[PYTHON, "away"]))
        linked(self.two, self.folder / "away")
        self.assertIn("is a link", self.refusal())

    def test_a_file_no_approval_can_fix(self) -> None:
        (self.two / "evil.py").write_text("", encoding="utf-8")
        for argument in ("../two/evil.py", str(self.two / "evil.py"), "--config=../two/evil.py"):
            with self.subTest(argument=argument):
                self.assertIn("outside the project", self.refusal(argv=[PYTHON, argument]))
        for at in range(watch_scripts.MOST_FILES):
            (self.folder / f"more-{at}.py").write_text("", encoding="utf-8")
        self.assertIn("a folder of their own", self.refusal())

    def test_a_program_that_is_a_shell_a_batch_file_or_an_environments(self) -> None:
        (self.folder / "run.cmd").write_text("", encoding="utf-8")
        (self.folder / "tool.exe").write_bytes(b"")
        os.chmod(self.folder / "tool.exe", 0o700)
        os.chmod(self.folder / "run.cmd", 0o700)
        self.assertIn("Windows shell", self.refusal(argv=["checks/run.cmd"]))
        (self.one / "pyvenv.cfg").write_text("", encoding="utf-8")
        self.assertIn("virtual environment", self.refusal(argv=["checks/tool.exe"]))
        self.assertIn("no program", self.refusal(argv=["no-such-program"]))

    def test_limits(self) -> None:
        for name, value in (("every_minutes", 4), ("timeout_seconds", 121)):
            with self.subTest(name=name):
                self.assertIn(name, self.refusal(**{name: value}))
        self.assertIn("argv", self.refusal(argv=[]))
        self.assertIn("argv", self.refusal(argv="python check.py"))

    def test_a_bare_name_is_never_taken_from_the_folder(self) -> None:
        name = "planted.exe" if sys.platform == "win32" else "planted"
        (self.one / name).write_bytes(b"")
        os.chmod(self.one / name, 0o700)
        with contextlib.chdir(self.one):
            self.assertIn("no program", self.refusal(argv=["planted"]))


class QuestionTests(Scripts):
    def test_the_question_shows_every_argument_the_folder_and_the_limits(self) -> None:
        self.set(
            argv=[PYTHON, "checks/check.py", "--name", "two words"],
            every_minutes=15,
            timeout_seconds=90,
        )
        prompt = self.question()["prompt"]
        lines = prompt.splitlines()
        program = watch_scripts.visible(PYTHON)
        for line in (
            f"argv[0]  {program}",
            "argv[1]  checks/check.py",
            "argv[2]  --name",
            "argv[3]  two words",
        ):
            self.assertIn(line, lines)
        self.assertIn("every 15 min, for up to 90 s", prompt)
        self.assertIn("until 2026-11-24T09:30:00Z", prompt)
        self.assertIn("sys.exit(0)", prompt, "the file's own text")

    def test_hidden_and_reordering_characters_are_shown_by_their_codes(self) -> None:
        for given, shown in (
            ("a\u202eb", "a⟨U+202E⟩b"),
            ("a\u200bb", "a⟨U+200B⟩b"),
            ("a\nargv[9]  x", "a⟨U+000A⟩argv[9] ⟨U+0020⟩x"),
            ("e\u0301", "e⟨U+0301⟩"),
            ("a\u3164", "a⟨U+3164⟩"),
            ("end ", "end⟨U+0020⟩"),
            ("⟨U+202E⟩", "⟨U+27E8⟩U+202E⟩"),
            ("путь", "путь"),
        ):
            with self.subTest(given=given):
                self.assertEqual(shown, watch_scripts.visible(given))

    def test_no_argument_closes_the_block_or_leaves_the_window(self) -> None:
        self.set(argv=[PYTHON, "```", "x" * 300])
        prompt = self.question()["prompt"]
        block = prompt[prompt.index("````text") :]
        self.assertIn("\n````\n", block)
        self.assertLessEqual(max(map(len, block.split("\n````\n")[0].splitlines())), 100)
        self.assertEqual(300, block.split("argv[2]")[1].split("cwd")[0].count("x"))

    def test_an_open_question_goes_with_the_last_watch_that_waits_on_it(self) -> None:
        first, second = self.set(), self.set()
        asked = self.question()
        self.person(CANCEL, id=self.alpha, watch_id=first["watch_id"])
        self.assertEqual("pending", self.question(second)["status"])
        self.person(CANCEL, id=self.alpha, watch_id=second["watch_id"])
        (status,) = self.conn.execute(
            "SELECT status FROM work_item_requests WHERE request_id = ?", (asked["request_id"],)
        ).fetchone()
        self.assertEqual("expired", status)

    def test_a_question_that_went_with_its_item_is_asked_again_for_another_watch(self) -> None:
        self.person("/api/planning/work-item/update", id=self.beta, projects=["one"])
        self.set(self.beta)
        waiting = self.set()
        self.cancel(self.beta)
        self.assertEqual(1, self.sweep(self.now)[sweep.SCRIPTS])
        self.assertEqual("pending", self.question(waiting)["status"])
        self.answer()
        self.assertEqual(1, self.runs())


class RunTests(Scripts):
    def approved(self, exits: str, *, before: str = "", **entry: object) -> dict:
        self.script(exits, before=before)
        watch = self.set(None, **entry)
        self.answer()
        return watch

    def test_an_exit_of_1_waits_for_the_next_turn(self) -> None:
        watch = self.approved("1", every_minutes=10)
        self.assertEqual(1, self.runs())
        self.assertEqual({"code": 1, "failure": None}, self.card(watch)["run"]["result"])
        self.later(minutes=9)
        self.assertEqual(1, self.runs())
        self.later(minutes=1)
        self.assertEqual(2, self.runs())
        self.assertEqual([], self.ended())

    def test_three_errors_in_a_row_break_the_watch_and_wake_its_setter(self) -> None:
        state = self.base / "state"
        watch = self.approved(f"int(open({str(state)!r}).read())")
        for code in ("2", "2", "1", "3", "3"):
            state.write_text(code, encoding="utf-8")
            self.runs()
            self.later(minutes=10)
        self.assertEqual([], self.ended(), "an exit of 1 begins the count again")
        self.runs()
        self.assertEqual(
            [
                (
                    "watch_expired",
                    f"{watch['watch_id']} the script broke 3 times in a row: it exited 3",
                )
            ],
            self.ended(),
        )
        card = self.card(watch)
        self.assertEqual(
            {"key": "script_broken", "values": {"failure": "exit", "code": 3, "errors": 3}},
            card["outcome_message"],
        )
        setter = self.conn.execute(
            "SELECT session_id FROM work_item_watches WHERE watch_id = ?", (watch["watch_id"],)
        ).fetchone()
        self.assertEqual(AS_B["sessionId"], setter[0])
        self.later(minutes=30)
        self.assertEqual(6, self.runs())

    def test_the_time_limit_ends_the_whole_tree(self) -> None:
        pid = self.base / "child.pid"
        child = "import time; time.sleep(60)"
        watch = self.approved(
            "1",
            before="import subprocess, time\n"
            f"child = subprocess.Popen([sys.executable, '-c', {child!r}])\n"
            f"open({str(pid)!r}, 'w').write(str(child.pid))\n"
            "time.sleep(60)",
            timeout_seconds=3,
        )
        started = time.monotonic()
        self.runs()
        self.assertLess(time.monotonic() - started, 30)
        self.assertEqual("timeout", self.card(watch)["run"]["result"]["failure"])
        self.assertTrue(ended(int(pid.read_text("utf-8"))), "the script's own child lives on")

    def test_a_script_leaves_nothing_running_behind_it(self) -> None:
        pid = self.base / "child.pid"
        self.approved(
            "0",
            before="import subprocess\nchild = subprocess.Popen([sys.executable, '-c',"
            " 'import time; time.sleep(60)'], stdout=subprocess.DEVNULL)\n"
            f"open({str(pid)!r}, 'w').write(str(child.pid))",
        )
        self.runs()
        self.assertTrue(ended(int(pid.read_text("utf-8"))))

    def test_taking_the_approval_back_stops_a_run_in_progress(self) -> None:
        allowed = iter([True, False])
        started = time.monotonic()
        run = watch_runner.execute(
            [PYTHON, "-c", "import time; time.sleep(60)"],
            str(self.one),
            watch_runner.environment("MAIN-1", fixed=True),
            60,
            lambda: next(allowed),
        )
        self.assertIsNone(run)
        self.assertLess(time.monotonic() - started, 30)

    def test_a_script_learns_the_item_and_no_secret(self) -> None:
        given = {
            "PATH": "p",
            "Path": "q",
            "VALKAMA_DB": "s",
            "ANTHROPIC_API_KEY": "s",
            "CLAUDE_CODE_SESSION_ID": "s",
            "GITHUB_TOKEN": "s",
            "PYTHONPATH": "s",
        }
        self.assertEqual(
            {"PATH": "p", "Path": "q", "WATCH_ITEM": "MAIN-7", "PYTHONDONTWRITEBYTECODE": "1"},
            watch_runner.environment("MAIN-7", fixed=True, given=given),
        )
        with mock.patch.dict(os.environ, {"SOME_TOKEN": "hidden", "VALKAMA_X": "hidden"}):
            watch = self.approved("1", before="print(sorted(os.environ), os.environ['WATCH_ITEM'])")
            self.runs()
        said = self.card(watch)["run"]["untrusted_output"]
        self.assertIn(self.alpha, said)
        self.assertNotIn("TOKEN", said)
        self.assertNotIn("VALKAMA", said)

    def test_the_end_of_the_output_is_kept_and_reaches_the_setter_as_untrusted(self) -> None:
        watch = self.approved("0", before="print('x' * 9000 + 'last \\x1b[31mword')")
        self.runs()
        (output,) = self.conn.execute(
            "SELECT output FROM watch_script_runs WHERE watch_id = ?", (watch["watch_id"],)
        ).fetchone()
        self.assertEqual(watch_scripts.OUTPUT_LIMIT, len(output))
        self.assertTrue(output.endswith("last ⟨U+001B⟩[31mword"))
        self.assertIn(
            "note (untrusted text)",
            self.conn.execute(
                "SELECT detail || (SELECT ' note (untrusted text)' WHERE note IS NOT NULL)"
                " FROM work_item_events e JOIN work_item_watches w ON w.ended_event = e.id"
            ).fetchone()[0],
        )

    def test_an_expired_watch_runs_no_script(self) -> None:
        self.approved("1", expires_days=1)
        self.later(days=1)
        self.assertEqual(0, self.runs())


def ended(pid: int) -> bool:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        running = (
            pid in processes.process_table()
            if sys.platform == "win32"
            else processes.posix_running(pid)
        )
        if not running:
            return True
        time.sleep(0.1)
    return False


class RunnerTests(Scripts):
    def test_a_stopped_runner_is_told_only_while_an_approved_script_waits(self) -> None:
        self.script("1")
        watch = self.set()
        self.later(hours=1)
        self.assertEqual([], doctor._watch_runner_check())
        self.answer()
        self.assertEqual("ok", doctor._watch_runner_check()[0]["status"], "just approved")
        self.assertFalse(self.card(watch)["run"]["runner_stopped"])
        self.runs()
        passed = self.now.strftime("%Y-%m-%dT%H:%M:%SZ")
        self.later(minutes=6)
        (check,) = doctor._watch_runner_check()
        self.assertEqual(
            ("warn", "watch-runner-stopped"), (check["status"], check["presentation"]["code"])
        )
        self.assertIn(passed, check["detail"])
        script = self.card(watch)["run"]
        self.assertEqual((passed, True), (script["runner_passed_at"], script["runner_stopped"]))
        self.person(CANCEL, id=self.alpha, watch_id=watch["watch_id"])
        self.assertEqual([], doctor._watch_runner_check())

    def test_one_runner_holds_a_store(self) -> None:
        with (
            store_lock.listener_lease(os.environ["VALKAMA_DB"], role="watch-runner") as held,
            contextlib.redirect_stderr(io.StringIO()) as said,
        ):
            self.assertTrue(held)
            self.assertEqual(0, watch_runner.serve(pause=self.fail))
        self.assertIn("already", said.getvalue())

    def test_a_runner_started_at_login_ends_when_its_entry_goes(self) -> None:
        launcher.WATCH_RUNNER_STORE.write("a command")
        self.addCleanup(launcher.WATCH_RUNNER_STORE.delete)
        passes = []

        def pause(_seconds: float) -> None:
            passes.append(1)
            launcher.WATCH_RUNNER_STORE.delete()

        self.assertEqual(0, watch_runner.serve(at_login=True, pause=pause))
        self.assertEqual([1], passes)

    def test_no_process_that_serves_can_run_a_script(self) -> None:
        # The modules a server loads, in a process of their own: this one has the runner.
        found = subprocess.run(
            [
                sys.executable,
                "-c",
                "import sys\n"
                "from server import cli, http_surface, mcp_front, mcp_surface, on_demand\n"
                "print('server.watch_runner' in sys.modules, 'server.mcp_surface' in sys.modules)",
            ],
            cwd=Path(__file__).parents[1],
            capture_output=True,
            check=True,
        )
        self.assertEqual(b"False True", found.stdout.strip())
