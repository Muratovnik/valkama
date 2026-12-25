"""A session that waits is woken whatever happens to its watcher meanwhile.

Two releases stand behind a real launcher: its manifest, its shim and an entry point each,
which is this tree's code under a schema number of its own. The store is raised to the next
number while the first one's watcher waits, as `launcher install` and a migration do, and the
watcher runs as Claude Code runs it: a process that is judged by its exit status and stderr.

The expectations are the contract of the watcher: exit 2 with the notice wakes the session, a
wait keeps when it began and what was told, `SessionEnd` ends it, and a wait nothing can go
on with is told rather than dropped.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from unittest import mock

from server import launcher, store, store_shape
from server.hooks import handover, marks, notify, wake_state
from server.planning import watches
from tests.test_hooks_notify import SESSION, Harness

ROOT = Path(__file__).resolve().parent.parent
NOW, NEXT = store.STORE_SCHEMA_VERSION, store.STORE_SCHEMA_VERSION + 1
ENTRY = """\
import sys
from pathlib import Path
sys.path.insert(0, {root!r})
from server import launcher, store_shape
from server.hooks import entry, notify
store_shape.SCHEMA_VERSION = {schema}
launcher.source_script = lambda: Path({script!r})
notify.POLL_SECONDS, notify.GRACE_SECONDS = 0.05, 0.2
notify.STRANDED_SECONDS = {stranded}
with open({started!r}, "a") as handle:
    handle.write({name!r} + "\\n")
{first}
sys.exit(entry.main(sys.argv[2:]))
"""


class Releases(Harness):
    def setUp(self) -> None:
        super().setUp()
        self.launcher = Path(self.root) / "bin"
        self.launcher.mkdir()
        self.started = Path(self.root) / "started.txt"
        self.claim_with_a_step_for_the_subagent()
        self.assertIsNone(self.hook(event="stop"))  # idle, and all is told so far

    def release(self, name: str, schema: int, *, first: str = "", stranded: float = 0.5) -> Path:
        script = Path(self.root) / name / "valkama.py"
        hooks = script.parent / "server" / "hooks"
        hooks.mkdir(parents=True)
        (hooks / "entry.py").touch()  # by which the shim knows a release that has hooks
        script.write_text(
            ENTRY.format(
                root=str(ROOT),
                schema=schema,
                script=str(script),
                stranded=stranded,
                started=str(self.started),
                name=name,
                first=first,
            ),
            encoding="utf-8",
        )
        return script

    def pin(self, script: Path) -> None:
        """What `launcher install` leaves, the manifest last."""

        python = Path(getattr(sys, "_base_executable", sys.executable))
        shim = launcher._shim_bytes(script)
        command, _mode = launcher._command_bytes(os.name, python)
        name = launcher.command_name()
        (self.launcher / launcher.SHIM_NAME).write_bytes(shim)
        (self.launcher / name).write_bytes(command)
        manifest = {
            "schema_version": launcher.SCHEMA_VERSION,
            "platform": os.name,
            "source_script": str(script),
            "revision": script.parent.name,
            "checkout": str(ROOT),
            "python": str(python),
            "files": {
                name: hashlib.sha256(command).hexdigest(),
                launcher.SHIM_NAME: hashlib.sha256(shim).hexdigest(),
            },
        }
        (self.launcher / launcher.MANIFEST_NAME).write_text(json.dumps(manifest), encoding="utf-8")
        self.assertEqual("installed", launcher.status(self.launcher)["state"])

    def raise_schema(self, version: int = NEXT) -> None:
        self.conn.execute(f"PRAGMA user_version = {version}")
        self.conn.commit()

    def waits_for(self, name: str = "built") -> None:
        self.agent("apply_work_item_changes", id=self.ref, watch={"on": "signal", "signal": name})

    def signals(self, name: str = "built") -> None:
        self.agent("apply_work_item_changes", {"sessionId": "neighbour"}, id=self.ref, signal=name)

    def start(self, script: Path | None = None) -> subprocess.Popen[bytes]:
        """The hook as the client starts it: through the shim, or a checkout's own entry point."""

        program = self.launcher / launcher.SHIM_NAME if script is None else script
        child = subprocess.Popen(
            [sys.executable, str(program), "hook", "claude", "watch"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env={**os.environ, **self.environ},
        )
        self.addCleanup(self.stop, child)
        assert child.stdin is not None
        child.stdin.write(json.dumps({"session_id": SESSION, "hook_event_name": "Stop"}).encode())
        child.stdin.close()
        child.stdin = None
        return child

    @staticmethod
    def stop(child: subprocess.Popen[bytes]) -> None:
        child.kill()
        child.communicate(timeout=30)

    def until(self, holds, what: str) -> None:
        deadline = time.monotonic() + 30
        while not holds():
            self.assertLess(time.monotonic(), deadline, what)
            time.sleep(0.05)

    def runs(self, *names: str) -> None:
        self.until(
            lambda: self.started.exists() and self.started.read_text().split() == list(names),
            f"the releases that started are not {names}",
        )

    def watching(self) -> None:
        self.until(lambda: self.kept() is not None, "no watcher waits")

    def kept(self) -> wake_state.Wakes | None:
        return wake_state.read(self.state(), marks.recipient_key(SESSION, None))

    def ends(self, child: subprocess.Popen[bytes]) -> tuple[int, str]:
        _out, said = child.communicate(timeout=40)
        return child.returncode, said.decode("utf-8")


class HandoverTests(Releases):
    def test_a_condition_that_comes_after_the_schema_grew_wakes_the_session(self) -> None:
        self.waits_for()
        self.pin(self.release("one", NOW))
        child = self.start()
        self.watching()
        began = self.kept()
        self.pin(self.release("two", NEXT))
        self.raise_schema()
        self.runs("one", "two")
        with mock.patch.object(store_shape, "SCHEMA_VERSION", NEXT):
            time.sleep(1.1)  # past the second a start is kept to
            self.assertIsNone(child.poll(), "it waits on: nothing has come")
            self.assertEqual(began, self.kept(), "the wait keeps when it began")
            self.signals()
            status, said = self.ends(child)
            self.assertEqual(notify.WAKE_STATUS, status, said)
            self.assertIn("the signal built came", said)
            self.assertTrue(said.startswith("Valkama notice,"), said)
            self.assertIsNone(self.hook(event="user-prompt-submit"), "the wake told it already")

    def test_what_was_told_before_the_schema_grew_is_not_told_again(self) -> None:
        self.waits_for()
        self.says("Read already")
        self.assertIn("Read already", self.hook() or "")
        self.pin(self.release("one", NOW))
        child = self.start()
        self.watching()
        self.pin(self.release("two", NEXT))
        self.raise_schema()
        self.runs("one", "two")
        self.signals()
        status, said = self.ends(child)
        self.assertEqual(notify.WAKE_STATUS, status, said)
        self.assertNotIn("Read already", said)

    def test_two_raises_leave_two_processes_and_the_wake(self) -> None:
        self.waits_for()
        self.pin(self.release("one", NOW))
        child = self.start()
        self.watching()
        for name, schema in (("two", NEXT), ("three", NEXT + 1)):
            self.pin(self.release(name, schema))
            self.raise_schema(schema)
            self.until(lambda name=name: name in self.started.read_text(), f"{name} did not start")
        self.runs("one", "two", "three")
        self.signals()
        self.assertEqual(notify.WAKE_STATUS, self.ends(child)[0])

    def test_the_end_of_the_session_ends_the_wait_in_the_next_release_too(self) -> None:
        self.waits_for()
        self.pin(self.release("one", NOW))
        child = self.start()
        self.watching()
        self.pin(self.release("two", NEXT))
        self.raise_schema()
        self.runs("one", "two")
        with mock.patch.object(store_shape, "SCHEMA_VERSION", NEXT):
            notify.session_ended({"session_id": SESSION}, self.environ)
        self.assertEqual((0, ""), self.ends(child))

    def test_the_next_releases_watcher_leaves_with_the_process_it_answers_for(self) -> None:
        # Claude Code ends the process it started at its timeout; a wake written by the one
        # left behind would reach nobody and mark the news as told.
        self.waits_for()
        self.pin(self.release("one", NOW))
        child = self.start()
        self.watching()
        self.pin(self.release("two", NEXT))
        self.raise_schema()
        self.runs("one", "two")
        lock = os.path.join(self.state(), SESSION + ".watch")

        def free() -> bool:
            held = notify._Lock(lock)
            try:
                return held.take(1)
            finally:
                held.close()

        self.until(lambda: not free(), "the next release's watcher took no lock")
        child.kill()
        self.until(free, "the next release's watcher outlived its client's hook")
        self.signals()
        with mock.patch.object(store_shape, "SCHEMA_VERSION", NEXT):
            self.assertIn("the signal built came", self.hook(event="user-prompt-submit") or "")

    def test_a_wait_begun_between_the_install_and_the_migration_sees_the_store_come(self) -> None:
        self.waits_for()
        self.pin(self.release("two", NEXT))
        child = self.start()
        self.runs("two")
        time.sleep(0.5)
        self.assertIsNone(child.poll(), "it left a store that is about to be its own")
        self.raise_schema()
        self.signals()
        status, said = self.ends(child)
        self.assertEqual(notify.WAKE_STATUS, status, said)
        self.assertIn("the signal built came", said)


class StrandedTests(Releases):
    def test_where_no_release_goes_on_a_waiting_session_is_told(self) -> None:
        cases = {
            "a checkout's own run": (None, True),
            "a release that fails": ("raise SystemExit(7)", False),
        }
        for number, (case, (first, checkout)) in enumerate(cases.items()):
            with self.subTest(case=case):
                self.raise_schema(NOW)
                self.waits_for(f"never-{number}")
                old = self.release(f"old-{number}", NOW)
                self.pin(old)
                child = self.start(old if checkout else None)
                time.sleep(2)
                self.assertIsNone(child.poll())
                if first is not None:
                    self.pin(self.release("broken", NEXT, first=first))
                self.raise_schema()
                status, said = self.ends(child)
                self.assertEqual(notify.WAKE_STATUS, status, said)
                self.assertIn("Valkama was updated", said)

    def test_a_session_that_waits_for_nothing_is_not_woken_about_it(self) -> None:
        old = self.release("old", NOW)
        child = self.start(old)
        time.sleep(1.5)
        self.assertIsNone(child.poll())
        self.raise_schema()
        self.assertEqual((0, ""), self.ends(child))


class LifeTests(Harness):
    """How long a watcher waits, in this process, with the clock moved instead of waited for."""

    def setUp(self) -> None:
        super().setUp()
        self.claim_with_a_step_for_the_subagent()
        self.assertIsNone(self.hook(event="stop"))
        self.key = marks.recipient_key(SESSION, None)
        self.now = time.time()
        self.enterContext(mock.patch.object(notify.time, "time", lambda: self.now))
        self.pauses = 0

    def run_for(self, seconds: float) -> int | None:
        """The watcher's status, or None where it still waited after `seconds`."""

        class StillWaitingError(Exception):
            pass

        end = self.now + seconds

        def sleep(_pause: float) -> None:
            if self.now >= end:
                raise StillWaitingError
            self.now += 3600

        with mock.patch.object(notify.time, "sleep", sleep):
            try:
                return notify.watch(
                    {"session_id": SESSION, "hook_event_name": "Stop"}, self.environ
                )
            except StillWaitingError:
                return None

    def test_a_day_ends_the_wait_unless_a_condition_is_still_to_come(self) -> None:
        self.assertEqual(0, self.run_for(3 * wake_state.DAY))
        kept = wake_state.read(self.state(), self.key)
        assert kept is not None
        self.assertEqual(wake_state.LEFT, kept[2])

        self.agent(
            "apply_work_item_changes",
            id=self.ref,
            watch={"on": "signal", "signal": "x", "expires_days": 30},
        )
        self.assertIsNone(self.run_for(20 * wake_state.DAY))

    def test_a_long_wait_keeps_its_files_from_the_tidying_of_ended_sessions(self) -> None:
        self.agent("apply_work_item_changes", id=self.ref, watch={"on": "signal", "signal": "x"})
        self.assertIsNone(self.run_for(3 * wake_state.DAY))
        for suffix in (".watch", wake_state.SUFFIX):
            os.utime(os.path.join(self.state(), self.key + suffix), (self.now, self.now))
        notify.session_ended({"session_id": "another"}, self.environ)
        self.assertTrue(os.path.exists(wake_state.path(self.state(), self.key)))

    def test_a_new_turn_takes_the_place_of_an_old_watcher_and_not_of_a_young_one(self) -> None:
        os.makedirs(self.state(), exist_ok=True)
        for age, asked in ((60, False), (wake_state.RENEW_SECONDS + 60, True)):
            with self.subTest(age=age):
                held = notify._Lock(os.path.join(self.state(), self.key + ".watch"))
                self.assertTrue(held.take(1))
                wake_state.write(
                    self.state(), self.key, self.now - age, wake_state.DAY, wake_state.WAITS
                )
                renew = os.path.join(self.state(), self.key + ".renew")
                seen: list[str] = []

                def sleep(_pause: float, held=held, renew=renew, seen=seen) -> None:
                    # The old watcher sees the request at its next look and lets go.
                    if os.path.exists(renew):
                        seen.append(renew)
                        held.close()

                own = notify._Lock(os.path.join(self.state(), self.key + ".watch"))
                try:
                    with mock.patch.object(notify.time, "sleep", sleep):
                        self.assertEqual(asked, notify._renewed(own, self.state(), self.key))
                finally:
                    own.close()
                    held.close()
                    notify._remove(renew)
                self.assertEqual(asked, bool(seen))

    def test_a_watcher_asked_for_its_place_leaves(self) -> None:
        def sleep(_pause: float) -> None:
            Path(self.state(), self.key + ".renew").touch()
            os.utime(Path(self.state(), self.key + ".renew"), (self.now + 5, self.now + 5))

        with mock.patch.object(notify.time, "sleep", sleep):
            self.assertEqual(0, notify.watch({"session_id": SESSION}, self.environ))


class RegisteredLimitTests(Harness):
    def limit(self, hooks: object, event: str = "Stop") -> int:
        settings = Path(self.home) / ".claude" / "settings.json"
        settings.parent.mkdir(exist_ok=True)
        settings.write_text(json.dumps({"hooks": hooks}), encoding="utf-8")
        return wake_state.registered_limit(event, {})

    def test_it_is_the_timeout_the_clients_settings_name(self) -> None:
        watch = {"type": "command", "command": '"C:/a b/valkama.cmd" hook claude watch'}
        parts = {"command": "python", "args": ["valkama-launcher.py", "hook", "claude", "watch"]}
        other = {"command": "valkama hook claude stop", "timeout": 5}
        cases = (
            ([{"hooks": [other, {**watch, "timeout": 2073600}]}], 2073600),
            ([{"hooks": [{**parts, "timeout": 86400}]}], 86400),
            ([{"hooks": [watch]}], 600),
            ([{"hooks": [{**watch, "timeout": 9_999_999}]}], wake_state.LONGEST),
            ([{"hooks": [other]}], wake_state.DAY),
            ("damaged", wake_state.DAY),
        )
        for groups, seconds in cases:
            with self.subTest(groups=groups):
                self.assertEqual(seconds, self.limit({"Stop": groups}))
        self.assertEqual(30, self.limit({"UserPromptSubmit": [{"hooks": [watch]}]},
                                        "UserPromptSubmit"))  # fmt: skip

    def test_the_longest_outlives_no_timer_and_the_names_agree_with_the_launcher(self) -> None:
        self.assertLess(wake_state.LONGEST * 1000, 2**31)
        self.assertEqual(launcher.LAUNCHER_ENV, handover.LAUNCHER_ENVIRONMENT)
        self.assertEqual(launcher.SHIM_NAME, handover.SHIM_NAME)

    def test_codex_waits_past_the_longest_watch(self) -> None:
        from server.hooks import codex_wake

        self.assertGreater(codex_wake.CONDITION_SECONDS, watches.MOST_DAYS * 86400)
