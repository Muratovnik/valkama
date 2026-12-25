"""What a session that sets a watch is told of its own waking, and the command of a signal.

The clock and the sessions are those of `test_planning_watches`; the files the hooks leave
beside the store are written as the hooks write them.

The expectations: the answer says until when the session will be woken, or why not; where the
watch lasts longer than that, or nobody is woken, it names `defer`, which needs no session; the
card carries the same for whoever looks later; a subagent is told that its session's main
conversation is woken, since the hook runs there alone; and the command of a signal runs as it
is in the shells an agent has, with nothing of Valkama on PATH.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import unittest
from datetime import timedelta
from pathlib import Path
from unittest import mock

from server import launcher
from server.hooks import marks, notify, wake_state
from server.planning import signal_command, wakes
from tests.test_planning_closing import AS_B, NOW
from tests.test_planning_watches import Watches, stamp

SESSION = AS_B["sessionId"]
DAY = wake_state.DAY
BUILT = {"on": "signal", "signal": "built"}


class Wakes(Watches):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(mock.patch.dict(os.environ, {"VALKAMA_NOTIFY": "on"}))
        self.client("claude")
        self.state = Path(marks.directory(os.environ["VALKAMA_DB"]))
        self.state.mkdir(exist_ok=True)
        self.key = marks.recipient_key(SESSION, None)

    def client(self, name: str, status: str = "active") -> None:
        """The session is of the client `name`, as its hooks and calls recorded it."""

        self.conn.execute(
            "UPDATE sessions SET client = ?, status = ? WHERE id = ?", (name, status, SESSION)
        )
        self.conn.commit()

    def watcher(self, ago: float = 0, limit: int = DAY, mode: str = wake_state.WAITS) -> None:
        """What the session's watcher wrote as it started, `ago` seconds since."""

        wake_state.write(str(self.state), self.key, NOW.timestamp() - ago, limit, mode)

    def held_lock(self) -> notify._Lock:
        lock = notify._Lock(str(self.state / (self.key + ".watch")))
        self.addCleanup(lock.close)
        self.assertTrue(lock.take(1))
        return lock

    def on_card(self) -> dict:
        [watch] = self.agent("get_work_item", AS_B, id=self.alpha)["watches"]
        return dict(watch["wake"])


class AnswerTests(Wakes):
    def test_it_says_until_when_and_names_defer_past_that(self) -> None:
        self.watcher(ago=100)
        # A watcher under an hour old is kept at the turn's end: that hour may be over.
        until = stamp(NOW + timedelta(hours=23))
        long = self.watch(**BUILT)
        self.assertEqual((True, until), (long["wake"]["will"], long["wake"]["until"]))
        self.assertIn(until, long["wake"]["text"])
        self.assertIn(f"lasts until {long['expires_at']}", long["wake"]["text"])
        self.assertIn("defer, with the same condition in when", long["wake"]["text"])
        silence = self.watch(on="silence", quiet_days=2)
        self.assertIn("defer, until a day", silence["wake"]["text"])

        self.watcher(limit=24 * DAY)
        short = self.watch(**{**BUILT, "signal": "short"})["wake"]
        self.assertEqual(stamp(NOW + timedelta(days=24, hours=-1)), short["until"])
        self.assertNotIn("defer", short["text"])

    def test_it_says_why_nobody_is_woken_and_names_defer(self) -> None:
        def off() -> None:
            self.enterContext(mock.patch.dict(os.environ, {"VALKAMA_NOTIFY": "off"}))

        def codex() -> None:
            self.client("codex")
            self.enterContext(mock.patch.object(wake_state, "codex_executable", return_value=None))

        cases = {
            "no_hooks": lambda: None,
            "one_turn": lambda: self.watcher(mode=wake_state.ONE_TURN),
            "codex_off": codex,
            "notices_off": off,
        }
        for reason, arrange in cases.items():
            with self.subTest(reason=reason):
                arrange()
                set_ = self.watch(on="signal", signal=reason.replace("_", "-"))
                self.assertEqual((False, reason), (set_["wake"]["will"], set_["wake"]["reason"]))
                self.assertIn(wakes.REASONS[reason], set_["wake"]["text"])
                self.assertIn("defer", set_["wake"]["text"])
                self.agent(
                    "apply_work_item_changes", AS_B, id=self.alpha, watch_cancel=set_["watch_id"]
                )

    def test_a_codex_chat_is_woken_as_long_as_the_watch_lasts_once_its_hooks_armed(self) -> None:
        self.client("codex")
        with mock.patch.object(wake_state, "codex_executable", return_value="codex.exe"):
            self.assertEqual("no_hooks", self.watch(**BUILT)["wake"]["reason"])
            (self.state / f"{SESSION}.codex-turn").write_text("turn", encoding="ascii")
            armed = self.watch(on="signal", signal="armed", expires_days=30)
        self.assertGreater(armed["wake"]["until"], armed["expires_at"])
        self.assertNotIn("defer", armed["wake"]["text"])

    def test_a_subagent_is_told_that_the_main_conversation_is_woken(self) -> None:
        self.watcher()
        child = {**AS_B, "threadId": "0b000000-0000-4000-8000-0000000000bb"}
        self.assertIn("this session", self.watch(on="signal", signal="own")["wake"]["text"])
        said = self.watch(child, on="signal", signal="from-child")["wake"]["text"]
        self.assertIn("the main conversation of your session, not you", said)
        (self.state / (self.key + wake_state.SUFFIX)).unlink()
        said = self.watch(child, on="signal", signal="none")["wake"]["text"]
        self.assertIn("the main conversation of your session, not you", said)


class CardTests(Wakes):
    def test_the_card_says_what_holds_now(self) -> None:
        self.watcher()
        lock = self.held_lock()
        self.watch(**BUILT)
        self.assertEqual({"will": True, "until": stamp(NOW + timedelta(days=1))}, self.on_card())
        lock.close()
        self.assertEqual({"will": False, "reason": "stopped"}, self.on_card(), "it was killed")
        self.watcher(mode=wake_state.LEFT)
        self.assertEqual(stamp(NOW + timedelta(hours=23)), self.on_card()["until"])
        self.client("claude", "ended")
        self.assertEqual({"will": False, "reason": "client_closed"}, self.on_card())

    def test_the_watcher_of_an_earlier_release_is_told_by_its_lock_alone(self) -> None:
        # It kept no file of its own; one that left at a migration left only its lock's file.
        lock = self.held_lock()
        until = stamp(NOW + timedelta(hours=23))
        self.assertEqual(until, self.watch(**BUILT)["wake"]["until"])
        self.assertEqual({"will": True, "until": until}, self.on_card())
        lock.close()
        self.assertEqual({"will": False, "reason": "stopped"}, self.on_card())

    def test_reading_a_card_never_keeps_a_watcher_from_its_lock(self) -> None:
        self.watcher()
        self.watch(**BUILT)
        (self.state / (self.key + ".watch")).write_bytes(b"0")
        self.on_card()
        self.held_lock()

    def test_a_watch_that_ended_says_nothing_of_a_wake(self) -> None:
        set_ = self.watch(**BUILT)
        ended = self.agent(
            "apply_work_item_changes", AS_B, id=self.alpha, watch_cancel=set_["watch_id"]
        )
        self.assertNotIn("wake", ended["applied"]["watch_cancel"])


class CommandTests(Wakes):
    def installed(self, folder: str) -> Path:
        """A launcher in `folder` whose release is this tree."""

        root = Path(os.environ["VALKAMA_DB"]).parent / folder
        root.mkdir()
        python = Path(getattr(sys, "_base_executable", sys.executable))
        (root / launcher.SHIM_NAME).write_bytes(launcher._shim_bytes(launcher.source_script()))
        command, mode = launcher._command_bytes(os.name, python)
        path = root / launcher.command_name()
        path.write_bytes(command)
        path.chmod(mode)
        self.enterContext(mock.patch.dict(os.environ, {launcher.LAUNCHER_ENV: str(root)}))
        return root

    def shells(self) -> dict[str, list[str]]:
        """The shells an agent has here, by their full paths: the process gets no PATH."""

        # Git Bash stands in Git's own folder; `bash` on PATH may be the one of WSL.
        git = Path(shutil.which("git") or "")
        folders = [parent / "bin" for parent in git.parents] if os.name == "nt" else [Path("/bin")]
        name = "bash.exe" if os.name == "nt" else "bash"
        bash = next((folder / name for folder in folders if (folder / name).is_file()), None)
        found = {}
        if bash is not None:
            found["bash"] = [str(bash), "-c"]
        for name in ("pwsh", "powershell"):
            if path := shutil.which(name):
                found[name] = [path, "-NoProfile", "-NonInteractive", "-Command"]
        return found

    def fired(self, name: str) -> bool:
        return any(name in detail for _action, detail in self.ended())

    def test_the_command_runs_as_it_is_in_each_shell_and_from_argv_with_no_path(self) -> None:
        environ = {name: value for name, value in os.environ.items() if name.upper() != "PATH"}
        shells = self.shells()
        self.assertTrue(shells, "no shell to run it in")
        for number, folder in enumerate(("bin", "With Space", "Папка (1)")):
            self.installed(folder)
            for shell, start in shells.items():
                with self.subTest(folder=folder, shell=shell):
                    name = f"{shell}-{number}"
                    send = self.watch(on="signal", signal=name)["send"]
                    if '"' in send["command"]:
                        continue  # a drive with no short names: `argv` is what is left
                    self.run_command([*start, send["command"]], environ)
                    self.assertTrue(self.fired(name))
            with self.subTest(folder=folder, way="argv"):
                send = self.watch(on="signal", signal=f"argv-{number}")["send"]
                self.run_command(send["argv"], environ)
                self.assertTrue(self.fired(f"argv-{number}"))

    def run_command(self, words: list[str], environ: dict[str, str]) -> None:
        done = subprocess.run(
            words,
            check=False,
            env=environ,
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=120,
        )
        self.assertEqual(0, done.returncode, (words, done.stdout, done.stderr))

    def test_without_a_launcher_it_is_this_checkouts_own(self) -> None:
        with mock.patch.dict(os.environ, {launcher.LAUNCHER_ENV: ""}):
            argv = signal_command.of("MAIN-1", "built")["argv"]
        assert isinstance(argv, list)
        self.assertTrue(os.path.samefile(launcher.source_script(), argv[1]))
        self.assertEqual(["signal", "MAIN-1", "built"], argv[2:])

    def test_work_put_off_until_a_signal_gets_the_command_too(self) -> None:
        answer = self.agent(
            "apply_work_item_changes",
            AS_B,
            id=self.alpha,
            defer={"until": stamp(NOW + timedelta(days=3)), "reason": "builds", "when": BUILT},
        )
        self.assertEqual(
            ["signal", self.alpha, "built"], answer["applied"]["defer"]["send"]["argv"][-3:]
        )

    def test_a_signal_sent_before_its_watch_says_what_comes_first(self) -> None:
        def early() -> object:
            return self.agent("apply_work_item_changes", AS_B, id=self.alpha, signal="built")

        status, code, said = self.refused(early)
        self.assertEqual((409, "signal_unexpected"), (status, code))
        self.assertIn("set the watch first", said)


if __name__ == "__main__":
    unittest.main()
