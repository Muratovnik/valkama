"""What the doctor says, and whether it is worth acting on.

Every check here exists because the failure it names has actually happened, so
these cases are mostly about the shape of the answer rather than the plumbing: a
status a script can branch on, and a fix a person can follow without reading
source.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import pathlib
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import (
    cli,
    file_compression,
    processes,
    runner,
    snapshot_readings,
    store,
    store_backups,
    store_lock,
    transcripts,
)
from server.executions import service as execution_service
from server.hooks import pairs, spool
from server.ops import configuration, doctor, git_hook, setup, toast
from server.planning import service as planning
from server.projects import project_registry, registry_owner
from server.store_identity import metadata as store_metadata
from server.store_identity.refs import planning_space_entity
from tests import SUITE_STORE, schema25


def checks_of(report: dict) -> list[dict]:
    """Every check in the report, in level order.

    The report answers in levels, so a test that wants all of them flattens
    rather than reading a second flat copy that could disagree with the first.
    """

    return [check for level in report["levels"] for check in level["checks"]]


def isolate_home(test: unittest.TestCase) -> pathlib.Path:
    """A throwaway home, so the doctor's skill check reads no real client or launcher.

    The doctor compares each client's copy of the skill with the release the
    launcher pins; without this it would read the user's own skill directories
    and launcher manifest.
    """

    directory = tempfile.TemporaryDirectory()
    test.addCleanup(directory.cleanup)
    root = pathlib.Path(directory.name)
    patch = mock.patch.dict(
        os.environ,
        {
            "HOME": str(root),
            "USERPROFILE": str(root),
            "LOCALAPPDATA": str(root / "local"),
            "XDG_BIN_HOME": str(root / "bin"),
            "CLAUDE_CONFIG_DIR": str(root / ".claude"),
            "CODEX_HOME": str(root / ".codex"),
        },
    )
    patch.start()
    test.addCleanup(patch.stop)
    return root


class DoctorAlertsLineTests(unittest.TestCase):
    """One line that reads the disk and the registry and nothing more."""

    def line(
        self,
        *,
        shortcut: bool = True,
        helper: bool = True,
        app: str | None = r"C:\work\Valkama.exe",
        switched_off: bool = False,
    ) -> list[dict]:
        environment = dict(os.environ)
        environment.pop(toast.SWITCH, None)
        if switched_off:
            environment[toast.SWITCH] = "1"
        with (
            mock.patch.dict(os.environ, environment, clear=True),
            mock.patch.object(doctor.sys, "platform", "win32"),
            mock.patch.object(toast, "shortcut_found", return_value=shortcut),
            mock.patch.object(toast, "buildable", return_value=helper),
            mock.patch.object(doctor.desktop_app, "installed_path", return_value=app),
            mock.patch.object(toast, "check", side_effect=AssertionError("asked Windows")),
            mock.patch.object(toast, "helper", side_effect=AssertionError("compiled")),
            mock.patch.object(toast, "show", side_effect=AssertionError("showed a toast")),
            mock.patch.object(
                doctor.alert_readiness.launcher,
                "autostart_status",
                return_value={"state": "disabled", "port": 8642},
            ),
        ):
            return doctor._alerts_check()

    def test_a_machine_that_can_alert_says_so_and_names_autostart(self) -> None:
        [check] = self.line()
        self.assertEqual("ok", check["status"])
        self.assertEqual("alerts-ready", check["presentation"]["code"])
        self.assertEqual("disabled", check["presentation"]["parameters"]["autostart"])
        for word in ("shortcut", "helper", "login"):
            self.assertIn(word, check["detail"])

    def test_a_shortcut_missing_beside_an_installed_app_is_a_warning_with_a_fix(self) -> None:
        # Windows drops the toast without an error, so nothing else would ever say.
        [check] = self.line(shortcut=False)
        self.assertEqual(
            ("warn", "alerts-no-shortcut"), (check["status"], check["presentation"]["code"])
        )
        self.assertTrue(check["fix"])

    def test_no_desktop_app_is_a_choice_rather_than_a_fault(self) -> None:
        # Not set up rather than passed: nothing was checked that could fail.
        [check] = self.line(shortcut=False, app=None)
        self.assertEqual(
            ("off", "alerts-no-desktop"), (check["status"], check["presentation"]["code"])
        )

    def test_a_helper_that_cannot_be_built_is_a_warning_with_a_fix(self) -> None:
        [check] = self.line(helper=False)
        self.assertEqual(
            ("warn", "alerts-no-helper"), (check["status"], check["presentation"]["code"])
        )
        self.assertTrue(check["fix"])

    def test_the_switch_is_named(self) -> None:
        [check] = self.line(switched_off=True)
        self.assertEqual(
            ("off", "alerts-switched-off"), (check["status"], check["presentation"]["code"])
        )
        self.assertIn(toast.SWITCH, check["detail"])

    def test_elsewhere_there_is_no_line(self) -> None:
        with mock.patch.object(doctor.sys, "platform", "linux"):
            self.assertEqual([], doctor._alerts_check())


class DoctorShapeTests(unittest.TestCase):
    def setUp(self) -> None:
        isolate_home(self)

    def test_long_readings_fit_the_same_bounds_as_the_browser_in_utf16_units(self) -> None:
        text = "😀" * 3200
        check = doctor._check(
            "reading",
            text,
            "warn",
            text,
            text,
            presentation_code="usage-reading-failed",
            parameters={"refused": text, "clients": [{"version": text}] * 40},
        )

        def units(value: str) -> int:
            return len(value.encode("utf-16-le")) // 2

        self.assertLessEqual(units(check["title"]), 160)
        self.assertLessEqual(units(check["detail"]), 4096)
        self.assertLessEqual(units(check["fix"]), 4096)
        values = check["presentation"]["parameters"]
        self.assertLessEqual(units(values["refused"]), 2048)
        self.assertEqual(32, len(values["clients"]))
        self.assertLessEqual(units(values["clients"][0]["version"]), 2048)

    def test_every_check_has_a_stable_ui_presentation(self) -> None:
        report = doctor.diagnose(probe=False)
        self.assertTrue(report["checked_at"].endswith("Z"))
        for check in checks_of(report):
            with self.subTest(check=check["id"]):
                self.assertTrue(check["presentation"]["code"])
                self.assertIsInstance(check["presentation"]["parameters"], dict)

    def test_every_check_that_is_not_ok_says_what_to_do(self) -> None:
        # §19.4: an actionable fix, not only a red status. A check that cannot
        # say what to do makes somebody read source at the worst moment.
        report = doctor.diagnose(probe=False)
        for check in checks_of(report):
            with self.subTest(check=check["id"]):
                self.assertIn(check["status"], doctor.STATUSES)
                self.assertTrue(check["detail"], check["id"])
                if check["status"] in ("fail", "warn"):
                    self.assertTrue(check["fix"], f"{check['id']} has no fix")

    def test_the_whole_installation_is_judged_by_its_worst_check(self) -> None:
        # Nine greens and one failure is a failure, not 90%.
        report = doctor.diagnose(probe=False)
        worst = (
            "fail"
            if report["summary"]["fail"]
            else "warn"
            if report["summary"]["warn"]
            else "unknown"
            if report["summary"]["unknown"]
            else "ok"
        )
        self.assertEqual(worst, report["status"])

    def test_the_rendering_puts_the_worst_first_inside_a_level(self) -> None:
        rendered = doctor.render(
            {
                "status": "fail",
                "levels": [
                    {
                        "id": "installation",
                        "title": "Installation",
                        "status": "fail",
                        "checks": [
                            {"id": "a", "title": "Fine", "status": "ok", "detail": "d", "fix": ""},
                            {
                                "id": "b",
                                "title": "Broken",
                                "status": "fail",
                                "detail": "d",
                                "fix": "do it",
                            },
                        ],
                    }
                ],
            }
        )
        self.assertLess(rendered.index("Broken"), rendered.index("Fine"))
        self.assertIn("fix: do it", rendered)

    def test_the_levels_keep_their_order_even_when_the_last_one_is_the_red_one(self) -> None:
        """Worst-first is right inside a level and wrong across them.

        The order is causal: a store that cannot be opened makes every
        capability underneath it unknowable. Sorting the levels by severity
        would put the symptom above the cause and invite somebody to start at
        the end.
        """

        rendered = doctor.render(
            {
                "status": "fail",
                "levels": [
                    {"id": "installation", "title": "Installation", "status": "ok", "checks": []},
                    {
                        "id": "connections",
                        "title": "Connections",
                        "status": "fail",
                        "checks": [
                            {
                                "id": "c",
                                "title": "Adapter",
                                "status": "fail",
                                "detail": "d",
                                "fix": "f",
                            }
                        ],
                    },
                ],
            }
        )
        self.assertLess(rendered.index("Installation"), rendered.index("Connections"))

    def test_every_check_belongs_to_exactly_one_level(self) -> None:
        # A group no level names would not appear at all, and a diagnostic that
        # silently stops asking a question looks like one that asked and passed.
        report = doctor.diagnose(probe=False)
        self.assertEqual(
            [identifier for identifier, _, _ in doctor.LEVELS],
            [level["id"] for level in report["levels"]],
        )
        every = checks_of(report)
        self.assertEqual(len(every), len({id(check) for check in every}))
        self.assertEqual(len(every), sum(report["summary"].values()))

    def test_the_summary_counts_every_status_and_nothing_else(self) -> None:
        # The browser checks each key against the checks, so a status the server
        # can give and the summary leaves out makes the whole report invalid.
        report = doctor.diagnose(probe=False)
        self.assertEqual({"ok", "off", "warn", "fail", "unknown"}, set(report["summary"]))
        for status, count in report["summary"].items():
            with self.subTest(status=status):
                self.assertEqual(
                    count, sum(1 for check in checks_of(report) if check["status"] == status)
                )

    def test_a_level_is_judged_by_its_worst_check_and_an_empty_one_answers_nothing(self) -> None:
        self.assertEqual("ok", doctor.worst_of([{"status": "ok"}, {"status": "ok"}]))
        self.assertEqual("warn", doctor.worst_of([{"status": "ok"}, {"status": "warn"}]))
        self.assertEqual("fail", doctor.worst_of([{"status": "warn"}, {"status": "fail"}]))
        # Nothing was asked, so nothing passed.
        self.assertEqual("unknown", doctor.worst_of([]))

    def test_something_not_set_up_never_lowers_the_verdict(self) -> None:
        self.assertEqual("ok", doctor.worst_of([{"status": "ok"}, {"status": "off"}]))
        self.assertEqual("warn", doctor.worst_of([{"status": "off"}, {"status": "warn"}]))
        self.assertEqual("unknown", doctor.worst_of([{"status": "off"}, {"status": "unknown"}]))
        # A level of optional things none of which is set up passed nothing either.
        self.assertEqual("off", doctor.worst_of([{"status": "off"}, {"status": "off"}]))

    def test_the_rendering_names_what_is_not_set_up_on_one_line_without_a_fix(self) -> None:
        def check(identifier: str, title: str, status: str, fix: str = "") -> dict:
            return {"id": identifier, "title": title, "status": status, "detail": "d", "fix": fix}

        rendered = doctor.render(
            {
                "status": "ok",
                "levels": [
                    {
                        "id": "connections",
                        "title": "Connections",
                        "status": "ok",
                        "checks": [
                            check("a", "Claude journal", "off", "point it at a folder"),
                            check("b", "Git", "ok"),
                            check("c", "Codex journal", "off", "point it at a folder"),
                        ],
                    }
                ],
                "facts": [
                    {
                        "id": "hook-delivery",
                        "title": "Spooled hook events",
                        "detail": "3 hook event(s) in the last 14 days",
                    }
                ],
            }
        )
        self.assertIn("    not set up: Claude journal; Codex journal", rendered)
        self.assertNotIn("point it at a folder", rendered)
        self.assertNotIn("[off", rendered)
        self.assertLess(rendered.index("Git"), rendered.index("not set up:"))
        self.assertIn("Spooled hook events: 3 hook event(s) in the last 14 days", rendered)

    def test_a_group_that_cannot_run_is_unknown_and_named_by_its_id(self) -> None:
        # The check failed, not the installation; and the page translates the
        # group from its id rather than showing the English title in Russian.
        def broken() -> list[dict]:
            raise OSError("disk went away")

        [check] = doctor._guarded("store", "Store", broken)
        self.assertEqual(
            ("unknown", "check-failed", {"group": "store"}),
            (check["status"], check["presentation"]["code"], check["presentation"]["parameters"]),
        )
        self.assertIn("OSError: disk went away", check["detail"])
        self.assertTrue(check["fix"])


class DoctorListenerTests(unittest.TestCase):
    """The check that would have caught a stale listener twice over."""

    def test_listener_identity_always_comes_directly_from_loopback(self) -> None:
        from http.server import BaseHTTPRequestHandler, HTTPServer
        from threading import Thread

        class Listener(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"path": self.path}).encode())

            def log_message(self, *_args) -> None:
                pass

        with HTTPServer(("127.0.0.1", 0), Listener) as listener:
            port = listener.server_port
            proxy = f"http://127.0.0.1:{port}"
            worker = Thread(target=listener.serve_forever, args=(0.02,))
            worker.start()
            try:
                # A proxy receives an absolute URL even when it shares the listener's port.
                with (
                    mock.patch.dict(os.environ, {"HTTP_PROXY": proxy, "http_proxy": proxy}),
                    mock.patch("urllib.request.proxy_bypass", return_value=False),
                ):
                    self.assertEqual(
                        {"path": "/api/runtime"}, doctor._read_listener_identity(port, 2)
                    )
            finally:
                listener.shutdown()
                worker.join()

    def test_a_listener_serving_another_build_is_a_failure_with_a_fix(self) -> None:
        with mock.patch.object(
            doctor, "_read_listener_identity", return_value={"identity": "another-build"}
        ):
            check = doctor._listener_check(8642, {"identity": "this-checkout"})
        self.assertEqual("fail", check["status"])
        # The consequence is what makes it worth acting on: a green screenshot
        # against a stale listener proves the bundle the build replaced.
        self.assertIn("replaced", check["fix"])

    def test_the_same_build_served_from_an_installed_release_passes(self) -> None:
        def runtime(root: str, backend: str) -> dict[str, object]:
            return {
                "identity": f"{root}-{backend}",
                "backend": {"root": root, "sha256": backend},
                "static": {"root": root, "sha256": "ui"},
            }

        checkout = runtime("checkout", "code")
        for served, status in (
            (runtime("release", "code"), "ok"),
            (runtime("release", "older"), "fail"),
        ):
            with (
                self.subTest(served=served),
                mock.patch.object(doctor, "_read_listener_identity", return_value=served),
            ):
                self.assertEqual(status, doctor._listener_check(8642, checkout)["status"])

    def test_nothing_listening_is_a_warning_naming_the_command(self) -> None:
        with mock.patch.object(doctor, "_read_listener_identity", side_effect=OSError("refused")):
            check = doctor._listener_check(8642, {"identity": "this-checkout"})
        self.assertEqual("warn", check["status"])
        self.assertIn("serve --port 8642", check["fix"])

    def test_a_matching_identity_passes(self) -> None:
        with mock.patch.object(
            doctor, "_read_listener_identity", return_value={"identity": "this-checkout"}
        ):
            check = doctor._listener_check(8642, {"identity": "this-checkout"})
        self.assertEqual("ok", check["status"])


class DoctorDriverTests(unittest.TestCase):
    def test_a_driver_line_names_its_client_as_people_know_it(self) -> None:
        # The id stays for commands; the browser shows the title, never `claude`.
        def binary(client: str) -> str:
            if client == "claude":
                return "/opt/agents/claude"
            raise runner.LaunchError(f"{client} is not on PATH")

        with mock.patch.object(runner, "client_binary", side_effect=binary):
            checks = {check["id"]: check for check in doctor._driver_checks()}
        found, missing = checks["driver-claude"], checks["driver-codex"]
        self.assertEqual(
            ("ok", {"client": "claude", "title": "Claude Code", "path": "/opt/agents/claude"}),
            (found["status"], found["presentation"]["parameters"]),
        )
        # Launching from a card is optional, so a client nobody installed is not
        # set up rather than a warning; how to set it up stays in the fix.
        self.assertEqual(
            ("off", "driver-missing", "codex", "Codex"),
            (
                missing["status"],
                missing["presentation"]["code"],
                missing["presentation"]["parameters"]["client"],
                missing["presentation"]["parameters"]["title"],
            ),
        )
        self.assertIn("VALKAMA_CODEX_BIN", missing["fix"])


class DoctorBackupTests(unittest.TestCase):
    """D9: no recovery point is normal until the first schema change makes one."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.path = os.path.join(self._dir.name, "test.sqlite3")
        os.environ["VALKAMA_DB"] = self.path
        self.addCleanup(lambda: os.environ.__setitem__("VALKAMA_DB", SUITE_STORE))
        self.backups = os.path.join(self._dir.name, "backups")

    def check(self) -> dict:
        return doctor._backup_check(self.path)

    def test_a_fresh_store_has_none_yet_and_that_is_fine(self) -> None:
        store.connect().close()
        check = self.check()
        self.assertEqual(
            ("ok", "backups-none-yet"), (check["status"], check["presentation"]["code"])
        )
        self.assertFalse(os.path.exists(self.backups))

    def test_a_migrated_store_whose_snapshots_are_gone_is_a_warning(self) -> None:
        schema25.build(self.path)
        report = store.migrate_release_3_1()
        self.assertEqual("migrated", report["status"])
        self.assertEqual("backups-available", self.check()["presentation"]["code"])
        before = pathlib.Path(self._dir.name, "before.sqlite3")
        shutil.copyfile(report["recovery_point"], before)
        shutil.rmtree(self.backups)
        self.assertEqual("backups-missing", self.check()["presentation"]["code"])
        # A restore carries the old generation. An observation in the lock is
        # insufficient to claim this restored file completed the migration.
        shutil.copyfile(before, self.path)
        self.assertEqual("backups-history-unknown", self.check()["presentation"]["code"])

    def test_an_unchanged_snapshot_is_read_whole_once_a_day(self) -> None:
        schema25.build(self.path)
        point = pathlib.Path(store.migrate_release_3_1()["recovery_point"])
        reading = store_backups.integrity_check
        with (
            mock.patch.object(store_backups, "integrity_check", side_effect=reading) as read,
            mock.patch.object(snapshot_readings.time, "time", return_value=1000.0) as clock,
        ):
            for _ in range(3):
                self.assertEqual("backups-available", self.check()["presentation"]["code"])
            self.assertEqual(1, read.call_count)
            clock.return_value += 24 * 60 * 60
            self.assertEqual("backups-available", self.check()["presentation"]["code"])
            self.assertEqual(2, read.call_count)
            # A changed file is read again, and one found damaged at every report.
            os.utime(point, ns=(0, point.stat().st_mtime_ns + 1_000_000_000))
            read.side_effect = RuntimeError("snapshot integrity check failed")
            for _ in range(2):
                self.assertEqual("backups-unreadable", self.check()["presentation"]["code"])
            self.assertEqual(4, read.call_count)

    def test_the_listener_answers_while_a_snapshot_is_read_and_keeps_when_it_was(self) -> None:
        schema25.build(self.path)
        point = pathlib.Path(store.migrate_release_3_1()["recovery_point"])
        reading, go_on = threading.Event(), threading.Event()
        whole = store_backups.integrity_check

        def report() -> dict:
            return doctor._backup_check(self.path, wait=False)

        def finish() -> None:
            go_on.set()
            for thread in threading.enumerate():
                if thread.name == "valkama-snapshot-reading":
                    thread.join(10)

        def slow(conn: sqlite3.Connection, *, source: str) -> None:
            reading.set()
            go_on.wait(10)
            whole(conn, source=source)

        self.addCleanup(finish)
        with mock.patch.object(store_backups, "integrity_check", side_effect=slow) as read:
            for _ in range(2):
                self.assertEqual("backups-reading", report()["presentation"]["code"])
            self.assertTrue(reading.wait(5))
            finish()
            found = report()["presentation"]
            self.assertEqual("backups-available", found["code"])
            self.assertEqual(1, read.call_count)
            # The next listener knows nothing but what the first one kept.
            snapshot_readings._known.clear()
            self.assertEqual(found, report()["presentation"])
            self.assertEqual(1, read.call_count)
            # A day later it still answers at once, with that reading, and reads again.
            kept = pathlib.Path(self.backups, snapshot_readings.FILE)
            size, changed, read_at = json.loads(kept.read_bytes())[point.name]
            old = {point.name: [size, changed, read_at - 2 * 24 * 60 * 60]}
            kept.write_text(json.dumps(old), encoding="utf-8")
            snapshot_readings._known.clear()
            before = report()["presentation"]
            self.assertEqual("backups-available", before["code"])
            self.assertLess(before["parameters"]["read_at"], found["parameters"]["read_at"])
            finish()
            self.assertEqual(2, read.call_count)
            # Damage found in the background is said by the reports that follow.
            os.utime(point, ns=(0, point.stat().st_mtime_ns + 1_000_000_000))
            read.side_effect = RuntimeError("snapshot integrity check failed")
            self.assertEqual("backups-reading", report()["presentation"]["code"])
            finish()
            self.assertEqual("backups-unreadable", report()["presentation"]["code"])
            finish()

    def test_a_quarantined_copy_is_not_a_recovery_point(self) -> None:
        schema25.build(self.path)
        report = store.migrate_release_3_1()
        point = pathlib.Path(report["recovery_point"])
        point.rename(str(point) + ".unverified")
        self.assertEqual("backups-missing", self.check()["presentation"]["code"])

    def test_daily_recovery_points_are_separate_from_pre_migration_snapshots(self) -> None:
        store.connect().close()
        folder = pathlib.Path(self.backups, "daily", "test.sqlite3")
        folder.mkdir(parents=True)
        (folder / "valkama-daily-test.sqlite3").write_bytes(b"daily fixture")
        self.assertEqual("backups-none-yet", self.check()["presentation"]["code"])

    def test_no_lock_replaced_lock_and_partial_record_claim_no_history(self) -> None:
        store.connect().close()
        marker = pathlib.Path(self.path + ".migration.lock")
        original = marker.read_bytes()
        marker.unlink()
        self.assertEqual("backups-history-unknown", self.check()["presentation"]["code"])
        self.assertFalse(marker.exists())
        for data in (
            b"0",
            original[:-4],
            b"x" + original[1:],
            original + b"extra",
            original.replace(b"created", b"unrelated"),
        ):
            marker.write_bytes(data)
            self.assertEqual("backups-history-unknown", self.check()["presentation"]["code"])
            self.assertEqual(data, marker.read_bytes())

    def test_an_empty_truncated_or_non_sqlite_candidate_is_never_available(self) -> None:
        store.connect().close()
        pathlib.Path(self.backups).mkdir()
        candidate = pathlib.Path(self.backups, "valkama-preschema30-20260101T000000Z.sqlite3")
        with open(self.path, "rb") as data:
            truncated = data.read(512)[:-1]
        for body in (b"", b"bad file" * 100, truncated):
            with self.subTest(length=len(body)):
                candidate.write_bytes(body)
                check = self.check()
                self.assertEqual(
                    ("unknown", "backups-unreadable"),
                    (check["status"], check["presentation"]["code"]),
                )

    def test_record_and_close_errors_do_not_mask_committed_schema_changes(self) -> None:
        opening = store_lock._migration_file

        def failing(path: str, *, writable: bool):
            handle = opening(path, writable=writable)
            if not writable:
                return handle
            wrapped = mock.Mock(wraps=handle)

            def write(data: bytes):
                if data == b"0":
                    return handle.write(data)
                raise OSError("the observation will not fit")

            wrapped.write.side_effect = write

            def close() -> None:
                handle.close()
                raise OSError("delayed status write failed")

            wrapped.close.side_effect = close
            return wrapped

        schema25.build(self.path)
        with mock.patch.object(store_lock, "_migration_file", side_effect=failing):
            self.assertEqual("migrated", store.migrate_release_3_1()["status"])
        with store.read_only(self.path) as conn:
            self.assertEqual(
                store.STORE_SCHEMA_VERSION, conn.execute("PRAGMA user_version").fetchone()[0]
            )
        self.assertEqual("backups-available", self.check()["presentation"]["code"])

    def test_an_existing_regular_lock_with_its_own_contents_is_preserved(self) -> None:
        marker = pathlib.Path(self.path + ".migration.lock")
        for data in (b"X", b"existing content with a different purpose"):
            marker.write_bytes(data)
            with store_lock.migration_lock(self.path) as handle:
                store_lock.remember_origin(handle, "test-scope", 31, created=True)
            self.assertEqual(data, marker.read_bytes())

    def test_historical_lock_can_be_unwritable_for_the_observation(self) -> None:
        schema25.build(self.path)
        marker = pathlib.Path(self.path + ".migration.lock")
        original = b"unrelated regular file"
        marker.write_bytes(original)
        self.assertEqual("migrated", store.migrate_release_3_1()["status"])
        shutil.rmtree(self.backups)
        self.assertEqual("backups-history-unknown", self.check()["presentation"]["code"])
        self.assertEqual(original, marker.read_bytes())

    def test_a_real_origin_from_another_database_is_not_its_history(self) -> None:
        store.connect().close()
        marker = pathlib.Path(self.path + ".migration.lock")
        other = os.path.join(self._dir.name, "other.sqlite3")
        store.connect(other).close()
        marker.write_bytes(pathlib.Path(other + ".migration.lock").read_bytes())
        self.assertEqual("backups-history-unknown", self.check()["presentation"]["code"])
        self.assertEqual(marker.read_bytes(), pathlib.Path(other + ".migration.lock").read_bytes())

    def test_links_cannot_be_read_as_the_store_lock_or_changed_during_open(self) -> None:
        store.connect().close()
        marker = pathlib.Path(self.path + ".migration.lock")
        other = pathlib.Path(self._dir.name, "other")
        marker.rename(other)
        original = other.read_bytes()
        for link in (os.link, os.symlink):
            with self.subTest(link=link.__name__):
                try:
                    link(other, marker)
                except (NotImplementedError, OSError) as exc:
                    self.skipTest(f"{link.__name__} unavailable here: {exc}")
                try:
                    self.assertEqual(
                        "backups-history-unknown", self.check()["presentation"]["code"]
                    )
                    with self.assertRaises(OSError), store_lock.migration_lock(self.path):
                        self.fail("a linked file cannot be the migration lock")
                    self.assertEqual(original, other.read_bytes())
                finally:
                    marker.unlink()

    def test_an_unreadable_directory_does_not_claim_there_are_no_snapshots(self) -> None:
        pathlib.Path(self.backups).write_text("a file, not a directory", encoding="utf-8")
        check = self.check()
        self.assertEqual(
            ("unknown", "backups-unreadable"), (check["status"], check["presentation"]["code"])
        )


class DoctorStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        os.environ["VALKAMA_DB"] = os.path.join(self._dir.name, "test.sqlite3")
        self.addCleanup(lambda: os.environ.__setitem__("VALKAMA_DB", SUITE_STORE))
        self.conn = store.connect()
        planning.create_planning_space(self.conn, name="Test", key="TST")
        self.conn.commit()

    def tearDown(self) -> None:
        self.conn.close()

    def test_an_attempt_with_no_end_is_reported_with_what_closes_it(self) -> None:
        record = planning.create_work_item(
            self.conn, space="TST", title="left open", state="ready", acceptance="assignment"
        )
        self.conn.commit()
        execution_service.open_execution(
            self.conn,
            execution_id=execution_service.new_execution_id(),
            work_item_id=str(record["work_item_id"]),
            project_id="test",
            packet={
                "client": "claude",
                "role": "executor",
                "environment": "workdir",
                "expected_effect": "change_required",
            },
        )
        self.conn.commit()

        check = doctor._open_execution_check()
        self.assertEqual("warn", check["status"])
        self.assertIn("1 attempt", check["detail"])
        self.assertIn("closes attempts", check["fix"])

    def test_a_store_with_no_open_attempt_passes(self) -> None:
        self.assertEqual("ok", doctor._open_execution_check()["status"])

    def open_attempt(self, title: str) -> str:
        record = planning.create_work_item(
            self.conn, space="TST", title=title, state="ready", acceptance="assignment"
        )
        execution_id = execution_service.new_execution_id()
        execution_service.open_execution(
            self.conn,
            execution_id=execution_id,
            work_item_id=str(record["work_item_id"]),
            project_id="test",
            packet={
                "client": "codex",
                "role": "executor",
                "environment": "workdir",
                "expected_effect": "change_required",
            },
        )
        self.conn.commit()
        return execution_id

    def test_an_attempt_this_process_is_running_is_not_left_open(self) -> None:
        # The server closes orphans only when it starts, so every attempt it is
        # running right now also has no end. Only the runner knows which is which.
        live = self.open_attempt("running now")

        class LiveRunner:
            def running(self) -> list[dict]:
                return [{"execution_id": live, "running": True}]

        with mock.patch.object(runner, "RUNNER", LiveRunner()):
            self.assertEqual("ok", doctor._open_execution_check()["status"])
            self.open_attempt("left by a previous process")
            check = doctor._open_execution_check()
        self.assertEqual(
            ("warn", 1), (check["status"], check["presentation"]["parameters"]["count"])
        )

    def report_from_the_terminal(self, *, listener: str, served: object) -> dict:
        """`valkama doctor` as the terminal runs it: its own process, its own empty runner.

        The listener is the only process that runs attempts, so only it can say
        which open rows it holds; `served` stands for what its `/api/doctor` answers.
        """

        isolate_home(self)
        asked: list[int] = []

        def read_report(port: int, _timeout: float) -> object:
            asked.append(port)
            if isinstance(served, Exception):
                raise served
            return served

        listener_check = doctor._check(
            "listener",
            "Listener identity",
            "ok" if listener == "listener-current" else "warn",
            "d",
            "" if listener == "listener-current" else "f",
            presentation_code=listener,
        )
        with (
            mock.patch.object(doctor, "_listener_check", return_value=listener_check),
            mock.patch.object(doctor, "_read_listener_report", side_effect=read_report),
        ):
            report = doctor.diagnose(port=8673, probe=True)
        self.asked = asked
        return next(check for check in checks_of(report) if check["id"] == "executions-open")

    def listener_report(self, status: str, code: str) -> dict:
        scope = store_metadata.read_store_metadata(self.conn)["data_scope_id"]
        held = doctor._check(
            "executions-open",
            "Open attempts",
            status,
            "d",
            presentation_code=code,
            parameters={"scope": scope},
        )
        return {"levels": [{"id": "installation", "checks": [held]}]}

    def test_the_terminal_asks_the_listener_about_the_attempts_it_runs(self) -> None:
        # Acceptance 8: the terminal and the page agree. Without asking, the
        # terminal counted the listener's live attempt as left open.
        self.open_attempt("running in the listener")
        check = self.report_from_the_terminal(
            listener="listener-current", served=self.listener_report("ok", "attempts-clear")
        )
        self.assertEqual(("ok", "attempts-clear"), (check["status"], check["presentation"]["code"]))
        self.assertEqual([8673], self.asked)

    def test_with_no_listener_of_this_build_the_count_is_the_terminals_own(self) -> None:
        self.open_attempt("left by a previous process")
        for listener in ("listener-offline", "listener-stale"):
            with self.subTest(listener=listener):
                check = self.report_from_the_terminal(
                    listener=listener, served=self.listener_report("ok", "attempts-clear")
                )
                self.assertEqual("warn", check["status"])
                self.assertEqual([], self.asked)

    def test_a_matched_listener_that_cannot_confirm_ownership_leaves_it_unknown(self) -> None:
        self.open_attempt("left by a previous process")
        foreign = self.listener_report("ok", "attempts-clear")
        foreign["levels"][0]["checks"][0]["presentation"]["parameters"]["scope"] = "another-store"
        served: object
        for served in (OSError("reset"), {"levels": []}, {"levels": "nonsense"}, foreign):
            with self.subTest(served=served):
                check = self.report_from_the_terminal(listener="listener-current", served=served)
                self.assertEqual(
                    ("unknown", "attempts-unreadable"),
                    (check["status"], check["presentation"]["code"]),
                )


class DoctorProjectRootsTests(unittest.TestCase):
    """F4: a check with nothing to look at does not report a pass."""

    def checks(self, listing: dict) -> dict[str, dict]:
        with mock.patch.object(doctor.project_registry, "read_registry", return_value=listing):
            return {check["id"]: check for check in doctor._project_checks()}

    def test_an_unreadable_registry_leaves_nothing_else_to_check(self) -> None:
        checks = self.checks({"status": "unavailable", "projects": [], "reason": "unread"})
        self.assertEqual(["registry"], list(checks))
        self.assertEqual("warn", checks["registry"]["status"])

    def test_a_registry_with_no_project_has_no_roots_to_pass(self) -> None:
        self.assertEqual(["registry"], list(self.checks({"status": "available", "projects": []})))

    def test_a_project_without_a_docs_folder_is_not_set_up_rather_than_a_warning(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        listing = {
            "status": "available",
            "projects": [{"project_id": "alpha", "canonical_root": directory.name}],
        }
        checks = self.checks(listing)
        self.assertEqual(
            {
                "registry": ("ok", "registry-available"),
                "project-roots": ("ok", "project-roots-available"),
                "knowledge-roots": ("off", "knowledge-roots-missing"),
            },
            {
                key: (check["status"], check["presentation"]["code"])
                for key, check in checks.items()
            },
        )
        self.assertTrue(checks["knowledge-roots"]["fix"])


class DoctorProjectTests(unittest.TestCase):
    """The Projects level: the registry's advice and the store each planning binding names."""

    FOREIGN = "9b1c3f0e-6d2a-4e8b-8f57-2c4a1d0e7b93"

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self._dir.cleanup)
        os.environ["VALKAMA_DB"] = os.path.join(self._dir.name, "test.sqlite3")
        self.addCleanup(lambda: os.environ.__setitem__("VALKAMA_DB", SUITE_STORE))
        conn = store.connect()
        try:
            planning.create_planning_space(conn, name="Test", key="TST")
            conn.commit()
            self.main = store_metadata.read_store_metadata(conn)["data_scope_id"]
        finally:
            conn.close()

    def projection(self, bindings: dict[str, tuple[str, str]]) -> bytes:
        projects = []
        for project_id, (scope, key) in bindings.items():
            root = os.path.join(self._dir.name, project_id)
            os.makedirs(root, exist_ok=True)
            binding = planning_space_entity({"data_scope_id": scope, "space_key": key})
            projects.append(
                {
                    "project_id": project_id,
                    "display_name": project_id.title(),
                    "canonical_root": root,
                    "planning_binding": {**binding, "default": True},
                }
            )
        return registry_owner.render_projection(projects)

    def checks_of(self, raw: bytes) -> dict[str, dict]:
        with mock.patch.object(project_registry, "_read_registry_bytes", return_value=raw):
            return {check["id"]: check for check in doctor._project_checks()}

    def test_a_binding_to_a_store_that_is_not_attached_is_named(self) -> None:
        raw = self.projection({"example": (self.main, "EX"), "stray": (self.FOREIGN, "ZZ")})
        found = self.checks_of(raw)["planning-stores"]
        self.assertEqual("warn", found["status"])
        self.assertEqual("planning-stores-foreign", found["presentation"]["code"])
        self.assertIn(f"stray (ZZ in {self.FOREIGN})", found["detail"])
        self.assertIn("valkama projects bind", found["fix"])
        self.assertNotIn("example (", found["detail"])

    def test_bindings_to_the_main_store_pass(self) -> None:
        raw = self.projection({"example": (self.main, "EX")})
        found = self.checks_of(raw)["planning-stores"]
        self.assertEqual("ok", found["status"])
        self.assertEqual("planning-stores-available", found["presentation"]["code"])

    def test_the_registry_advice_names_valkama_projects(self) -> None:
        found = self.checks_of(b"{")["registry"]
        self.assertEqual("warn", found["status"])
        self.assertIn("malformed", found["detail"])
        self.assertIn("valkama projects check", found["fix"])

    def test_before_the_first_project_the_registry_is_a_step_and_not_a_fault(self) -> None:
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": self._dir.name}):
            found = {check["id"]: check for check in doctor._project_checks()}
        self.assertEqual(["registry"], list(found))
        self.assertEqual(
            ("off", "registry-absent"),
            (found["registry"]["status"], found["registry"]["presentation"]["code"]),
        )
        self.assertIn("Create a space", found["registry"]["fix"])


class DoctorHookTests(unittest.TestCase):
    """What has not landed from the hooks, and what the execution tree says about identity."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self._dir.cleanup)
        self.path = os.path.join(self._dir.name, "test.sqlite3")
        os.environ["VALKAMA_DB"] = self.path
        self.addCleanup(lambda: os.environ.__setitem__("VALKAMA_DB", SUITE_STORE))
        self.spool = spool.directory(self.path)

    def by_id(self) -> dict[str, dict]:
        return {check["id"]: check for check in doctor._store_checks()}

    def facts(self) -> dict[str, dict]:
        return {fact["id"]: fact for fact in doctor._event_facts(self.path)}

    def spool_file(self, name: str, body: bytes = b"") -> None:
        os.makedirs(self.spool, exist_ok=True)
        with open(os.path.join(self.spool, name), "wb") as handle:
            handle.write(body)

    def event(self, conn, uid: str, **columns: object) -> None:
        values = {
            "event_uid": uid,
            "kind": "session_start",
            "identity_state": "confirmed",
            "identity_source": "hook",
            **columns,
        }
        conn.execute(
            f"INSERT INTO execution_events({', '.join(values)}) VALUES ({', '.join('?' * len(values))})",
            tuple(values.values()),
        )

    def test_with_no_store_the_spool_is_still_reported(self) -> None:
        self.spool_file("01793000000000000000-x.jsonl")
        checks = self.by_id()
        self.assertEqual("warn", checks["store"]["status"])
        self.assertEqual("warn", checks["hook-spool"]["status"])
        self.assertIn("2026-10-26T", checks["hook-spool"]["detail"])

    def test_pending_and_rejected_files_are_counted(self) -> None:
        conn = store.connect()
        conn.close()
        self.spool_file("01793000000000000000-a.jsonl")
        self.spool_file("01794000000000000000-b.jsonl")
        self.spool_file("01790000000000000000-c.rejected")
        self.spool_file(".01795000000000000000-d.jsonl.tmp")
        checks = self.by_id()
        self.assertEqual(2, checks["hook-spool"]["presentation"]["parameters"]["count"])
        self.assertIn("the oldest from 2026-10-26T", checks["hook-spool"]["detail"])
        self.assertEqual("warn", checks["hook-spool-rejected"]["status"])
        self.assertEqual(1, checks["hook-spool-rejected"]["presentation"]["parameters"]["count"])

    def test_an_empty_spool_and_a_silent_store_say_so(self) -> None:
        conn = store.connect()
        conn.close()
        # A client this user has: one nobody has owes no event.
        client = os.path.join(self._dir.name, "claude")
        os.mkdir(client)
        with mock.patch.dict(os.environ, {"CLAUDE_CONFIG_DIR": client}):
            checks = self.by_id()
        self.assertEqual("ok", checks["hook-spool"]["status"])
        self.assertNotIn("hook-spool-rejected", checks)
        self.assertEqual("unknown", checks["hook-last-event"]["status"])
        # D3: counters are facts, not checks, so they neither pass nor fail.
        self.assertNotIn("planning-write-identity", checks)
        self.assertNotIn("hook-delivery", checks)
        facts = self.facts()
        self.assertIn("no Planning write", facts["planning-write-identity"]["detail"])
        self.assertEqual(
            [], facts["planning-write-identity"]["presentation"]["parameters"]["writes"]
        )

    def test_the_execution_tree_counters(self) -> None:
        conn = store.connect()
        self.addCleanup(conn.close)
        self.event(conn, "1", client="claude", occurred_at="2026-10-31T10:00:00.000Z")
        self.event(
            conn, "2", client="claude", occurred_at="2026-10-31T11:00:00.000Z", delivery="spooled"
        )
        self.event(
            conn, "3", client="codex", occurred_at="2026-10-31T09:00:00.000Z", delivery="spooled"
        )
        self.event(
            conn, "4", client="codex", delivery="spooled", received_at="2020-01-01T00:00:00.000Z"
        )
        for uid, state, source in (
            ("5", "confirmed", "claude-hook"),
            ("6", "confirmed", "claude-hook"),
            ("7", "unconfirmed", "cli"),
        ):
            self.event(
                conn, uid, kind="planning_write", identity_state=state, identity_source=source
            )
        self.event(
            conn,
            "8",
            kind="planning_write",
            identity_state="unconfirmed",
            identity_source="cli",
            received_at="2020-01-01T00:00:00.000Z",
        )
        conn.commit()
        checks = self.by_id()
        facts = self.facts()
        self.assertEqual(
            {"count": 2, "days": 14}, facts["hook-delivery"]["presentation"]["parameters"]
        )
        # Each pair as data, so the page can say the state and the source in
        # words instead of showing `confirmed/claude-hook 2`.
        self.assertEqual(
            {
                "writes": [
                    {"state": "confirmed", "source": "claude-hook", "count": 2},
                    {"state": "unconfirmed", "source": "cli", "count": 1},
                ],
                "days": 14,
                "unclaimed_pairs": 0,
            },
            facts["planning-write-identity"]["presentation"]["parameters"],
        )
        self.assertIn(
            "confirmed/claude-hook 2, unconfirmed/cli 1",
            facts["planning-write-identity"]["detail"],
        )
        self.assertEqual({"id", "title", "detail", "presentation"}, set(facts["hook-delivery"]))
        self.assertEqual(
            [
                {"client": "claude", "title": "Claude Code", "at": "2026-10-31T11:00:00.000Z"},
                {"client": "codex", "title": "Codex", "at": "2026-10-31T09:00:00.000Z"},
            ],
            checks["hook-last-event"]["presentation"]["parameters"]["clients"],
        )
        self.assertIn(
            "claude 2026-10-31T11:00:00.000Z, codex 2026-10-31T09:00:00.000Z",
            checks["hook-last-event"]["detail"],
        )

    def test_a_recent_write_that_found_no_session_names_its_method(self) -> None:
        conn = store.connect()
        self.addCleanup(conn.close)
        for uid, state, source in (
            ("1", "confirmed", "claude-pair"),
            ("2", "confirmed", "codex-meta"),
            ("3", "unconfirmed", "cli"),
            ("4", "confirmed", "browser"),
        ):
            self.event(
                conn, uid, kind="planning_write", identity_state=state, identity_source=source
            )
        conn.commit()
        # Confirmed agents, the command line and the owner's UI are nothing to act on.
        self.assertNotIn("planning-write-identity-fallback", self.by_id())

        for uid, source, client in (
            ("5", "mcp", "claude-code"),
            ("6", "claude-no-pair", "claude"),
            ("7", "mcp", "claude-code"),
        ):
            self.event(
                conn,
                uid,
                client=client,
                kind="planning_write",
                identity_state="unconfirmed",
                identity_source=source,
            )
        # A fallback older than the recent window is history, not the present.
        self.event(
            conn,
            "8",
            kind="planning_write",
            identity_state="unconfirmed",
            identity_source="claude-hook-unverified",
            received_at="2020-01-01T00:00:00.000Z",
        )
        conn.commit()
        check = self.by_id()["planning-write-identity-fallback"]
        self.assertEqual("warn", check["status"])
        parameters = check["presentation"]["parameters"]
        self.assertEqual((3, 24), (parameters["count"], parameters["hours"]))
        self.assertTrue(parameters["at"])
        self.assertEqual([{"client": "Claude Code", "count": 3}], parameters["clients"])
        self.assertIn(
            "found no confirmed session: Claude Code 1 (claude-no-pair), Claude Code 2 (mcp)",
            check["detail"],
        )
        # Each method says what it means: a key sent with no pair, or no key at all.
        self.assertIn("left no pair", check["fix"])
        self.assertIn("stopped sending the key", check["fix"])
        self.assertNotIn("claude-hook-unverified", check["fix"])

    def test_a_write_without_a_session_is_a_fault_only_of_a_client_that_proves_one(self) -> None:
        conn = store.connect()
        self.addCleanup(conn.close)

        def wrote(uid: str, client: str | None, source: str = "mcp") -> dict[str, dict]:
            self.event(
                conn,
                uid,
                client=client,
                kind="planning_write",
                identity_state="unconfirmed",
                identity_source=source,
            )
            conn.commit()
            return self.by_id()

        checks = wrote("1", "tidy-script")
        self.assertNotIn("planning-write-identity-fallback", checks)
        others = checks["planning-write-other-clients"]
        self.assertEqual(("ok", ""), (others["status"], others["fix"]))
        self.assertIn("tidy-script 1 (mcp)", others["detail"])
        self.assertNotIn("stopped sending the key", json.dumps(checks))

        checks = wrote("2", "codex-mcp-client")
        fault = checks["planning-write-identity-fallback"]
        self.assertIn("Codex 1 (mcp)", fault["detail"])
        self.assertIn("Codex sent no `sessionId`", fault["fix"])
        self.assertNotIn("Claude Code", fault["detail"] + fault["fix"])

        checks = wrote("3", None)
        fault = checks["planning-write-identity-fallback"]
        self.assertEqual("warn", fault["status"], "it may be a client that proves a session")
        self.assertIn("a client that gave no name 1 (mcp)", fault["detail"])
        self.assertNotIn("Claude Code", fault["detail"] + fault["fix"])

        checks = wrote("4", "claude-code")
        fault = checks["planning-write-identity-fallback"]
        self.assertIn("Claude Code sent no `claudecode/toolUseId`", fault["fix"])
        self.assertEqual(
            [
                {"client": "", "count": 1},
                {"client": "Claude Code", "count": 1},
                {"client": "Codex", "count": 1},
            ],
            fault["presentation"]["parameters"]["clients"],
        )
        self.assertEqual(
            [{"client": "tidy-script", "count": 1}],
            checks["planning-write-other-clients"]["presentation"]["parameters"]["clients"],
        )

    def test_call_pairs_no_call_took_are_counted(self) -> None:
        store.connect().close()
        now = time.time()
        for name, age in (("toolu_taken_late", 300), ("toolu_just_written", 1)):
            path = pairs.write(self.path, name, b"{}")
            assert path is not None
            os.utime(path, (now - age, now - age))
        check = self.facts()["planning-write-identity"]
        self.assertEqual(1, check["presentation"]["parameters"]["unclaimed_pairs"])
        self.assertIn("1 call pair(s) the Claude Code hook left", check["detail"])

    def test_the_transcript_archive_counts_copies_owed_copies_and_orphans(self) -> None:
        conn = store.connect()
        self.addCleanup(conn.close)
        root = transcripts.directory(self.path)
        os.makedirs(os.path.join(root, "S"))
        with open(os.path.join(root, "S", "main-0123456789abcdef.jsonl"), "wb") as handle:
            handle.write(b"{}\n")
        self.event(
            conn,
            "1",
            kind=transcripts.ARCHIVED,
            identity_source="valkama",
            session_id="S",
            archive_path="S/main-0123456789abcdef.jsonl",
            archive_sha256="x",
        )
        conn.commit()
        check = self.by_id()["transcript-archive"]
        self.assertEqual("ok", check["status"])
        self.assertEqual(
            {
                "archived": 1,
                "bytes": 3,
                "disk_bytes": 3,
                "pending": 0,
                "orphans": 0,
                "lost": 0,
                "path": root,
            },
            check["presentation"]["parameters"],
        )
        with mock.patch.object(file_compression, "size_on_disk", return_value=2):
            self.assertIn("3 bytes (2 on disk)", self.by_id()["transcript-archive"]["detail"])

        self.event(
            conn,
            "2",
            kind="session_end",
            session_id="T",
            transcript_path="C:/client/t.jsonl",
            occurred_at="2020-01-01T00:00:00.000Z",
        )
        with open(os.path.join(root, "S", "main-fedcba9876543210.jsonl"), "wb") as handle:
            handle.write(b"{}\n")
        conn.commit()
        check = self.by_id()["transcript-archive"]
        parameters = check["presentation"]["parameters"]
        self.assertEqual(
            ("warn", 1, 1), (check["status"], parameters["pending"], parameters["orphans"])
        )
        self.assertIn("since 2020-01-01", check["detail"])
        self.assertTrue(check["fix"])

    def test_a_fresh_copy_owed_is_not_a_warning(self) -> None:
        conn = store.connect()
        self.addCleanup(conn.close)
        self.event(
            conn,
            "1",
            kind="session_end",
            session_id="T",
            transcript_path="C:/client/t.jsonl",
            occurred_at=time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
        )
        conn.commit()
        check = self.by_id()["transcript-archive"]
        self.assertEqual(
            ("ok", 1), (check["status"], check["presentation"]["parameters"]["pending"])
        )

    def test_an_unreadable_archive_record_is_unknown(self) -> None:
        made = sqlite3.connect(self.path)
        made.execute("PRAGMA user_version=9")
        made.close()
        self.assertEqual("unknown", doctor._transcript_check(self.path)["status"])

    def test_a_store_without_the_execution_tree_is_unknown_not_a_crash(self) -> None:
        made = sqlite3.connect(self.path)
        made.execute("PRAGMA user_version=9")
        made.close()
        checks = doctor._execution_event_checks(self.path)
        self.assertEqual(["unknown"], [check["status"] for check in checks])
        # The unreadable tree is said once, by the check, not again as empty facts.
        self.assertEqual([], doctor._event_facts(self.path))


class DoctorStatusLineTests(unittest.TestCase):
    """Whether Claude Code's status line feeds the quota: off, silent or working.

    The settings live in a synthetic `CLAUDE_CONFIG_DIR`; the doctor only reads them.
    """

    def setUp(self) -> None:
        self.claude = isolate_home(self) / ".claude"
        self.claude.mkdir()
        self.settings = self.claude / "settings.json"
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)

    def write_settings(self, command: str | None, **extra: object) -> None:
        document: dict[str, object] = dict(extra)
        if command is not None:
            document["statusLine"] = {"type": "command", "command": command, "padding": 2}
        self.settings.write_text(json.dumps(document), encoding="utf-8")

    def check(self) -> dict:
        [only] = [c for c in doctor._quota_source_checks() if c["id"] == "quota-statusline"]
        self.assertIn("WSL", only["detail"])
        self.assertIn("CLAUDE_CONFIG_DIR", only["detail"])
        return only

    def forget_readings(self) -> None:
        conn = store.connect()
        try:
            with conn:
                conn.execute("DELETE FROM quota_samples")
        finally:
            conn.close()

    def reading(self, at: str, source: str = "statusline") -> None:
        from server.quota import samples

        # A session's reading names it; the others name an organization.
        by_session = source in ("statusline", "mod")
        identified = {"session_id" if by_session else "organization": "source-1"}
        conn = store.connect()
        try:
            with conn:
                samples.record(
                    conn,
                    samples.Reading(
                        source,
                        at,
                        (samples.Window("five_hour", 12.0, None),),
                        None,
                        **identified,
                    ),
                )
        finally:
            conn.close()

    def test_without_a_status_line_running_valkama_the_source_is_off(self) -> None:
        for name, setting in (
            ("no settings file", None),
            ("no status line", "absent"),
            ("another status line", "jq -r .model.display_name"),
            ("a command that only resembles it", "myvalkama statusline"),
        ):
            with self.subTest(case=name):
                if setting is None:
                    self.settings.unlink(missing_ok=True)
                else:
                    self.write_settings(None if setting == "absent" else setting)
                found = self.check()
                self.assertEqual(
                    ("off", "quota-statusline-off"),
                    (found["status"], found["presentation"]["code"]),
                )
                self.assertTrue(found["detail"].startswith("off:"))

    def test_registered_without_a_recent_reading_the_source_is_silent(self) -> None:
        self.write_settings(
            "C:/Python/python.exe -I -S D:/Valkama/bin/valkama-launcher.py"
            " statusline --previous=Y2F0"
        )
        for name, at in (("never", None), ("four days ago", time.time() - 4 * 86400)):
            with self.subTest(case=name):
                if at is not None:
                    self.reading(time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(at)))
                found = self.check()
                self.assertEqual(
                    ("warn", "quota-statusline-silent"),
                    (found["status"], found["presentation"]["code"]),
                )
                self.assertIn(
                    "only in terminal sessions, not in the VS Code extension", found["detail"]
                )
                if at is None:
                    # Text, not null: the page refuses a whole report with a null in it.
                    self.assertEqual("", found["presentation"]["parameters"]["last"])

    def test_a_source_another_one_stands_in_for_asks_for_nothing(self) -> None:
        now = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime())
        for source, named in (("mod", "the mod"), ("poll", "the quota poll")):
            self.forget_readings()
            self.reading(now, source)
            for name, command, state in (
                ("not set up", None, ("off", "quota-statusline-off")),
                ("silent", "valkama statusline", ("ok", "quota-statusline-idle")),
            ):
                with self.subTest(case=name, source=source):
                    self.write_settings(command)
                    found = self.check()
                    self.assertEqual(state, (found["status"], found["presentation"]["code"]))
                    self.assertIn(f"The quota arrives from {named}.", found["detail"])

    def test_a_source_that_stopped_feeding_stands_in_for_none(self) -> None:
        self.write_settings("valkama statusline")
        for source, days in (("mod", 4), ("import", 0)):
            with self.subTest(source=source):
                at = time.gmtime(time.time() - days * 86400)
                self.reading(time.strftime("%Y-%m-%dT%H:%M:%S+00:00", at), source)
                found = self.check()
                self.assertEqual(
                    ("warn", "quota-statusline-silent"),
                    (found["status"], found["presentation"]["code"]),
                )

    def test_registered_with_a_recent_reading_the_source_is_working(self) -> None:
        self.write_settings("~/.local/bin/valkama statusline")
        self.reading(time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - 3600)))
        found = self.check()
        self.assertEqual(
            ("ok", "quota-statusline-working"), (found["status"], found["presentation"]["code"])
        )

    def test_unreadable_settings_leave_the_source_unknown(self) -> None:
        self.settings.write_text("{not json", encoding="utf-8")
        found = self.check()
        self.assertEqual(
            ("unknown", "quota-statusline-unreadable"),
            (found["status"], found["presentation"]["code"]),
        )

    def test_the_doctor_only_reads_the_settings(self) -> None:
        self.write_settings("valkama statusline", theme="dark")
        before = (self.settings.read_bytes(), self.settings.stat().st_mtime_ns)
        doctor.diagnose(probe=False)
        self.assertEqual(before, (self.settings.read_bytes(), self.settings.stat().st_mtime_ns))
        self.assertEqual(["settings.json"], sorted(path.name for path in self.claude.iterdir()))


class DoctorModTests(unittest.TestCase):
    """Whether Valkama's Claude Code mod feeds the quota: off, silent or working.

    The client state is a synthetic `CLAUDE_CONFIG_DIR` written in the shapes Claude Code
    keeps: `enabledPlugins` and `env` in `settings.json`, and the install record
    `plugins/installed_plugins.json` (version 2, a list of installs per
    `<plugin>@<marketplace>`). The doctor only reads them.
    """

    KEY = "valkama-quota@valkama"

    def setUp(self) -> None:
        self.home = isolate_home(self)
        self.claude = self.home / ".claude"
        (self.claude / "plugins").mkdir(parents=True)
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)

    def write(
        self, *, enabled: dict | None = None, installed: list | None = None, env: dict | None = None
    ) -> None:
        settings: dict[str, object] = {"theme": "dark"}
        if enabled is not None:
            settings["enabledPlugins"] = enabled
        if env is not None:
            settings["env"] = env
        (self.claude / "settings.json").write_text(json.dumps(settings), encoding="utf-8")
        record = {
            "version": 2,
            "plugins": {
                key: [{"scope": "user", "installPath": "/x", "version": "unknown"}]
                for key in installed or ()
            },
        }
        (self.claude / "plugins" / "installed_plugins.json").write_text(
            json.dumps(record), encoding="utf-8"
        )

    def plugin_folder(self, name: str) -> pathlib.Path:
        folder = self.home / "mods" / name
        (folder / ".claude-plugin").mkdir(parents=True)
        (folder / ".claude-plugin" / "plugin.json").write_text(
            json.dumps({"name": name}), encoding="utf-8"
        )
        return folder

    def check(self) -> dict:
        [only] = [c for c in doctor._quota_source_checks() if c["id"] == "quota-mod"]
        self.assertEqual("Mod quota source", only["title"])
        return only

    def reading(self, source: str, hours_ago: float) -> None:
        from server.quota import samples

        at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - hours_ago * 3600))
        conn = store.connect()
        try:
            with conn:
                samples.record(
                    conn,
                    samples.Reading(
                        source,
                        at,
                        (samples.Window("five_hour", 12.0, None),),
                        None,
                        session_id="session-1",
                    ),
                )
        finally:
            conn.close()

    def assert_state(self, status: str, code: str) -> dict:
        found = self.check()
        self.assertEqual((status, code), (found["status"], found["presentation"]["code"]))
        return found

    def test_a_mod_not_installed_or_not_enabled_is_off(self) -> None:
        other = self.plugin_folder("another-mod")
        for name, state in (
            ("no client state", None),
            ("another plugin enabled", {"enabled": {"x@y": True}, "installed": ["x@y"]}),
            ("installed, disabled", {"enabled": {self.KEY: False}, "installed": [self.KEY]}),
            ("installed, never enabled", {"enabled": {}, "installed": [self.KEY]}),
            ("enabled, not installed", {"enabled": {self.KEY: True}}),
            ("a plugin folder of another mod", {"env": {"CLAUDE_CODE_PLUGIN_DIRS": str(other)}}),
            (
                "a name that only starts like it",
                {
                    "enabled": {"valkama-quota-x@valkama": True},
                    "installed": ["valkama-quota-x@valkama"],
                },
            ),
        ):
            with self.subTest(case=name):
                for path in (
                    self.claude / "settings.json",
                    self.claude / "plugins" / "installed_plugins.json",
                ):
                    path.unlink(missing_ok=True)
                if state is not None:
                    self.write(**state)
                found = self.assert_state("off", "quota-mod-off")
                self.assertTrue(found["detail"].startswith("off:"), found["detail"])
                self.assertIn("project", found["detail"])
        self.write(enabled={self.KEY: False}, installed=[self.KEY])
        self.assertIn("installed as valkama-quota@valkama but not enabled", self.check()["detail"])
        # A status line that feeds the quota makes the mod a choice, not a finding.
        self.reading("statusline", 1)
        found = self.assert_state("off", "quota-mod-off")
        self.assertIn("The quota arrives from the status line.", found["detail"])

    def test_an_enabled_mod_without_a_recent_mod_reading_is_silent(self) -> None:
        self.write(enabled={self.KEY: True}, installed=[self.KEY])
        self.reading("statusline", 1)
        never = self.assert_state("warn", "quota-mod-silent")
        self.assertEqual("", never["presentation"]["parameters"]["last"])
        self.reading("mod", 4 * 24)
        found = self.assert_state("warn", "quota-mod-silent")
        self.assertIn("valkama launcher install", found["fix"])

    def test_an_enabled_mod_with_a_recent_reading_is_working(self) -> None:
        self.write(enabled={self.KEY: True}, installed=[self.KEY])
        self.reading("mod", 1)
        found = self.assert_state("ok", "quota-mod-working")
        self.assertIn("installed as valkama-quota@valkama and enabled", found["detail"])

    def test_a_mod_loaded_from_a_plugin_folder_counts_as_on(self) -> None:
        folder = self.plugin_folder("valkama-quota")
        other = self.plugin_folder("another-mod")
        self.write(env={"CLAUDE_CODE_PLUGIN_DIRS": os.pathsep.join([str(other), str(folder)])})
        self.reading("mod", 1)
        found = self.assert_state("ok", "quota-mod-working")
        self.assertIn("CLAUDE_CODE_PLUGIN_DIRS", found["detail"])

    def test_unreadable_client_state_leaves_the_source_unknown(self) -> None:
        for name in ("settings.json", "plugins/installed_plugins.json"):
            with self.subTest(file=name):
                self.write(enabled={self.KEY: True}, installed=[self.KEY])
                (self.claude / name).write_text("{not json", encoding="utf-8")
                self.assert_state("unknown", "quota-mod-unreadable")

    def test_the_doctor_only_reads_the_client_state(self) -> None:
        self.write(enabled={self.KEY: True}, installed=[self.KEY])
        files = [self.claude / "settings.json", self.claude / "plugins" / "installed_plugins.json"]
        before = [(path.read_bytes(), path.stat().st_mtime_ns) for path in files]
        doctor.diagnose(probe=False)
        self.assertEqual(before, [(path.read_bytes(), path.stat().st_mtime_ns) for path in files])
        self.assertEqual(
            ["plugins", "settings.json"], sorted(path.name for path in self.claude.iterdir())
        )


class DoctorUsagePriceTests(unittest.TestCase):
    """A model with tokens and no price is a finding, not a cost of zero."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self._dir.cleanup)
        self.path = os.path.join(self._dir.name, "test.sqlite3")
        os.environ["VALKAMA_DB"] = self.path
        self.addCleanup(lambda: os.environ.__setitem__("VALKAMA_DB", SUITE_STORE))
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.run_id = self.conn.execute(
            "INSERT INTO usage_runs(session_id, client, path) VALUES ('S', 'claude', 't.jsonl')"
        ).lastrowid

    def segment(self, model: str | None, cost: float | None, **tokens: int) -> None:
        columns = {
            "run_id": self.run_id,
            "session_id": "S",
            "model": model,
            "started_at": "2026-11-10T10:00:00.000Z",
            "ended_at": "2026-11-10T10:01:00.000Z",
            "seconds": 60,
            "estimated_api_cost_usd": cost,
            "quality": "observed",
            **{f"{kind}_tokens": count for kind, count in tokens.items()},
        }
        self.conn.execute(
            f"INSERT INTO usage_segments({', '.join(columns)})"
            f" VALUES ({', '.join('?' * len(columns))})",
            tuple(columns.values()),
        )
        self.conn.commit()

    def check(self) -> dict:
        found = [check for check in doctor._store_checks() if check["id"] == "usage-prices"]
        self.assertEqual(1, len(found))
        return found[0]

    def test_each_unpriced_model_is_named_with_its_segments_and_tokens(self) -> None:
        self.segment("claude-opus-5-5", 0.5, input=1_000, output=10)
        # Two rows of one unknown model; reasoning is part of output and not added again.
        self.segment("claude-unknown-9", None, input=100, cached_read=20, output=3, reasoning=2)
        self.segment("claude-unknown-9", None, cache_write_5m=40, cache_write_1h=7)
        self.segment("gpt-unknown", None, output=5)
        # A row with no request spent nothing and is no finding.
        self.segment("model-with-no-requests", None)
        check = self.check()
        self.assertEqual("warn", check["status"])
        self.assertEqual(
            {
                "count": 2,
                "models": "claude-unknown-9: 2 segment(s), 170 token(s);"
                " gpt-unknown: 1 segment(s), 5 token(s)",
            },
            check["presentation"]["parameters"],
        )
        self.assertIn("claude-unknown-9: 2 segment(s), 170 token(s)", check["detail"])
        self.assertNotIn("claude-opus-5-5", check["detail"])
        self.assertIn("Settings", check["fix"])

    def test_a_model_with_no_public_price_is_named_and_is_no_finding(self) -> None:
        self.segment("codex-auto-review", None, input=100, output=4)
        check = self.check()
        self.assertEqual(
            ("ok", "usage-prices-unlisted", {"models": "codex-auto-review", "count": 1}),
            (check["status"], check["presentation"]["code"], check["presentation"]["parameters"]),
        )
        self.assertIn("codex-auto-review: 1 segment(s), 104 token(s)", check["detail"])
        # Beside a model whose price is missing it is named, and not counted with it.
        self.segment("gpt-unknown", None, output=5)
        check = self.check()
        self.assertEqual("warn", check["status"])
        self.assertEqual(
            {"count": 1, "models": "gpt-unknown: 1 segment(s), 5 token(s)"},
            check["presentation"]["parameters"],
        )
        self.assertIn("codex-auto-review", check["detail"])

    def test_a_store_where_every_model_is_priced_has_no_finding(self) -> None:
        self.segment("claude-opus-5-5", 0.5, input=1_000, output=10)
        self.segment("claude-unknown-9", None)
        check = self.check()
        self.assertEqual(("ok", "usage-prices"), (check["status"], check["presentation"]["code"]))

    def test_a_store_without_usage_rows_is_unknown_not_a_crash(self) -> None:
        older = os.path.join(self._dir.name, "older.sqlite3")
        made = sqlite3.connect(older)
        made.execute("PRAGMA user_version=9")
        made.close()
        self.assertEqual("unknown", doctor._unpriced_usage_check(older)["status"])


class _InstalledAdapter:
    """An installed adapter as the doctor sees one: its id and a health answer."""

    adapter_id = "example-external"

    def health(self) -> tuple[str, dict | None]:
        return "degraded", {"code": "adapter_health_unreadable", "message": "said 'odd'"}


class DoctorAdapterTests(unittest.TestCase):
    """The Connections level: each local source, then each installed adapter.

    The id, presentation code and `adapter` parameter are what the Diagnostics
    view keys its labels and translations on, so they are asserted exactly.
    """

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        environment = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_CLAUDE_SESSION_ROOT": self._dir.name,
                "VALKAMA_CODEX_ROLLOUT_ROOT": os.path.join(self._dir.name, "absent"),
            },
        )
        environment.start()
        self.addCleanup(environment.stop)

    def checks(self, *, git: str | None, refused: list[dict] | None = None) -> dict[str, dict]:
        def client_binary(client: str) -> str:
            if client == "codex":
                raise runner.LaunchError("codex is not on PATH")
            return f"/bin/{client}"

        with (
            mock.patch("server.runner.client_binary", side_effect=client_binary),
            mock.patch("server.ops.doctor.shutil.which", return_value=git),
            mock.patch(
                "server.platform.installed.installed_providers",
                return_value=[_InstalledAdapter()],
            ),
            mock.patch(
                "server.platform.installed.read_records",
                return_value=([], refused or []),
            ),
        ):
            listed = doctor._adapter_checks()
        return {check["id"]: check for check in listed}

    def test_every_source_is_a_check_the_diagnostics_view_can_label(self) -> None:
        checks = self.checks(git=None)
        # D4: no execution adapter here. Whether a client can be launched is the
        # driver's line, one per client, and codex being absent is said once.
        self.assertEqual(
            {
                "adapter-claude-journal-telemetry": (
                    "ok",
                    "adapter-ready",
                    "claude-journal-telemetry",
                ),
                "adapter-codex-rollout-telemetry": (
                    "warn",
                    "adapter-unavailable",
                    "codex-rollout-telemetry",
                ),
                "adapter-git-artifacts": ("warn", "adapter-unavailable", "git-artifacts"),
                # An installed adapter is named by the id its manifest declares.
                "adapter-example-external": ("warn", "adapter-unavailable", "example-external"),
            },
            {
                identifier: (
                    check["status"],
                    check["presentation"]["code"],
                    check["presentation"]["parameters"]["adapter"],
                )
                for identifier, check in checks.items()
            },
        )

    def test_an_unconfigured_journal_says_where_to_point_it(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_CODEX_ROLLOUT_ROOT": ""}):
            check = self.checks(git="/usr/bin/git")["adapter-codex-rollout-telemetry"]
        self.assertEqual(
            ("off", "adapter-unconfigured"), (check["status"], check["presentation"]["code"])
        )
        self.assertIn("codex_rollout_root", check["fix"])

    def test_a_ready_source_carries_no_fix(self) -> None:
        checks = self.checks(git="/usr/bin/git")
        self.assertEqual("ok", checks["adapter-git-artifacts"]["status"])
        self.assertEqual("", checks["adapter-git-artifacts"]["fix"])
        self.assertEqual("", checks["adapter-claude-journal-telemetry"]["fix"])

    def test_a_refused_record_is_a_warning_rather_than_a_silent_absence(self) -> None:
        path = os.path.join(self._dir.name, "old-adapter.json")
        reason = "manifest: unknown field(s): permissions"
        checks = self.checks(git="/usr/bin/git", refused=[{"path": path, "reason": reason}])
        check = checks["adapter-record-old-adapter"]
        self.assertEqual(
            ("warn", "adapter-record-refused", {"adapter": "old-adapter"}),
            (check["status"], check["presentation"]["code"], check["presentation"]["parameters"]),
        )
        self.assertIn(path, check["detail"])
        self.assertIn(reason, check["detail"])
        self.assertIn("valkama adapter install", check["fix"])


class DoctorNotSetUpTests(unittest.TestCase):
    """D2: what an owner may leave off is `off`, never a pass and never a warning.

    The other codes D2 moves are asserted beside their own checks: the alerts
    lines, the driver, the journal adapters and the knowledge roots.
    """

    def test_a_login_listener_nobody_turned_on_is_not_set_up(self) -> None:
        with mock.patch.object(
            doctor.launcher, "autostart_status", return_value={"state": "disabled", "port": None}
        ):
            [check] = doctor._autostart_check()
        self.assertEqual(("off", "autostart-off"), (check["status"], check["presentation"]["code"]))

    def test_no_client_to_install_the_skill_for_is_not_set_up(self) -> None:
        absent = [
            {"client": client, "state": "missing", "detected": False, "path": "p", "detail": ""}
            for client in ("claude", "codex")
        ]
        with mock.patch.object(doctor.skills, "copies", return_value=absent):
            [check] = doctor._skill_checks()
        self.assertEqual(
            ("off", "skill-no-client"), (check["status"], check["presentation"]["code"])
        )


class OwnerLikeReportTests(unittest.TestCase):
    """The installation the rework was for: everything works, a few optional things are off.

    The configured checks pass; the two client journals, the desktop app, the quota poll
    and a project's docs/ folder are not set up. That is a green installation, and the terminal agrees.

    Every input the doctor reads from this machine goes through a seam here: the
    home and store are throwaway, and the login listener, the notification files,
    the client binaries, Git and the registry are answered by fakes. The real Run
    key in particular never reaches this test (the suite stands a double there too).
    """

    def setUp(self) -> None:
        home = isolate_home(self)
        self.project = home / "alpha"
        self.project.mkdir()
        path = home / "store" / "valkama.sqlite3"
        path.parent.mkdir()
        environment = mock.patch.dict(os.environ, {"VALKAMA_DB": str(path)})
        environment.start()
        self.addCleanup(environment.stop)
        for name in ("VALKAMA_CLAUDE_SESSION_ROOT", "VALKAMA_CODEX_ROLLOUT_ROOT", toast.SWITCH):
            os.environ.pop(name, None)
        conn = store.connect()
        conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source, client)"
            " VALUES ('1', 'session_start', 'confirmed', 'hook', 'claude'),"
            " ('2', 'session_start', 'confirmed', 'hook', 'codex')"
        )
        conn.commit()
        conn.close()
        with store.read_only(str(path)) as read:
            store_backups.snapshot(read, store.backup_location(str(path)), "preschema12")
        installed = [
            {"client": client, "state": "installed", "detected": True, "path": "p", "detail": ""}
            for client in ("claude", "codex")
        ]
        listing = {
            "status": "available",
            "projects": [{"project_id": "alpha", "canonical_root": str(self.project)}],
        }
        for patch in (
            mock.patch.object(doctor.skills, "copies", return_value=installed),
            mock.patch.object(doctor, "status_line_command", return_value="valkama statusline"),
            mock.patch.object(doctor, "mod_installation", return_value=("on", "installed")),
            mock.patch.object(doctor, "_last_reading", return_value="2099-01-01T00:00:00Z"),
            mock.patch.object(
                git_hook,
                "hook_states",
                return_value={
                    "global_file": "fixture",
                    "hooks": [{"name": "valkama-commit", "state": "installed"}],
                },
            ),
            mock.patch.object(doctor.project_registry, "read_registry", return_value=listing),
            mock.patch.object(
                doctor.launcher, "autostart_status", return_value={"state": "enabled", "port": 8642}
            ),
            mock.patch.object(doctor.sys, "platform", "win32"),
            mock.patch.object(
                doctor.alert_readiness,
                "installed",
                return_value={"shortcut": True, "helper": True, "autostart": "enabled"},
            ),
            mock.patch.object(runner, "client_binary", side_effect=lambda client: f"/bin/{client}"),
            mock.patch.object(doctor.shutil, "which", return_value="/usr/bin/git"),
            mock.patch.object(doctor.installed, "installed_providers", return_value=[]),
            mock.patch.object(doctor.installed, "read_records", return_value=([], [])),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def test_the_owners_installation_is_green_with_five_checks_off(self) -> None:
        report = doctor.diagnose(probe=False)
        every = checks_of(report)
        self.assertEqual("ok", report["status"])
        self.assertEqual(
            {"ok": len(every) - 5, "off": 5, "warn": 0, "fail": 0, "unknown": 0},
            report["summary"],
        )
        self.assertEqual(len(every), sum(report["summary"].values()))
        self.assertEqual(
            {
                "adapter-claude-journal-telemetry": "adapter-unconfigured",
                "adapter-codex-rollout-telemetry": "adapter-unconfigured",
                "desktop-app": "desktop-app-absent",
                "knowledge-roots": "knowledge-roots-missing",
                "quota-poll": "quota-poll-off",
            },
            {
                check["id"]: check["presentation"]["code"]
                for check in every
                if check["status"] == "off"
            },
        )
        self.assertEqual(
            ["hook-delivery", "planning-write-identity"], [fact["id"] for fact in report["facts"]]
        )
        # D4: one line per client, in the drivers' level only.
        ids = [check["id"] for check in every]
        self.assertEqual(
            ["driver-claude", "driver-codex"],
            [i for i in ids if i.startswith("driver-") or i.endswith("-execution")],
        )
        # Not set up never colours a level either.
        self.assertEqual(["ok"] * 4, [level["status"] for level in report["levels"]])

    def test_the_terminal_says_what_is_not_set_up_and_exits_zero(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            cli.main(["doctor", "--no-probe"])
        rendered = output.getvalue()
        self.assertTrue(rendered.startswith("valkama doctor: ok"), rendered)
        self.assertIn("not set up: Knowledge roots", rendered)
        self.assertIn(
            "not set up: Adapter claude-journal-telemetry; Adapter codex-rollout-telemetry",
            rendered,
        )
        self.assertNotIn("claude_session_root", rendered)

    def test_the_json_report_carries_off_and_facts(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            cli.main(["doctor", "--no-probe", "--json"])
        report = json.loads(output.getvalue())
        self.assertEqual(5, report["summary"]["off"])
        self.assertEqual(2, len(report["facts"]))


class DoctorCommandTests(unittest.TestCase):
    def test_the_command_prints_a_report_and_exits_zero_on_a_warning(self) -> None:
        # A warning is not a failure: an unconfigured optional source is what a
        # normal installation looks like, and a doctor that exits non-zero for
        # one is a doctor nobody puts in a script.
        report = {"status": "warn", "levels": [], "summary": {}}
        with mock.patch("server.ops.doctor.diagnose", return_value=report):
            cli.main(["doctor", "--no-probe"])

    def test_a_failure_exits_non_zero_so_a_script_can_branch(self) -> None:
        report = {"status": "fail", "levels": [], "summary": {}}
        with mock.patch("server.ops.doctor.diagnose", return_value=report):
            with self.assertRaises(SystemExit) as raised:
                cli.main(["doctor"])
        self.assertEqual(1, raised.exception.code)


class DoctorConfigurationTests(unittest.TestCase):
    """§19.4 lists missing secrets among what a doctor checks.

    An unresolved reference is one: the value is not blank, it is text that
    looks like a path and is not. Nothing else in the product would notice —
    a store path of `${VALKAMA_DB_PATH}` is a filename SQLite will create.
    """

    def setUp(self) -> None:
        isolate_home(self)
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.path = os.path.join(self._dir.name, "config.json")
        patch = mock.patch.object(configuration, "config_path", return_value=self.path)
        patch.start()
        self.addCleanup(patch.stop)

    def write(self, content: str) -> None:
        pathlib.Path(self.path).write_text(content, encoding="utf-8", newline="\n")

    def check(self) -> dict:
        return next(
            item
            for item in checks_of(doctor.diagnose(probe=False))
            if item["id"] == "configuration"
        )

    def test_no_file_is_a_pass_that_says_which_layers_are_in_play(self) -> None:
        answer = self.check()
        self.assertEqual("ok", answer["status"])
        self.assertIn("defaults and environment only", answer["detail"])

    def test_a_file_that_cannot_be_read_is_a_failure_with_a_way_out(self) -> None:
        self.write("{ not json")
        answer = self.check()
        self.assertEqual("fail", answer["status"])
        self.assertIn("valid JSON", answer["detail"])
        self.assertTrue(answer["fix"].strip())

    def test_an_unresolved_reference_is_a_failure_naming_the_setting(self) -> None:
        self.write(json.dumps({"store": "${VALKAMA_STORE_PATH}"}))
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("VALKAMA_STORE_PATH", None)
            os.environ.pop("VALKAMA_DB", None)
            answer = self.check()
        self.assertEqual("fail", answer["status"])
        self.assertIn("store", answer["detail"])
        self.assertIn("VALKAMA_STORE_PATH", answer["detail"])

    def test_a_resolved_file_passes_and_names_what_it_sets(self) -> None:
        self.write(json.dumps({"document_roots": "C:/docs"}))
        answer = self.check()
        self.assertEqual("ok", answer["status"])
        self.assertIn("document_roots", answer["detail"])


class SetupTests(unittest.TestCase):
    """What an installation needs, judged against the stable launcher.

    Nothing here edits a client's configuration file. Both clients own their
    registration through their own CLI, so this reads through them and writes
    through them — and the default run writes nothing at all.
    """

    def setUp(self) -> None:
        self.launcher_command = str(
            (pathlib.Path(tempfile.gettempdir()) / "Valkama" / "bin" / "valkama.cmd").resolve()
        )

    def result(self, stdout: str = "", *, returncode: int = 0, stderr: str = ""):
        return processes.TextResult(returncode=returncode, stdout=stdout, stderr=stderr)

    def launcher_state(self, **changes) -> dict:
        state = {
            "state": "installed",
            "command": self.launcher_command,
            "args": ["mcp"],
            "source_script": setup.entry_point_path(),
            "detail": None,
        }
        state.update(changes)
        return state

    def environment(self, client: str) -> dict[str, str]:
        return dict(setup.CLIENT_ENVIRONMENTS[client])

    def codex_listing(
        self,
        command: str,
        *,
        args: list[str] | None = None,
        environment: dict[str, str] | None = None,
    ) -> str:
        return json.dumps(
            [
                {
                    "name": "other",
                    "transport": {
                        "type": "stdio",
                        "command": "elsewhere",
                        "args": ["elsewhere.py"],
                    },
                },
                {
                    "name": "valkama",
                    "transport": {
                        "type": "stdio",
                        "command": command,
                        "args": args if args is not None else ["mcp"],
                        "env": environment
                        if environment is not None
                        else self.environment("codex"),
                    },
                },
            ]
        )

    def claude_listing(
        self,
        command: str,
        *,
        args: str = "mcp",
        environment: dict[str, str] | None = None,
        scope: str = "User config (available in all your projects)",
    ) -> str:
        values = environment if environment is not None else self.environment("claude")
        rendered_environment = "\n".join(f"    {key}={value}" for key, value in values.items())
        return (
            "valkama:\n"
            f"  Scope: {scope}\n"
            "  Status: Connected\n"
            "  Type: stdio\n"
            f"  Command: {command}\n"
            f"  Args: {args}\n"
            "  Environment:\n"
            f"{rendered_environment}\n"
        )

    def inspect(self, answers: dict, *, launcher_state: dict | None = None) -> dict:
        """The reading for these client answers, with the Git hook in place: what setup
        makes of the hook itself is `tests/test_ops_git_hook.py`'s."""

        def runner(argv):
            client = pathlib.Path(argv[0]).stem.casefold()
            return answers.get(client, self.result(returncode=1, stderr="unexpected"))

        hooks = {
            "global_file": "D:/git/global-config",
            "hooks": [
                {"name": name, "event": event, "state": "installed"}
                for event, name in git_hook.NAMES.items()
            ],
        }
        with (
            mock.patch.object(setup, "_tool", side_effect=lambda name: f"C:/bin/{name}.exe"),
            mock.patch.object(
                setup.launcher, "status", return_value=launcher_state or self.launcher_state()
            ),
            mock.patch.object(setup.git_hook, "hook_states", return_value=hooks),
        ):
            return setup.inspect(runner=runner)

    def finding(self, reading: dict, identifier: str) -> dict:
        return next(item for item in reading["findings"] if item["id"] == identifier)

    def test_a_registration_naming_the_stable_launcher_passes_through_escaped_json(self) -> None:
        """The live run's false finding, kept as a case.

        `codex mcp list --json` escapes every backslash, so searching the raw
        output for the launcher path and normalising the separator turned
        `C:\\Users` into `C://Users` and matched nothing. It reported a correct
        registration as pointing somewhere else — confident, specific, wrong.
        """

        reading = self.inspect(
            {
                "codex": self.result(self.codex_listing(self.launcher_command)),
                "claude": self.result(self.claude_listing(self.launcher_command)),
            }
        )
        self.assertEqual("ok", self.finding(reading, "launcher")["status"])
        self.assertEqual("ok", self.finding(reading, "codex")["status"])
        self.assertEqual("ok", self.finding(reading, "claude")["status"])
        self.assertEqual([], reading["commands"])

    def test_a_checkout_registration_is_replaced_instead_of_added_over(self) -> None:
        # Absent is easy to notice. This one is not, and the product has
        # shipped it: a rename left the tray looking beside the wrong module.
        old_entry = "D:/elsewhere/valkama.py"
        python = "C:/Python/python.exe"
        reading = self.inspect(
            {
                "codex": self.result(
                    self.codex_listing(
                        python,
                        args=[old_entry, "mcp"],
                        environment={"VALKAMA_AUTHOR": "codex"},
                    )
                ),
                "claude": self.result(
                    self.claude_listing(
                        python,
                        args=f"{old_entry} mcp",
                        environment={"VALKAMA_AUTHOR": "claude"},
                    )
                ),
            }
        )
        codex = self.finding(reading, "codex")
        claude = self.finding(reading, "claude")
        self.assertEqual("fail", codex["status"])
        self.assertEqual("fail", reading["status"])
        self.assertEqual(["codex", "mcp", "remove", "valkama"], codex["commands"][0])
        self.assertEqual(["claude", "mcp", "remove", "valkama"], claude["commands"][0])
        self.assertEqual(self.launcher_command, codex["commands"][1][-2])
        self.assertEqual(self.launcher_command, claude["commands"][1][-2])
        self.assertNotIn(old_entry, [part for command in reading["commands"] for part in command])

    def test_no_registration_proposes_the_exact_command(self) -> None:
        reading = self.inspect(
            {
                "codex": self.result("[]"),
                "claude": self.result(returncode=1, stderr="No MCP server found"),
            }
        )
        codex = self.finding(reading, "codex")
        self.assertEqual("warn", codex["status"])
        self.assertEqual(["codex", "mcp", "add"], codex["command"][:3])
        self.assertEqual(self.launcher_command, codex["command"][-2])
        for key, value in setup.CLIENT_ENVIRONMENTS["codex"]:
            self.assertIn(f"{key}={value}", codex["command"])
        claude = self.finding(reading, "claude")
        self.assertEqual(["claude", "mcp", "add", "valkama"], claude["command"][:4])
        self.assertIn("user", claude["command"])
        self.assertEqual(self.launcher_command, claude["command"][-2])
        for key, value in setup.CLIENT_ENVIRONMENTS["claude"]:
            self.assertIn(f"{key}={value}", claude["command"])

    def test_missing_launcher_is_reported_and_installed_before_client_changes(self) -> None:
        missing = self.launcher_state(state="missing", source_script=None)
        reading = self.inspect(
            {"codex": self.result("[]"), "claude": self.result("No MCP server found")},
            launcher_state=missing,
        )
        finding = self.finding(reading, "launcher")
        self.assertEqual("warn", finding["status"])
        self.assertEqual(
            [sys.executable, setup.entry_point_path(), "launcher", "install"], finding["command"]
        )
        self.assertEqual(finding["command"], reading["commands"][0])

    def test_launcher_for_an_old_checkout_is_reinstalled(self) -> None:
        reading = self.inspect(
            {
                "codex": self.result(self.codex_listing(self.launcher_command)),
                "claude": self.result(self.claude_listing(self.launcher_command)),
            },
            launcher_state=self.launcher_state(source_script="D:/old/valkama.py"),
        )
        finding = self.finding(reading, "launcher")
        self.assertEqual("fail", finding["status"])
        self.assertEqual(
            [sys.executable, setup.entry_point_path(), "launcher", "install"], finding["command"]
        )

    def test_a_release_pinned_from_this_checkout_is_verified_with_its_lag(self) -> None:
        checkout = os.path.dirname(setup.entry_point_path())
        listings = {
            "codex": self.result(self.codex_listing(self.launcher_command)),
            "claude": self.result(self.claude_listing(self.launcher_command)),
        }
        pinned = self.launcher_state(
            source_script="D:/releases/" + "a" * 40 + "/valkama.py",
            source_available=True,
            checkout=checkout,
            revision="a" * 40,
        )
        for head, lag in (("a" * 40, False), ("b" * 40, True)):
            with (
                self.subTest(head=head),
                mock.patch.object(setup.launcher, "checkout_revision", return_value=head),
            ):
                finding = self.finding(self.inspect(listings, launcher_state=pinned), "launcher")
                self.assertEqual("ok", finding["status"])
                self.assertIn("aaaaaaaaaaaa pinned from", finding["detail"])
                self.assertEqual(lag, "bbbbbbbbbbbb" in finding["detail"])
        elsewhere = {**pinned, "checkout": "D:/another/checkout"}
        finding = self.finding(self.inspect(listings, launcher_state=elsewhere), "launcher")
        self.assertEqual("fail", finding["status"])
        missing = {**pinned, "source_available": False}
        finding = self.finding(self.inspect(listings, launcher_state=missing), "launcher")
        self.assertEqual("fail", finding["status"])

    def test_missing_utf8_environment_replaces_an_otherwise_stable_registration(self) -> None:
        reading = self.inspect(
            {
                "codex": self.result(
                    self.codex_listing(
                        self.launcher_command,
                        environment={"VALKAMA_AUTHOR": "codex"},
                    )
                ),
                "claude": self.result(self.claude_listing(self.launcher_command)),
            }
        )
        codex = self.finding(reading, "codex")
        self.assertEqual("fail", codex["status"])
        self.assertIn("PYTHONUTF8", codex["detail"])
        self.assertEqual("remove", codex["commands"][0][2])
        self.assertEqual("add", codex["commands"][1][2])

    def test_a_client_that_is_not_installed_is_unknown_rather_than_a_failure(self) -> None:
        with (
            mock.patch.object(
                setup, "_tool", side_effect=lambda name: "" if name == "codex" else f"C:/bin/{name}"
            ),
            mock.patch.object(setup.launcher, "status", return_value=self.launcher_state()),
        ):
            reading = setup.inspect(
                runner=lambda _argv: self.result(self.claude_listing(self.launcher_command))
            )
        self.assertEqual("unknown", self.finding(reading, "codex")["status"])
        self.assertEqual([], self.finding(reading, "codex")["command"])

    def test_a_client_that_cannot_answer_is_a_warning_carrying_its_own_words(self) -> None:
        reading = self.inspect(
            {
                "codex": self.result(returncode=1, stderr="config.toml is malformed"),
                "claude": self.result(self.claude_listing(self.launcher_command)),
            }
        )
        codex = self.finding(reading, "codex")
        self.assertEqual("warn", codex["status"])
        self.assertIn("config.toml is malformed", codex["detail"])

    def test_a_shown_command_keeps_its_letters_and_is_quoted_as_its_shell_reads_it(
        self,
    ) -> None:
        # A made-up folder: Cyrillic letters and a space.
        folder = "D:/\u0418\u0432\u0430 \u041d"
        command = [f"{folder}/bin/valkama.cmd", "mcp", "C:\\one\\two"]
        finding = {"status": "fix", "title": "codex", "detail": "absent", "commands": [command]}
        reading = {"status": "fix", "findings": [finding], "commands": [command]}

        rendered = setup.render(reading)

        # The Windows form is what CreateProcess splits back into these arguments; the
        # POSIX form what sh does. Neither escapes a letter or doubles a backslash.
        expected = (
            f'"{folder}/bin/valkama.cmd" mcp C:\\one\\two'
            if os.name == "nt"
            else f"'{folder}/bin/valkama.cmd' mcp 'C:\\one\\two'"
        )
        self.assertIn(f"would run: {expected}\n", rendered + "\n")
        self.assertNotIn("\\u", rendered)

    def test_the_default_run_changes_nothing(self) -> None:
        """The rule the whole command is built around.

        §19.3 asks for a configuration diff and for a tool never to be trusted
        without confirmation, and both come down to this.
        """

        reading = self.inspect(
            {"codex": self.result("[]"), "claude": self.result("No MCP server found")}
        )
        self.assertTrue(reading["commands"])
        rendered = setup.render(reading)
        self.assertIn("Nothing was changed", rendered)
        self.assertIn("--apply", rendered)

    def test_apply_runs_what_was_shown_and_nothing_else(self) -> None:
        reading = self.inspect(
            {"codex": self.result("[]"), "claude": self.result("No MCP server found")}
        )
        ran = []

        def runner(argv):
            ran.append(list(argv))
            return self.result("Added valkama")

        with (
            mock.patch.object(setup, "_tool", side_effect=lambda name: f"C:/bin/{name}.exe"),
            mock.patch.object(setup.launcher, "status", return_value=self.launcher_state()),
        ):
            applied = setup.apply(reading, runner=runner)
        self.assertEqual(2, applied["changed"])
        self.assertEqual("ok", applied["launcher_verification"]["status"])
        self.assertEqual(len(reading["commands"]), len(ran))
        for command, argv in zip(reading["commands"], ran, strict=True):
            self.assertEqual([str(part) for part in command[1:]], argv[1:])

    def test_apply_does_not_replace_clients_when_launcher_verification_fails(self) -> None:
        missing = self.launcher_state(state="missing", source_script=None)
        reading = self.inspect(
            {"codex": self.result("[]"), "claude": self.result("No MCP server found")},
            launcher_state=missing,
        )
        ran = []

        def runner(argv):
            ran.append(list(argv))
            return self.result(returncode=1, stderr="launcher install failed")

        with (
            mock.patch.object(setup, "_tool", side_effect=lambda name: f"C:/bin/{name}.exe"),
            mock.patch.object(setup.launcher, "status", return_value=missing),
        ):
            applied = setup.apply(reading, runner=runner)
        self.assertEqual(1, len(ran), "only the launcher install may run before verification")
        self.assertEqual(0, applied["changed"])
        skipped = [item for item in applied["applied"] if item["returncode"] == 126]
        self.assertEqual(2, len(skipped))
        self.assertTrue(all("not run" in item["detail"] for item in skipped))


if __name__ == "__main__":
    unittest.main()
