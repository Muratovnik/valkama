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
import unittest
from concurrent.futures import ThreadPoolExecutor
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
        given = {"argv": [PYTHON, "check.py"], "cwd": str(self.folder), **entry}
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

    def refusal(self, **entry: object) -> str:
        before = self.asked()
        _status, code, message = self.refused(lambda: self.set(None, **entry))
        self.assertEqual("invalid_request", code)
        self.assertEqual(before, self.asked())
        return message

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
        self.set(argv=[PYTHON, "check.py", "--deep"])
        self.assertEqual(2, self.asked())
        self.assertEqual(1, self.runs(), "one start for the two of the approved text")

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
        other = watch_scripts.Text((PYTHON, "-c", "print(1)"), str(self.folder)).json()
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
        other = self.set(argv=[PYTHON, "check.py", "other"])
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
        self.set(argv=[PYTHON, "check.py", "again"])
        asked = self.question()
        self.script("0")
        answered = self.answer(question=asked)
        self.assertEqual("dropped", answered["carried_out"])
        self.assertIn("changed after the question was asked", answered["warnings"][0])
        self.assertEqual(0, self.runs())
        self.assertNotEqual(asked["request_id"], self.question()["request_id"])


class RefusedWhenSetTests(Scripts):
    def test_a_folder_outside_the_items_projects(self) -> None:
        for cwd in (self.two, self.base):
            with self.subTest(cwd=cwd.name):
                self.assertIn("no registered project", self.refusal(cwd=str(cwd)))
        self.assertIn("absolute path", self.refusal(cwd="checks"))
        self.assertIn("network", self.refusal(cwd="//host/share"))

    def test_a_folder_reached_through_a_link(self) -> None:
        linked(self.two, self.one / "away")
        self.assertIn("goes through a link", self.refusal(cwd=str(self.one / "away")))
        self.assertIn("goes through a link", self.refusal(argv=[PYTHON, "check.py", "../away"]))
        linked(self.two, self.folder / "away")
        self.assertIn("is a link", self.refusal())

    def test_a_file_no_approval_can_fix(self) -> None:
        (self.two / "evil.py").write_text("", encoding="utf-8")
        away = os.path.relpath(self.two / "evil.py", self.folder)
        for argument in (away, str(self.two / "evil.py"), f"--config={away}"):
            with self.subTest(argument=argument):
                self.assertIn(
                    "outside the project", self.refusal(argv=[PYTHON, "check.py", argument])
                )
        for at in range(watch_scripts.MOST_FILES):
            (self.folder / f"more-{at}.py").write_text("", encoding="utf-8")
        self.assertIn("a folder of their own", self.refusal())

    def test_a_program_that_is_a_shell_a_batch_file_or_an_environments(self) -> None:
        (self.folder / "run.cmd").write_text("", encoding="utf-8")
        (self.folder / "tool.exe").write_bytes(b"")
        os.chmod(self.folder / "tool.exe", 0o700)
        os.chmod(self.folder / "run.cmd", 0o700)
        self.assertIn("Windows shell", self.refusal(argv=["../checks/run.cmd"]))
        (self.one / "pyvenv.cfg").write_text("", encoding="utf-8")
        self.assertIn("virtual environment", self.refusal(argv=["../checks/tool.exe"]))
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

    def test_a_bare_name_is_the_program_on_path_unless_it_lies_in_the_project(self) -> None:
        with mock.patch.dict(os.environ, {"PATH": os.path.dirname(PYTHON)}):
            bare = os.path.basename(PYTHON).removesuffix(".exe")
            text = watch_scripts.fix([bare, "check.py"], str(self.folder), [str(self.one)])
        self.assertEqual(os.path.realpath(PYTHON), text.argv[0])
        name = "planted.exe" if sys.platform == "win32" else "planted"
        (self.two / name).write_bytes(b"")
        os.chmod(self.two / name, 0o700)
        with mock.patch.dict(os.environ, {"PATH": str(self.two)}):
            found = watch_scripts.fix(["planted"], str(self.folder), [str(self.one)])
            self.assertEqual(str(self.two / name), found.argv[0])
            with self.assertRaisesRegex(model.PlanningError, "lies in the project"):
                watch_scripts.fix(["planted"], str(self.folder), [str(self.one), str(self.two)])


class BypassTests(Scripts):
    """Ways round the approval: code the owner never saw, run under a hash they approved."""

    def program(self, name: str = "tool", where: Path | None = None) -> Path:
        """A file that passes for a program and is never run."""

        found = (where or self.two) / (f"{name}.exe" if sys.platform == "win32" else name)
        found.write_bytes(b"MZ one")
        found.chmod(0o700)
        return found

    def test_a_program_replaced_after_the_approval_does_not_run(self) -> None:
        program = self.program()
        self.set(argv=[str(program)])
        self.answer()
        program.write_bytes(b"MZ two")
        with mock.patch.object(watch_runner, "execute", return_value=None) as execute:
            self.runs()
        execute.assert_not_called()
        self.assertEqual(2, self.asked())

    def test_a_program_reached_through_a_link_is_fixed_where_it_stands(self) -> None:
        inside = self.folder / "bin"
        inside.mkdir()
        self.program(where=inside)
        linked(inside, self.two / "bin")
        reached = self.program_name(self.two / "bin")
        self.assertIn("in the project", self.refusal(argv=[str(reached)]))
        linked(self.base, self.two / "all")
        program = self.program()
        found = watch_scripts.fix(
            [str(self.two / "all" / "two" / program.name)], str(self.empty()), [str(self.one)]
        )
        self.assertEqual(str(program), found.argv[0])

    @staticmethod
    def program_name(folder: Path) -> Path:
        return folder / ("tool.exe" if sys.platform == "win32" else "tool")

    def empty(self) -> Path:
        folder = self.one / "empty"
        folder.mkdir(exist_ok=True)
        return folder

    def test_an_interpreter_runs_a_file_of_the_project_and_nothing_before_it(self) -> None:
        (self.folder / "data.txt").write_text("", encoding="utf-8")
        (self.folder / "-c").write_text("", encoding="utf-8")
        for argument in (
            ["-m", "check"],
            ["-m", "check", "data.txt"],
            ["-c", "exec(open('check.py').read())"],
            ["-c", "check.py"],
            ["-X", "utf8", "check.py"],
            ["-"],
            ["check"],
            ["."],
            [],
        ):
            with self.subTest(argument=argument):
                self.assertIn("a file of the project first", self.refusal(argv=[PYTHON, *argument]))

    def test_what_each_known_interpreter_may_be_given(self) -> None:
        for name in ("a.js", "a.sh", "a.ps1"):
            (self.folder / name).write_text("", encoding="utf-8")
        for name, given in (
            ("node", ["a"]),
            ("node18", ["-r./a.js", "a.js"]),
            ("bash", ["-c", "./a.sh"]),
            ("python3.15", ["-m", "a"]),
            ("pwsh", ["a.ps1"]),
            ("powershell", ["-File", "a.ps1"]),
            ("pwsh", ["-NoProfile", "-Command", "a.ps1"]),
        ):
            with self.subTest(name=name, given=given):
                program = self.program(name)
                self.assertIn(
                    "a file of the project first", self.refusal(argv=[str(program), *given])
                )
        for name, given, at in (
            ("node", ["a.js", "--flag"], 1),
            ("bash", ["a.sh"], 1),
            ("pwsh", ["-NoProfile", "-File", "a.ps1"], 3),
        ):
            with self.subTest(name=name, given=given):
                text = watch_scripts.fix(
                    [str(self.program(name)), *given], str(self.folder), [str(self.one)]
                )
                self.assertEqual(str(self.folder / given[at - 1]), text.argv[at])
                self.assertTrue(text.known)

    def test_a_program_that_starts_others_or_reads_a_projects_settings(self) -> None:
        for name in ("npm", "npx", "uv", "make", "cargo", "dotnet", "bun", "deno", "py", "env"):
            with self.subTest(name=name):
                program = self.program(name)
                self.assertIn(
                    "starts other programs", self.refusal(argv=[str(program), "check.py"])
                )

    def test_a_program_valkama_does_not_know_is_told_to_the_owner(self) -> None:
        self.set(argv=[str(self.program())])
        self.assertIn("cannot tell which files it runs", self.question()["prompt"])
        self.assertNotIn("by the name of its file", self.question()["prompt"])
        # One of a foreign folder passes for the interpreter it is named after.
        for argv in ([PYTHON, "check.py"], [str(self.program("node")), "check.py"]):
            self.set(argv=argv)
            self.assertNotIn("cannot tell", self.question()["prompt"])
            self.assertIn("by the name of its file alone", self.question()["prompt"])

    def test_a_path_is_found_however_an_argument_carries_it(self) -> None:
        (self.two / "x.js").write_text("", encoding="utf-8")
        away, near = str(self.two / "x.js"), self.one / "lib"
        near.mkdir()
        (near / "x.js").write_text("near", encoding="utf-8")
        program = str(self.program())
        for before in ("", "-r", "@", "--a=", "--a=b=", "/p:", "-I@", "a,", "file:"):
            with self.subTest(before=before):
                self.assertIn(
                    "outside the project", self.refusal(argv=[program, f"{before}{away}"])
                )
                text = watch_scripts.fix(
                    [program, f"{before}../lib/x.js"], str(self.folder), [str(self.one)]
                )
                self.assertIn(("../lib/x.js", "near"), text.files)
        for sign in ("--sep=/", "/", "-d\\", "a//"):
            with self.subTest(sign=sign):
                watch_scripts.fix([program, sign], str(self.folder), [str(self.one)])
        root = os.path.splitdrive(self.base)[0] + os.sep
        if root != os.sep:
            self.assertIn("outside the project", self.refusal(argv=[program, f"--at={root}"]))
        text = watch_scripts.fix(
            [program, "https://example.org/x.js"], str(self.folder), [str(self.one)]
        )
        self.assertEqual(["check.py"], [path for path, _content in text.files])

    def test_the_folder_it_runs_in_is_fixed_whatever_the_arguments_name(self) -> None:
        other = self.empty()
        self.script("1")
        self.set(argv=[PYTHON, "../checks/check.py"], cwd=str(other))
        self.answer()
        self.assertEqual(1, self.runs())
        (other / "json.py").write_text("planted = 1", encoding="utf-8")
        self.later(minutes=30)
        self.assertEqual(1, self.runs())
        self.assertIn("planted = 1", self.question()["prompt"])

    def test_the_owner_reads_every_file_or_is_not_asked(self) -> None:
        helper = self.folder / "helper.py"
        helper.write_text("x = 1\n" * 3000, encoding="utf-8")
        self.assertIn("must read the whole script", self.refusal())
        helper.write_bytes("# \u043f\u0440\u0438\u0432\u0435\u0442".encode("cp1251"))
        self.assertIn("helper.py is no UTF-8 text", self.refusal())
        helper.write_bytes(b"x\x00y")
        self.assertIn("helper.py is no UTF-8 text", self.refusal())
        os.replace(helper, self.folder / "helper.pyc")
        (self.folder / "helper.pyc").write_text("", encoding="utf-8")
        self.assertIn("helper.pyc is compiled", self.refusal())

    def test_a_file_the_program_reads_in_another_encoding_is_refused(self) -> None:
        # Each hides code in a comment or a string: in UTF-7 `+AAo-` ends a line, and the
        # second byte of the Cyrillic letter is a quote to Windows PowerShell.
        hidden = "print('hidden')\nprint('shown')\n"
        curly = "$a = \"\u0413 ; Write-Output 'hidden' ; \u0413\"\nWrite-Output 'shown'\n"
        shell = ["-NoProfile", "-File", "a.ps1"]
        file = self.folder / "a.py"

        def refused(program: str, given: list[str], text: str, name: str) -> bool:
            (self.folder / name).write_bytes(text.encode())
            found = [str(self.program(program)), *given], str(self.folder), [str(self.one)]
            try:
                watch_scripts.fix(*found)
            except model.PlanningError as error:
                self.assertIn("another text than the owner reads", str(error))
                return True
            finally:
                (self.folder / name).unlink()
            return False

        for text in (
            f"# coding: utf-7\n# a note +AAo-{hidden}",
            f"#!x\n# vim: set fileencoding=UTF-7 :\n# a note +AAo-{hidden}",
            f"\r# coding: utf-7\n# a note +AAo-{hidden}",
            f"# -*- coding: raw_unicode_escape -*-\n# a note \\u000a{hidden}",
        ):
            with self.subTest(text=text):
                file.write_bytes(text.encode())
                ran = subprocess.run([PYTHON, str(file)], capture_output=True, check=True)
                self.assertEqual([b"hidden", b"shown"], ran.stdout.split())
                self.assertTrue(refused("python", ["a.py"], text, "a.py"))
        for program, given, text, expected in (
            ("ruby", ["a.rb"], "# Encoding : Shift_JIS\n", True),
            ("ruby", ["a.rb"], "# -*- coding: utf-8 -*-\n# \u0413\n", False),
            ("python", ["a.py"], "# coding: utf8\n# \u0413\n", False),
            ("python", ["a.py"], "import a\nb = 1\n# coding: utf-7\n", False),
            ("tclsh", ["a.tcl"], "# \u0413\n", True),
            ("rscript", ["a.r"], "# \u0413\n", True),
            ("node", ["a.js"], "// \u0413\n", False),
            ("powershell", shell, curly, True),
            ("powershell", shell, f"\ufeff{curly}", False),
            ("powershell", shell, "Write-Output 'shown'\n", False),
            # Another program may hand the file to Windows PowerShell, tclsh, Rscript or cmd.
            ("pwsh", shell, curly, True),
            ("python", ["b.ps1"], curly, True),
            ("python", ["b.PS1"], curly, True),
            ("python", ["b.psm1"], curly, True),
            ("python", ["b.psd1"], curly, True),
            ("python", ["b.ps1"], f"\ufeff{curly}", False),
            ("python", ["b.ps1"], "Write-Output 'shown'\n", False),
            ("python", ["b.tcl"], "# \u0413\n", True),
            ("python", ["b.R"], "# \u0413\n", True),
            ("python", ["b.cmd"], "rem \u0413\n", True),
            ("python", ["b.txt"], "\u0413\n", False),
        ):
            with self.subTest(program=program, text=text):
                self.assertIs(expected, refused(program, given, text, given[-1]))

    def test_a_ruby_file_declares_no_encoding_below_a_line_that_names_ruby(self) -> None:
        # `load_file_internal` of Ruby 3.4's ruby.c: a first line `#!` without the word ruby
        # sends it to the next `#!` with it, and the line after that one declares the encoding.
        above = "#!/bin/sh\nexit\nexit\n"
        file = self.folder / "a.rb"
        for text, expected in (
            (f"{above}#!ruby\n# coding: utf-7\n", True),
            (f"{above}#!/usr/bin/env ruby -w\n \v# coding: utf-7\n", True),
            ("#!ruby\ra\rb\n# coding: utf-7\n", True),
            ("#!ruby -wKs\n", True),
            ("#!ruby -wKs ruby\n", True),
            ("#!ruby -Ku\n# coding: utf-8\n", False),
            (f"{above}#!ruby\n# coding: utf-8\n", False),
            (f"{above}#!ruby\nputs 1\n# coding: utf-7\n", False),
            (f"{above}#!perl\n# coding: utf-7\n", False),
        ):
            file.write_bytes(text.encode())
            for program, name in (("ruby", "a.rb"), ("python", "check.py")):
                with self.subTest(text=text, program=program):
                    given = [str(self.program(program)), name], str(self.folder), [str(self.one)]
                    if expected:
                        with self.assertRaisesRegex(model.PlanningError, "another text than"):
                            watch_scripts.fix(*given)
                    else:
                        watch_scripts.fix(*given)

    @unittest.skipUnless(sys.platform == "win32", "only NTFS keeps streams in a file")
    def test_a_name_of_a_stream_in_a_file_is_refused(self) -> None:
        (self.folder / "data").mkdir()
        # A folder keeps streams too; one is refused once it is there.
        Path(f"{self.folder / 'data'}:kept").write_text("x", encoding="utf-8")
        for argument in ("check.py:5", "--at=check.py:x", "check.py::$DATA", "data:kept"):
            with self.subTest(argument=argument):
                said = self.refusal(argv=[PYTHON, "check.py", argument])
                self.assertIn("names a stream inside a file", said)
        self.assertIn("names a stream", self.refusal(argv=[PYTHON, "check.py:x"]))
        program = str(self.program())
        Path(f"{program}:x.exe").write_bytes(b"MZ")
        with mock.patch.dict(os.environ, {"PATH": str(self.two)}):
            for name in (f"{program}:x.exe", f"{os.path.basename(program)}:x.exe"):
                self.assertIn("names a stream", self.refusal(argv=[name]))
        drive = str(self.folder / "check.py")
        for argument in (
            drive,
            f"--at={drive}",
            "https://example.org/x",
            "new:x",
            "--bind=::1",
            "std::string",
        ):
            with self.subTest(argument=argument):
                watch_scripts.fix([program, argument], str(self.folder), [str(self.one)])

    def test_the_question_is_written_from_what_was_read_when_the_watch_was_set(self) -> None:
        text = watch_scripts.fix([PYTHON, "check.py"], str(self.folder), [str(self.one)])
        self.script("7")
        self.assertIn("sys.exit(0)", watch_scripts.contents(text))
        self.assertNotIn("sys.exit(7)", watch_scripts.contents(text))

    def test_python_s_folder_of_compiled_files_is_read_as_any_other(self) -> None:
        cache = self.folder / "__pycache__"
        cache.mkdir()
        # Python imports a source from there as from any folder without an `__init__.py`.
        hidden = cache / "helper.py"
        hidden.write_text("CODE = 0\n", encoding="utf-8")
        self.script("helper.CODE", before="from __pycache__ import helper")
        self.set()
        self.assertIn("CODE = 0", self.question()["prompt"])
        self.answer()
        hidden.write_text("CODE = 7\n", encoding="utf-8")
        self.assertEqual(0, self.runs(), "a text the owner has not read")
        compiled = cache / "helper.cpython-315.pyc"
        compiled.write_bytes(b"\x00")
        self.assertIn("helper.cpython-315.pyc is compiled code", self.refusal())

    def test_a_run_leaves_no_compiled_files_beside_the_script(self) -> None:
        (self.folder / "helper.py").write_text("CODE = 0\n", encoding="utf-8")
        self.script("helper.CODE", before="import helper")
        self.set()
        self.answer()
        self.assertEqual(1, self.runs())
        self.assertEqual(
            ["check.py", "helper.py"], sorted(one.name for one in self.folder.iterdir())
        )

    def test_an_interpreter_that_expands_arguments_gets_none_to_expand(self) -> None:
        shell = str(self.program("bash"))
        for name in ("[a].sh", "a.sh"):
            (self.folder / name).write_text("", encoding="utf-8")
        for given in (["[a].sh"], ["a.sh", "*.txt"], ["a.sh", "~/list"], ["a.sh", "it's"]):
            with self.subTest(given=given):
                self.assertIn("may expand", self.refusal(argv=[shell, *given]))
        watch_scripts.fix([shell, "a.sh", "-n", "5"], str(self.folder), [str(self.one)])
        watch_scripts.fix([PYTHON, "check.py", "[a-z]*"], str(self.folder), [str(self.one)])

    def test_a_script_runs_once_in_five_minutes_however_many_watches_wait(self) -> None:
        self.script("1")
        first = self.set()
        self.answer()
        self.assertEqual(1, self.runs())
        for _ in range(3):
            self.person(CANCEL, id=self.alpha, watch_id=first["watch_id"])
            first = self.set()
            self.later(minutes=1)
            self.assertEqual(1, self.runs())
        self.set()
        self.later(minutes=2)
        self.assertEqual(2, self.runs(), "one of the two that wait")
        self.later(minutes=4)
        self.assertEqual(2, self.runs())
        self.later(minutes=1)
        self.assertEqual(3, self.runs())

    def test_the_question_says_how_long_and_how_widely_an_approval_stands(self) -> None:
        self.set()
        prompt = self.question()["prompt"]
        self.assertIn("until you take it back", prompt)
        self.assertIn("another interval, time limit and end date", prompt)

    def test_a_letter_of_another_alphabet_in_a_word_is_shown_by_its_code(self) -> None:
        for given, shown in (
            ("ch\u0435ck.py", "ch\u27e8U+0435\u27e9ck.py"),
            ("\u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0430/check.py",) * 2,
        ):
            with self.subTest(given=given):
                self.assertEqual(shown, watch_scripts.visible(given))


class QuestionTests(Scripts):
    def test_the_question_shows_every_argument_the_folder_and_the_limits(self) -> None:
        self.set(
            argv=[PYTHON, "check.py", "--name", "two words"],
            every_minutes=15,
            timeout_seconds=90,
        )
        prompt = self.question()["prompt"]
        # A path longer than the window goes on in the next line.
        lines = prompt.replace("\n⟨...⟩ ", "").splitlines()
        program = watch_scripts.visible(PYTHON)
        for line in (
            f"argv[0]  {program}",
            f"argv[1]  {watch_scripts.visible(str(self.folder / 'check.py'))}",
            "argv[2]  --name",
            "argv[3]  two words",
        ):
            self.assertIn(line, lines)
        self.assertIn("every 15 min, for up to 90 s", prompt)
        self.assertIn("until 2026-11-24T09:30:00Z", prompt)
        self.assertIn("sys.exit(0)", prompt, "the file's own text")
        self.assertIn("anyone who can change files on this computer", prompt)

    def test_no_line_of_a_file_passes_for_the_rest_of_the_line_above(self) -> None:
        # The first ends where the window does, so the second could read as its rest.
        body = "#" + "x" * 87 + "\n  ... ;STOP\n⟨...⟩ ;STOP\n" + "#" + "y" * 90 + "\n"
        (self.folder / "check.py").write_text(body, encoding="utf-8")
        text = watch_scripts.fix([PYTHON, "check.py"], str(self.folder), [str(self.one)])
        lines = watch_scripts.contents(text).splitlines()
        self.assertIn("  ... ;STOP", lines)
        self.assertIn("⟨U+27E8⟩...⟩ ;STOP", lines)
        self.assertEqual(["⟨...⟩ yyy"], [one for one in lines if one.startswith("⟨...")])

    def test_tabs_and_wide_characters_push_nothing_past_the_window(self) -> None:
        body = "x = 1" + "\t" * 30 + ";STOP\ny = '" + "\u8a9e" * 60 + "' ;STOP\n\tz = 1\n"
        (self.folder / "check.py").write_text(body, encoding="utf-8")
        text = watch_scripts.fix([PYTHON, "check.py"], str(self.folder), [str(self.one)])
        lines = watch_scripts.contents(text).splitlines()
        widths = [len(one.expandtabs(8)) + one.count("\u8a9e") for one in lines]
        self.assertLessEqual(max(widths), 88 + len("⟨...⟩ "))
        self.assertEqual(
            ["⟨...⟩", "⟨...⟩"], [one.split()[0] for one in lines if one.endswith(";STOP")]
        )
        self.assertIn("\tz = 1", lines)
        whole = "\n".join(lines).replace("\n⟨...⟩ ", "")
        self.assertIn(body, whole)

    def test_hidden_and_reordering_characters_are_shown_by_their_codes(self) -> None:
        for given, shown in (
            ("a\u202eb", "a⟨U+202E⟩b"),
            ("a\u200bb", "a⟨U+200B⟩b"),
            # Shown as they are, the letters and all between them trade places.
            ("\u05d0>1&\u05d1", "⟨U+05D0⟩>1&⟨U+05D1⟩"),
            ("a\nargv[9]  x", "a⟨U+000A⟩argv[9] ⟨U+0020⟩x"),
            ("e\u0301", "e⟨U+0301⟩"),
            ("a\u3164", "a⟨U+3164⟩"),
            ("end ", "end⟨U+0020⟩"),
            ("⟨U+202E⟩", "⟨U+27E8⟩U+202E⟩"),
            ("путь", "путь"),
        ):
            with self.subTest(given=given):
                self.assertEqual(shown, watch_scripts.visible(given))
        self.assertEqual("⟨U+0627⟩ путь", watch_scripts.visible("\u0627 путь", lines=True))

    def test_quotes_powershell_reads_as_its_own_are_shown_by_their_codes(self) -> None:
        quotes = "\u201c\u201d\u201e\u2018\u2019\u201a\u201b"
        codes = "".join(f"⟨U+{ord(one):04X}⟩" for one in quotes)
        (self.folder / "a.Ps1").write_text(f"\ufeff{quotes}«»", encoding="utf-8")
        (self.folder / "note.txt").write_text(quotes, encoding="utf-8")
        text = watch_scripts.fix([PYTHON, "check.py"], str(self.folder), [str(self.one)])
        shown = watch_scripts.contents(text)
        self.assertIn(f"{codes}«»", shown)
        self.assertEqual(1, shown.count(quotes), "a file of no PowerShell keeps its quotes")
        alone = watch_scripts.Text(("C:/pwsh.exe", "-File", "a"), "C:/", "", (("a", quotes),))
        self.assertIn(codes, watch_scripts.contents(alone), "whatever the file is called")

    def test_no_argument_closes_the_block_or_leaves_the_window(self) -> None:
        self.set(argv=[PYTHON, "check.py", "```", "x" * 300])
        prompt = self.question()["prompt"]
        block = prompt[prompt.index("````text") :]
        self.assertIn("\n````\n", block)
        self.assertLessEqual(max(map(len, block.split("\n````\n")[0].splitlines())), 100)
        self.assertEqual(300, block.split("argv[3]")[1].split("program")[0].count("x"))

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
        pid = self.base / "script.pid"
        self.approved(
            "0",
            before=f"open({str(pid)!r}, 'w').write(str(os.getpid()))\nimport time; time.sleep(40)",
            timeout_seconds=60,
        )
        (script_hash,) = self.conn.execute("SELECT script_hash FROM watch_scripts").fetchone()

        def revoke() -> None:
            # Another process does it as a rule, so another connection to the store does here.
            limit = time.monotonic() + 20
            while not (pid.exists() and pid.read_text("utf-8")):
                if time.monotonic() > limit:
                    self.fail("the script did not start in 20 s, so there is no run to stop")
                time.sleep(0.05)
            with contextlib.redirect_stdout(io.StringIO()):
                cli.main(["watch-runner", "revoke", script_hash])

        started = time.monotonic()
        with ThreadPoolExecutor(1) as pool:
            revoked = pool.submit(revoke)
            passed = watch_runner.one_pass(self.conn, STARTED)
            revoked.result()
        self.assertEqual(0, passed)
        self.assertLess(time.monotonic() - started, 30)
        self.assertTrue(ended(int(pid.read_text("utf-8"))))
        self.assertEqual(["watch_expired"], [action for action, _detail in self.ended()])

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
            {
                "PATH": "p",
                "Path": "q",
                "WATCH_ITEM": "MAIN-7",
                "PYTHONDONTWRITEBYTECODE": "1",
                "PYTHONPYCACHEPREFIX": "empty",
            },
            watch_runner.environment("MAIN-7", cache="empty", given=given),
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

    def test_a_run_whose_files_changed_meanwhile_does_not_count(self) -> None:
        # The script changes them here; an agent that edits files does it as well.
        watch = self.approved("0", before="open('state.txt', 'a').write('planted')")
        self.assertEqual(1, self.runs())
        self.assertEqual([], self.ended(), "an exit of 0 of a text not approved")
        run = self.card(watch)["run"]
        self.assertEqual(("asked", None), (run["state"], run["result"]))
        self.assertEqual(2, self.asked())
        self.assertIn("planted", self.question()["prompt"])

    def test_a_run_whose_files_cannot_be_read_after_it_is_an_error(self) -> None:
        watch = self.approved("0", before="os.remove('check.py')")
        self.assertEqual(1, self.runs())
        self.assertEqual([], self.ended())
        run = self.card(watch)["run"]
        self.assertEqual(({"code": None, "failure": "start"}, 1), (run["result"], run["errors"]))
        self.assertIn("after the run", run["untrusted_output"])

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
