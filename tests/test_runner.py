"""The runner must obey the role contract mechanically, not by prompt."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from server import git_worktrees, runner


class FakeProcess:
    def __init__(self, code: int | None = None, stdout: bytes | None = None) -> None:
        self.pid = 4242
        self._code = code
        self.killed = False
        self.stderr = None
        self.stdout = io.BytesIO(stdout) if stdout is not None else None

    def poll(self) -> int | None:
        return self._code

    def terminate(self) -> None:
        self._code = -15

    def kill(self) -> None:
        self.killed = True
        self._code = -9

    def wait(self, timeout: float | None = None) -> int:  # noqa: ARG002
        return self._code if self._code is not None else 0


class PacketTests(unittest.TestCase):
    def setUp(self) -> None:
        scratch = os.path.join(ROOT, "tmp")
        os.makedirs(scratch, exist_ok=True)
        self._dir = tempfile.TemporaryDirectory(dir=scratch)
        self.repo = self._dir.name

    def tearDown(self) -> None:
        self._dir.cleanup()

    def packet(self, **overrides) -> dict:
        return {"client": "claude", "repo": self.repo, **overrides}

    def test_defaults_are_the_owner_decided_ones(self) -> None:
        parsed = runner.validate_packet(self.packet())
        self.assertEqual("executor", parsed.role)
        self.assertEqual("workdir", parsed.environment, "the working copy comes first")

    def test_unknown_values_are_refused_by_name(self) -> None:
        for field, value in (
            ("client", "gemini"),
            ("role", "supervisor"),
            ("environment", "docker"),
            ("effort", "turbo"),
            ("expected_effect", "maybe"),
            ("review_mode", "friendly_review"),
        ):
            with self.subTest(field=field):
                with self.assertRaisesRegex(runner.LaunchError, field):
                    runner.validate_packet(self.packet(**{field: value}))

    def test_result_controls_are_typed_and_persisted(self) -> None:
        parsed = runner.validate_packet(
            self.packet(
                expected_effect="read_only_finding",
                review_mode="adversarial_review",
                interface_version="api-v3",
                resume=True,
            )
        )
        self.assertEqual("read_only_finding", parsed.expected_effect)
        self.assertEqual("adversarial_review", parsed.review_mode)
        self.assertEqual("api-v3", parsed.interface_version)
        self.assertTrue(parsed.resume)

    def test_resume_must_be_a_boolean(self) -> None:
        with self.assertRaisesRegex(runner.LaunchError, "resume must be a boolean"):
            runner.validate_packet(self.packet(resume="yes"))

    def test_a_missing_or_absent_repo_is_refused(self) -> None:
        with self.assertRaisesRegex(runner.LaunchError, "repo is required"):
            runner.validate_packet({"client": "claude"})
        with self.assertRaisesRegex(runner.LaunchError, "not a directory"):
            runner.validate_packet(self.packet(repo=os.path.join(self.repo, "absent")))

    def test_orchestrator_on_a_small_model_warns_without_blocking(self) -> None:
        parsed = runner.validate_packet(self.packet(role="orchestrator", model="claude-haiku-4-5"))
        self.assertEqual("orchestrator", parsed.role)
        self.assertEqual(1, len(parsed.warnings))
        self.assertIn("senior model", parsed.warnings[0])
        senior = runner.validate_packet(self.packet(role="orchestrator", model="claude-opus-5"))
        self.assertEqual((), senior.warnings)

    def test_a_worktree_needs_a_git_repository(self) -> None:
        with mock.patch.dict(os.environ, {"GIT_CEILING_DIRECTORIES": os.path.join(ROOT, "tmp")}):
            with self.assertRaisesRegex(runner.LaunchError, "Git repository"):
                runner.validate_packet(self.packet(environment="worktree"))

    def test_a_prompt_keeps_indentation_and_line_endings_even_at_the_limit(self) -> None:
        start = "\tfirst line\r\n    second line\n"
        prompt = start + "x" * (8000 - len(start) - 2) + " \n"
        parsed = runner.validate_packet(self.packet(prompt=prompt))
        self.assertEqual(prompt, parsed.prompt)
        self.assertEqual(prompt, parsed.as_dict()["prompt"])
        self.assertTrue(parsed.command_prompt().startswith(prompt + "\n\nVALKAMA RESULT CONTRACT"))

    def test_an_unsupported_character_or_excess_length_is_refused_without_rewriting(self) -> None:
        for field, value in (
            ("prompt", "x" * 8001),
            ("prompt", "do\x00 not"),
            ("prompt", "line\x07"),
            ("prompt", "\x1bbold"),
            ("prompt", "\x7f"),
            ("prompt", "\u0085"),
            ("prompt", "\ud800"),
            ("model", "x" * 121),
            ("model", "name\n"),
            ("model", "a\tb"),
            ("model", " name"),
            ("model", "--option"),
            ("branch", "x" * 121),
            ("distro", "x" * 65),
            ("repo", "x" * 513),
        ):
            with self.subTest(field=field, value=value[:12]):
                with self.assertRaisesRegex(runner.LaunchError, field):
                    runner.validate_packet(self.packet(**{field: value}))

    def test_wsl_preflight_requires_the_host_launcher_not_a_local_copy_of_the_client(self) -> None:
        packet = runner.validate_packet(self.packet(environment="wsl", distro="Linux"))
        with (
            mock.patch.dict(os.environ, {"VALKAMA_CLAUDE_BIN": "/usr/bin/claude"}),
            mock.patch("shutil.which", return_value=None) as which,
        ):
            with self.assertRaisesRegex(runner.LaunchError, "WSL"):
                runner.client_binary(packet.client, environment=packet.environment)
            which.side_effect = lambda name: sys.executable if name == "wsl" else None
            self.assertEqual(
                "/usr/bin/claude",
                runner.client_binary(packet.client, environment=packet.environment),
            )


class ArgvTests(unittest.TestCase):
    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.repo = self._dir.name
        os.environ["VALKAMA_CLAUDE_BIN"] = sys.executable
        os.environ["VALKAMA_CODEX_BIN"] = sys.executable

    def tearDown(self) -> None:
        os.environ.pop("VALKAMA_CLAUDE_BIN", None)
        os.environ.pop("VALKAMA_CODEX_BIN", None)
        self._dir.cleanup()

    def build(self, **overrides) -> list[str]:
        return runner.client_argv(
            runner.validate_packet({"client": "claude", "repo": self.repo, **overrides})
        )

    def test_an_executor_cannot_spawn_subagents_at_all(self) -> None:
        argv = self.build(role="executor")
        self.assertIn("--disallowedTools", argv)
        self.assertEqual("Agent", argv[argv.index("--disallowedTools") + 1])

    def test_an_orchestrator_keeps_the_tool_it_was_chosen_for(self) -> None:
        self.assertNotIn("--disallowedTools", self.build(role="orchestrator"))

    def test_model_and_effort_reach_the_client_verbatim(self) -> None:
        argv = self.build(model="claude-opus-5", effort="high")
        self.assertEqual("claude-opus-5", argv[argv.index("--model") + 1])
        self.assertEqual("high", argv[argv.index("--effort") + 1])

    def test_both_clients_receive_the_model_through_the_full_form_limit(self) -> None:
        for client in ("claude", "codex"):
            for size in (64, 65, 120):
                with self.subTest(client=client, size=size):
                    model = "x" * (size - 1) + "z"
                    argv = self.build(client=client, model=model)
                    self.assertEqual(model, argv[argv.index("--model") + 1])

    def test_claude_receives_exact_session_and_structured_result_contract(self) -> None:
        packet = runner.validate_packet(
            {"client": "claude", "repo": self.repo, "expected_effect": "read_only_finding"}
        )
        argv = runner.client_argv(packet, client_session_id="12345678-1234-1234-1234-123456789abc")
        self.assertEqual("json", argv[argv.index("--output-format") + 1])
        self.assertIn("--json-schema", argv)
        self.assertEqual(
            "12345678-1234-1234-1234-123456789abc",
            argv[argv.index("--session-id") + 1],
        )
        self.assertIn("read_only_finding", argv[2])

    def test_each_review_mode_specializes_the_client_enforced_schema(self) -> None:
        expected = {
            "decision_review": ["proceed", "change", "stop"],
            "acceptance_review": ["ship", "fix-first", "rethink"],
            "adversarial_review": ["risk-found", "no-material-risk-found"],
        }
        for mode, verdicts in expected.items():
            with self.subTest(mode=mode):
                packet = runner.validate_packet(
                    {"client": "claude", "repo": self.repo, "review_mode": mode}
                )
                argv = runner.client_argv(packet)
                schema = json.loads(argv[argv.index("--json-schema") + 1])
                self.assertIn("review_verdict", schema["required"])
                self.assertEqual(
                    verdicts,
                    schema["properties"]["review_verdict"]["enum"],
                )

    def test_codex_resume_uses_the_exact_id_not_last(self) -> None:
        packet = runner.validate_packet({"client": "codex", "repo": self.repo, "resume": True})
        argv = runner.client_argv(
            packet,
            client_session_id="12345678-1234-1234-1234-123456789abc",
            schema_path=os.path.join(self.repo, "schema.json"),
            result_path=os.path.join(self.repo, "result.json"),
        )
        self.assertEqual("resume", argv[2])
        self.assertIn("12345678-1234-1234-1234-123456789abc", argv)
        self.assertNotIn("--last", argv)

    def test_codex_model_and_effort_are_options_before_the_exact_task(self) -> None:
        session_id = "12345678-1234-1234-1234-123456789abc"
        packet = runner.validate_packet(
            {
                "client": "codex",
                "repo": self.repo,
                "resume": True,
                "model": "gpt-5.6-sol",
                "effort": "high",
            }
        )
        argv = runner.client_argv(
            packet,
            client_session_id=session_id,
            schema_path=os.path.join(self.repo, "schema.json"),
            result_path=os.path.join(self.repo, "result.json"),
        )
        self.assertLess(argv.index("--model"), argv.index(session_id))
        self.assertLess(argv.index("-c"), argv.index(session_id))
        self.assertEqual('model_reasoning_effort="high"', argv[argv.index("-c") + 1])

    def test_codex_uses_exec_and_never_the_claude_flags(self) -> None:
        argv = runner.client_argv(runner.validate_packet({"client": "codex", "repo": self.repo}))
        self.assertEqual("exec", argv[1])
        self.assertNotIn("--disallowedTools", argv)

    def test_an_unenforceable_executor_role_says_so_instead_of_pretending(self) -> None:
        # Codex has no switch that removes subagent spawning, so the role is
        # advisory there. Silence would make the packet look enforced.
        codex = runner.validate_packet({"client": "codex", "repo": self.repo})
        self.assertEqual("executor", codex.role)
        self.assertEqual(1, len(codex.warnings))
        self.assertIn("advisory", codex.warnings[0])
        claude = runner.validate_packet({"client": "claude", "repo": self.repo})
        self.assertEqual((), claude.warnings, "claude enforces it, so nothing to say")

    def test_a_missing_client_binary_names_its_override(self) -> None:
        os.environ.pop("VALKAMA_CLAUDE_BIN")
        original = runner.shutil.which
        runner.shutil.which = lambda _name: None
        try:
            with self.assertRaisesRegex(runner.LaunchError, "VALKAMA_CLAUDE_BIN"):
                self.build()
        finally:
            runner.shutil.which = original


class EnvironmentTests(unittest.TestCase):
    def test_the_spawned_session_learns_which_work_item_it_serves(self) -> None:
        environment = runner.launch_environment({"PATH": "x"}, "QA-42", "launch-abc", "QA")
        self.assertEqual("QA-42", environment["VALKAMA_LAUNCH_WORK_ITEM"])
        self.assertEqual("launch-abc", environment["VALKAMA_LAUNCH_ID"])
        self.assertEqual("QA", environment["VALKAMA_LAUNCH_SPACE"])
        self.assertEqual("x", environment["PATH"], "the base environment survives")

    def test_a_worktree_lands_beside_its_repository_never_inside(self) -> None:
        path = runner.worktree_path(os.path.join("C:", "work", "alpha"), 7)
        self.assertTrue(path.endswith("alpha-card7"))
        self.assertNotIn(os.path.join("alpha", "alpha-card7"), path)


class RunnerLifecycleTests(unittest.TestCase):
    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.repo = self._dir.name
        os.environ["VALKAMA_CLAUDE_BIN"] = sys.executable
        self.spawned: list[tuple[list[str], str, dict]] = []
        self.process = FakeProcess()

        def spawn(argv, cwd, environment):
            self.spawned.append((argv, cwd, environment))
            return self.process

        self.runner = runner.Runner(spawn=spawn)

        # The fake's number is made up, and a real stop of it would reach whatever
        # process holds that number, or the one next to it, on this machine.
        def stop(process: FakeProcess, *, wait_timeout: float) -> bool:  # noqa: ARG001
            process.kill()
            return True

        stopping = mock.patch.object(runner.processes, "stop_process_tree", side_effect=stop)
        stopping.start()
        self.addCleanup(stopping.stop)

    def tearDown(self) -> None:
        os.environ.pop("VALKAMA_CLAUDE_BIN", None)
        self._dir.cleanup()

    def packet(self, **overrides) -> dict:
        return {"client": "claude", "repo": self.repo, **overrides}

    def test_a_launch_records_its_shape_without_leaking_the_prompt(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_CODEX_BIN": sys.executable}):
            for client, flag in (("claude", "-p"), ("codex", "--json")):
                for prompt in ("secret plan details", "- secret plan", "--secret=value"):
                    with self.subTest(client=client, prompt=prompt):
                        self.process = FakeProcess(code=0)
                        started = self.runner.launch(
                            "QA-11", self.packet(client=client, prompt=prompt)
                        )
                        ended = self.runner.reap()
                        self.assertEqual(
                            [started["launch_id"]], [item["launch_id"] for item in ended]
                        )
                        self.runner.recorded(started["launch_id"])
                        self.assertTrue(started["launch_id"].startswith("launch-"))
                        self.assertEqual(self.repo, started["cwd"])
                        self.assertIn(flag, started["argv_shape"])
                        self.assertNotIn("secret", " ".join(started["argv_shape"]))
                        argv, cwd, environment = self.spawned[-1]
                        self.assertTrue(any(prompt in item for item in argv))
                        self.assertEqual("QA-11", environment["VALKAMA_LAUNCH_WORK_ITEM"])
                        self.assertEqual(self.repo, cwd)

    def test_one_work_item_cannot_be_launched_twice_while_it_runs(self) -> None:
        self.runner.launch("QA-12", self.packet())
        with self.assertRaisesRegex(runner.LaunchError, "already has a running launch"):
            self.runner.launch("QA-12", self.packet())

    def test_a_launch_runs_under_the_session_its_caller_assigned_before_it(self) -> None:
        # A caller that names the session before the process exists, to claim for it,
        # must get a client that runs under that one and no other.
        assigned = runner.session_identity(runner.validate_packet(self.packet()))
        started = self.runner.launch("QA-17", self.packet(), session_id=assigned)
        self.assertEqual(assigned, started["client_session_id"])
        self.assertIn(assigned, self.spawned[0][0])

    def test_no_session_is_assigned_to_a_client_that_announces_its_own(self) -> None:
        codex = runner.validate_packet(self.packet(client="codex"))
        self.assertEqual("", runner.session_identity(codex))
        with self.assertRaisesRegex(runner.LaunchError, "announces its own session"):
            self.runner.launch("QA-18", self.packet(client="codex"), session_id="chosen")
        with self.assertRaisesRegex(runner.LaunchError, "runs under the session it resumes"):
            self.runner.launch(
                "QA-19", self.packet(resume=True), resume_session_id="earlier", session_id="another"
            )
        self.assertEqual([], self.spawned)

    def test_a_finished_launch_can_be_relaunched(self) -> None:
        self.runner.launch("QA-13", self.packet())
        self.process._code = 0
        self.runner.launch("QA-13", self.packet())
        self.assertEqual(2, len(self.spawned))

    def test_stopping_forgets_the_launch_and_reports_it(self) -> None:
        self.runner.launch("QA-14", self.packet())
        stopped = self.runner.stop("QA-14")
        self.assertTrue(stopped["stopped"])
        self.assertTrue(self.process.killed, "the launch's tree was not stopped")
        self.assertTrue(stopped["tree"])
        self.assertEqual([], self.runner.running())
        with self.assertRaisesRegex(runner.LaunchError, "no launch in this platform"):
            self.runner.stop("QA-14")

    def test_stopping_an_already_finished_launch_is_honest_about_it(self) -> None:
        self.runner.launch("QA-15", self.packet())
        self.process._code = 3
        stopped = self.runner.stop("QA-15")
        self.assertFalse(stopped["stopped"])
        self.assertEqual(3, stopped["exit_code"])

    def test_reap_reports_each_ending_once(self) -> None:
        self.runner.launch("QA-16", self.packet())
        self.assertEqual([], self.runner.reap())
        self.process._code = 1
        ended = self.runner.reap()
        self.assertEqual(["QA-16"], [item["reference"] for item in ended])
        self.assertEqual(1, ended[0]["exit_code"])
        self.assertEqual([], self.runner.reap(), "an ending is reported once")

    def test_an_ending_handed_over_holds_its_item_until_it_is_recorded(self) -> None:
        for path in ("reap", "stop", "stop after the end"):
            with self.subTest(path=path):
                self.process = FakeProcess()
                self.runner.launch("QA-20", self.packet())
                if path == "reap":
                    self.process._code = 0
                    handed = self.runner.reap()
                    self.assertEqual(["QA-20"], [item["reference"] for item in handed])
                    launch_id = handed[0]["launch_id"]
                elif path == "stop":
                    stopped = self.runner.stop("QA-20")
                    self.assertTrue(stopped["stopped"])
                    launch_id = stopped["launch_id"]
                else:
                    self.process._code = 0
                    stopped = self.runner.stop("QA-20")
                    self.assertEqual((False, 0), (stopped["stopped"], stopped["exit_code"]))
                    launch_id = stopped["launch_id"]
                with self.assertRaisesRegex(runner.LaunchError, "is still ending"):
                    self.runner.launch("QA-20", self.packet())
                self.runner.recorded(launch_id)
                self.process = FakeProcess(code=0)
                self.runner.launch("QA-20", self.packet())
                handed = self.runner.reap()
                self.assertEqual(["QA-20"], [item["reference"] for item in handed])
                self.runner.recorded(handed[0]["launch_id"])

        # A process interruption still escapes and hands nothing over.
        self.process = FakeProcess(code=0)
        self.runner.launch("QA-20", self.packet())
        unreadable = mock.patch.object(runner.results, "classify", side_effect=KeyboardInterrupt)
        with unreadable, self.assertRaises(KeyboardInterrupt):
            self.runner.reap()
        self.runner.launch("QA-20", self.packet())

    def test_a_classifier_failure_still_hands_over_every_ending_for_recording(self) -> None:
        os.environ["VALKAMA_CODEX_BIN"] = sys.executable
        self.addCleanup(os.environ.pop, "VALKAMA_CODEX_BIN", None)
        self.process = FakeProcess(code=0)
        self.runner.launch("QA-43", self.packet(client="codex"))
        runtime = os.path.dirname(self.runner._running["QA-43"].result_path)
        self.process = FakeProcess(code=2)
        self.runner.launch("QA-44", self.packet())
        classify = runner.results.classify

        def fail_first(**fields):
            if fields["result_path"]:
                raise OSError("private client output")
            return classify(**fields)

        with (
            mock.patch.object(runner.results, "classify", side_effect=fail_first),
            mock.patch.object(sys, "stderr", io.StringIO()) as log,
        ):
            ended = self.runner.reap()
        self.assertIn("QA-43", log.getvalue())
        self.assertNotIn("private client output", log.getvalue())
        self.assertFalse(os.path.exists(runtime))
        self.assertEqual(["QA-43", "QA-44"], [item["reference"] for item in ended])
        self.assertEqual(["partial", "refused"], [item["result"]["outcome"] for item in ended])
        self.assertFalse(ended[0]["result"]["structured"])
        self.assertEqual([], self.runner.reap())
        for item in ended:
            with self.assertRaisesRegex(runner.LaunchError, "is still ending"):
                self.runner.launch(item["reference"], self.packet())
            self.runner.recorded(item["launch_id"])

    def test_bad_output_does_not_hide_the_next_identity_or_split_a_long_line(self) -> None:
        driver = runner.drivers.driver_for("codex")
        capture = runner.OutputCapture(read_event=driver.read_stdout_event)
        false_event = b'{"type":"thread.started","thread_id":"tail"}'
        identity = b'{"type":"thread.started","thread_id":"real"}'
        lines = [
            b"[" * 1500 + b"]" * 1500,
            b"9" * 5000,
            b" " * 200000 + false_event,
            identity,
        ]
        stream = io.BytesIO(b"\n".join(lines))
        with mock.patch.object(stream, "readline", wraps=stream.readline) as read:
            runner._drain_output(stream, capture)
        self.assertTrue(stream.closed)
        self.assertEqual("real", capture.client_session_id)
        self.assertEqual(identity.decode(), capture.lines[-1])
        self.assertTrue(
            all(call.args and 0 < call.args[0] < 200000 for call in read.call_args_list)
        )

    def test_each_ending_of_one_item_holds_it_until_that_ending_is_recorded(self) -> None:
        # A relaunch keeps the earlier attempt's unseen end for the reap, so one item
        # can have two endings handed over and unrecorded: that one and the relaunch's
        # own, in one reap or two. Recording one, even twice over, leaves the other's.
        for together in (True, False):
            with self.subTest(reaped="together" if together else "apart"):
                reference = "QA-21" if together else "QA-22"
                self.process = FakeProcess()
                first = self.runner.launch(reference, self.packet())
                self.process._code = 0
                self.process = FakeProcess()
                second = self.runner.launch(reference, self.packet())
                handed = [] if together else self.runner.reap()
                self.process._code = 0
                handed += self.runner.reap()
                self.assertEqual(
                    [first["launch_id"], second["launch_id"]],
                    [item["launch_id"] for item in handed],
                )
                recorded_first, other = (first, second) if together else (second, first)
                self.runner.recorded(recorded_first["launch_id"])
                self.runner.recorded(recorded_first["launch_id"])
                with self.assertRaisesRegex(runner.LaunchError, "is still ending"):
                    self.runner.launch(reference, self.packet())
                self.runner.recorded(other["launch_id"])
                self.process = FakeProcess()
                self.runner.launch(reference, self.packet())

    def test_a_runtime_that_cannot_be_cleared_loses_no_ending(self) -> None:
        # Its result was read before the clearing failed, so the ending is handed over
        # with it, and the failure is only logged: a stop does not fail, and a reap does
        # not drop the other endings it holds. The item waits for its ending's record.
        os.environ["VALKAMA_CODEX_BIN"] = sys.executable
        self.addCleanup(os.environ.pop, "VALKAMA_CODEX_BIN", None)
        in_scratch = mock.patch.object(tempfile, "tempdir", self._dir.name)
        for path in ("stop", "stop after the end", "reap"):
            with self.subTest(path=path), in_scratch, io.StringIO() as log:
                references = {"stop": ["QA-39"], "stop after the end": ["QA-40"]}.get(
                    path, ["QA-41", "QA-42"]
                )
                launched = []
                for reference in references:
                    self.process = FakeProcess()
                    self.runner.launch(reference, self.packet(client="codex"))
                    launched.append((self.runner._running[reference], self.process))
                live = launched[0][0]
                uncleared = mock.patch.object(
                    live.runtime, "cleanup", side_effect=OSError("in use")
                )
                with uncleared, mock.patch.object(sys, "stderr", log):
                    if path == "reap":
                        for _live, process in launched:
                            process._code = 0
                        handed = self.runner.reap()
                    else:
                        if path == "stop after the end":
                            self.process._code = 0
                        handed = [self.runner.stop(references[0])["ending"]]
                self.assertEqual(references, [item["reference"] for item in handed])
                self.assertIn("in use", log.getvalue())
                self.assertEqual([], self.runner.running())
                with self.assertRaisesRegex(runner.LaunchError, "is still ending"):
                    self.runner.launch(references[0], self.packet(client="codex"))
                for item in handed:
                    self.runner.recorded(item["launch_id"])
                self.process = FakeProcess(code=0)
                self.runner.launch(references[0], self.packet(client="codex"))
                self.assertEqual([references[0]], [i["reference"] for i in self.runner.reap()])
                live.runtime.cleanup()

    def test_a_spawn_failure_is_a_launch_error_not_a_crash(self) -> None:
        def refuse(_argv, _cwd, _environment):
            raise OSError("no such executable")

        failing = runner.Runner(spawn=refuse)
        with self.assertRaisesRegex(runner.LaunchError, "cannot start claude"):
            failing.launch(17, self.packet())

    def test_reap_classifies_structured_delivery_and_keeps_exact_identity(self) -> None:
        payload = {
            "session_id": "12345678-1234-1234-1234-123456789abc",
            "structured_output": {
                "outcome": "complete",
                "expected_effect": "change_required",
                "delivery": "changed owned file",
                "oracle": "tests passed",
                "unresolved": "none",
            },
        }
        self.process.stdout = io.BytesIO((json.dumps(payload) + "\n").encode())
        started = self.runner.launch("QA-18", self.packet())
        self.process._code = 0
        ended = self.runner.reap()[0]
        self.assertEqual("complete", ended["result"]["outcome"])
        self.assertTrue(ended["result"]["structured"])
        self.assertEqual(started["client_session_id"], ended["client_session_id"])

    def test_reap_hands_over_what_it_captured_and_keeps_no_verdict_of_its_own(self) -> None:
        # The verdict itself is `executions.results`' answer and is tested
        # against that module; what belongs here is that the runner hands over
        # the output it captured and the exit code it saw.
        self.runner.launch("QA-19", self.packet())
        self.process._code = 0
        ended = self.runner.reap()[0]
        self.assertEqual("unexpected_no_change", ended["result"]["outcome"])
        self.assertFalse(ended["result"]["structured"])
        self.assertEqual(0, ended["exit_code"])

    def test_the_launch_asks_the_capability_never_the_client_name(self) -> None:
        # Both facts are fields on `DriverCapabilities`: Claude Code takes an
        # assigned identity, and Codex needs a file to write its result into. A
        # name test here would be a second answer that can drift from theirs.
        os.environ["VALKAMA_CODEX_BIN"] = sys.executable
        self.addCleanup(os.environ.pop, "VALKAMA_CODEX_BIN", None)

        assigned = self.runner.launch("QA-34", self.packet())
        self.assertTrue(assigned["client_session_id"], "claude assigns its identity up front")
        self.assertEqual("", self.runner._running["QA-34"].result_path)

        self.process = FakeProcess()
        observed = self.runner.launch("QA-35", self.packet(client="codex"))
        self.assertEqual("", observed["client_session_id"], "codex mints and announces its own")
        live = self.runner._running["QA-35"]
        self.assertTrue(live.result_path.endswith("result.json"))
        self.assertTrue(
            os.path.isfile(os.path.join(os.path.dirname(live.result_path), "result.schema.json"))
        )

        # The launch ends, and the reap that reports it removes that directory.
        self.process._code = 0
        self.runner.reap()
        self.assertFalse(os.path.exists(os.path.dirname(live.result_path)))

    def test_a_stop_and_a_reap_cannot_both_claim_one_ending(self) -> None:
        # Two threads share the registry. Before the claim was atomic, a stop
        # arriving while the watcher reaped reported a cancellation over a
        # verdict that had already been observed.
        self.runner.launch("QA-33", self.packet())
        self.process._code = 0
        start = threading.Barrier(2)
        claims: list[str] = []

        def stopper() -> None:
            start.wait(5)
            try:
                self.runner.stop("QA-33")
            except runner.LaunchError:
                return
            claims.append("stop")

        def reaper() -> None:
            start.wait(5)
            claims.extend("reap" for _ in self.runner.reap())

        threads = [threading.Thread(target=stopper), threading.Thread(target=reaper)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(10)
        self.assertEqual(1, len(claims), f"exactly one path owns the ending, got {claims}")
        self.assertEqual([], self.runner.running())

    def test_an_unconfirmed_stop_keeps_the_launch_to_stop_again(self) -> None:
        # The tree stop answers False and the process still polls as running: the
        # launch has not ended, so the runner keeps it and says so.
        self.runner.launch("QA-36", self.packet())
        with mock.patch.object(runner.processes, "stop_process_tree", return_value=False):
            stopped = self.runner.stop("QA-36")
        self.assertEqual(
            (False, False, None), (stopped["stopped"], stopped["tree"], stopped["exit_code"])
        )
        self.assertFalse(self.process.killed)
        self.assertEqual(
            [("QA-36", True)], [(r["reference"], r["running"]) for r in self.runner.running()]
        )
        self.assertEqual([], self.runner.reap(), "a live process is not an ending")

        again = self.runner.stop("QA-36")
        self.assertEqual((True, True), (again["stopped"], again["tree"]))
        self.assertTrue(self.process.killed)
        self.assertEqual([], self.runner.running())
        self.assertEqual([], self.runner.reap(), "the stop owned that ending")

    def test_an_unconfirmed_stop_leaves_the_ending_to_the_reap(self) -> None:
        self.runner.launch("QA-37", self.packet())
        with mock.patch.object(runner.processes, "stop_process_tree", return_value=False):
            self.runner.stop("QA-37")
        self.process._code = 1
        self.assertEqual(
            [("QA-37", 1, "cancelled")],
            [(i["reference"], i["exit_code"], i["result"]["outcome"]) for i in self.runner.reap()],
        )
        self.assertEqual([], self.runner.reap(), "an ending is reported once")
        with self.assertRaisesRegex(runner.LaunchError, "no launch in this platform"):
            self.runner.stop("QA-37")

    def test_while_a_tree_is_being_stopped_nothing_else_takes_its_item(self) -> None:
        self.runner.launch("QA-38", self.packet())
        during: list[str] = []

        def stopping(process: FakeProcess, *, wait_timeout: float) -> bool:  # noqa: ARG001
            # The kill has landed and the tree is still going down.
            process.kill()
            with self.assertRaisesRegex(runner.LaunchError, "is being stopped"):
                with self.runner.reserve("QA-38"):
                    during.append("reserved")
            with self.assertRaisesRegex(runner.LaunchError, "is being stopped"):
                self.runner.stop("QA-38")
            during.extend(item["reference"] for item in self.runner.reap())
            return True

        with mock.patch.object(runner.processes, "stop_process_tree", side_effect=stopping):
            stopped = self.runner.stop("QA-38")
        self.assertEqual([], during, "a launch or a reap took the item mid-stop")
        self.assertTrue(stopped["stopped"])
        self.assertEqual([], self.runner.running())
        self.assertEqual([], self.runner.reap())
        self.runner.recorded(stopped["launch_id"])
        self.runner.launch("QA-38", self.packet())
        self.assertEqual(2, len(self.spawned), "the item launches again once its stop is recorded")


class SpawnGroupTests(unittest.TestCase):
    @unittest.skipIf(sys.platform == "win32", "a session is the POSIX process group")
    def test_a_launch_leads_a_session_of_its_own(self) -> None:
        """Stopping a launch kills its process group, which must not be this process's."""

        child = runner.Runner._default_spawn(
            [sys.executable, "-c", "import os; print(os.getsid(0) == os.getpid())"],
            os.getcwd(),
            dict(os.environ),
        )
        output, _ = child.communicate(timeout=30)

        self.assertEqual(b"True", output.strip())


class WorktreeTests(unittest.TestCase):
    """Real Git, because the point is that the checkout actually appears."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.repo = os.path.join(self._dir.name, "repo")
        os.makedirs(self.repo)
        for command in (
            ["git", "init", "-q"],
            ["git", "config", "user.email", "runner@test"],
            ["git", "config", "user.name", "runner"],
        ):
            subprocess.run(command, cwd=self.repo, check=True, capture_output=True)
        with open(os.path.join(self.repo, "file.txt"), "w", encoding="utf-8") as handle:
            handle.write("seed\n")
        subprocess.run(["git", "add", "-A"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(
            ["git", "commit", "-qm", "seed"], cwd=self.repo, check=True, capture_output=True
        )

    def tearDown(self) -> None:
        subprocess.run(
            ["git", "-C", self.repo, "worktree", "prune"], capture_output=True, check=False
        )
        self._dir.cleanup()

    def test_a_worktree_is_created_once_and_reused(self) -> None:
        first, created = runner.prepare_worktree(self.repo, 21)
        self.assertTrue(os.path.isfile(os.path.join(first, "file.txt")))
        self.assertTrue(created["registered"])
        second, reused = runner.prepare_worktree(self.repo, 21)
        self.assertEqual(first, second)
        self.assertTrue(reused["registered"])
        branches = subprocess.run(
            ["git", "-C", self.repo, "branch", "--list", "card/21"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertIn("card/21", branches.stdout)

    def test_an_unregistered_existing_target_is_refused(self) -> None:
        target = runner.worktree_path(self.repo, 22)
        os.makedirs(target)
        with self.assertRaisesRegex(runner.LaunchError, "not registered"):
            runner.prepare_worktree(self.repo, 22)

    def test_a_nested_directory_cannot_impersonate_the_repository_root(self) -> None:
        nested = os.path.join(self.repo, "nested")
        os.makedirs(nested)
        with self.assertRaisesRegex(runner.LaunchError, "Git top-level"):
            runner.worktree_preflight(nested, 23)

    def test_a_reparse_target_is_refused_before_git_mutation(self) -> None:
        # The check moved to its owner: one answer for the runner and the
        # evaluation sandbox, which used to disagree about junctions.
        with mock.patch.object(git_worktrees, "is_reparse_point", return_value=True):
            with self.assertRaisesRegex(runner.LaunchError, "reparse point"):
                runner.worktree_preflight(self.repo, 24)

    def test_a_submodule_root_is_not_automatically_given_a_worktree(self) -> None:
        source = os.path.join(self._dir.name, "submodule-source")
        os.makedirs(source)
        for command in (
            ["git", "init", "-q"],
            ["git", "config", "user.email", "runner@test"],
            ["git", "config", "user.name", "runner"],
        ):
            subprocess.run(command, cwd=source, check=True, capture_output=True)
        with open(os.path.join(source, "child.txt"), "w", encoding="utf-8") as handle:
            handle.write("child\n")
        subprocess.run(["git", "add", "-A"], cwd=source, check=True, capture_output=True)
        subprocess.run(
            ["git", "commit", "-qm", "child"], cwd=source, check=True, capture_output=True
        )
        target = os.path.join(self.repo, "vendor", "child")
        subprocess.run(
            [
                "git",
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                "-q",
                source,
                os.path.join("vendor", "child"),
            ],
            cwd=self.repo,
            check=True,
            capture_output=True,
        )
        with self.assertRaisesRegex(runner.LaunchError, "submodule"):
            runner.worktree_preflight(target, 25)


if __name__ == "__main__":
    unittest.main()
