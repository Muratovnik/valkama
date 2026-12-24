"""The owner's space window: one save creates, edits or removes a space with its projects.

The space is the store's and its projects the registry's, written only through
`registry_owner`. Each case reads both afterwards: the store's row and the
registry's inventory and projection, which must agree. A refused save changes
neither, except where the contract says a creation or a rename stands while the
registry refuses its projects, and then the answer says so.
"""

from __future__ import annotations

import contextlib
import io
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from server import cli, http_surface, mcp_surface, store
from server.planning import api, calls, item_projects, model, service
from server.planning import space_window as window
from server.projects import project_registry, registry_owner, space_binding
from server.store_identity.metadata import read_store_metadata


class SpaceWindowTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        patch = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": str(self.root / "valkama.sqlite3"),
                "HOME": directory.name,
                "USERPROFILE": directory.name,
                "LOCALAPPDATA": str(self.root / "local"),
            },
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.scope = str(read_store_metadata(self.conn)["data_scope_id"])
        self.inventory = registry_owner.inventory_path()
        self.target = registry_owner.projection_path()
        for project_id in ("app", "lib", "docs", "loose"):
            self.register(project_id)

    # -- helpers --------------------------------------------------------------

    def register(self, project_id: str) -> None:
        folder = self.root / project_id
        folder.mkdir(exist_ok=True)
        registry_owner.update(
            self.inventory,
            self.target,
            [
                registry_owner.Add(
                    {
                        "project_id": project_id,
                        "display_name": project_id.title(),
                        "canonical_root": str(folder),
                        "planning_binding": None,
                    }
                )
            ],
        )

    def save(self, conn: Any = None, **payload: object) -> dict:
        with calls.bind(calls.browser(), window.WRITE_PATH):
            return window.save(conn or self.conn, payload)

    def refused(self, code: str, **payload: object) -> dict:
        with self.assertRaises(Exception) as caught:
            self.save(**payload)
        status, body = http_surface._space_window_error(caught.exception)
        self.assertEqual(code, body["error"]["code"], body)
        self.assertGreaterEqual(status, 400)
        return body["error"]

    def ref(self, key: str) -> dict:
        return {"data_scope_id": self.scope, "space_key": key}

    def bindings(self) -> dict[str, tuple[str, bool] | None]:
        """Each project's space key and default flag, read from the registry's two files."""

        listing = project_registry.parse_registry(self.target.read_bytes())
        self.assertEqual("available", listing["status"], listing["reason"])
        self.assertEqual(
            listing["projects"], registry_owner.parse_inventory(self.inventory.read_bytes())
        )
        answer: dict[str, tuple[str, bool] | None] = {}
        for entry in listing["projects"]:
            space = window._bound_space(entry["planning_binding"])
            answer[entry["project_id"]] = (
                None
                if space is None
                else (space["space_key"], entry["planning_binding"]["default"])
            )
        return answer

    def spaces(self) -> dict[str, str]:
        return {
            str(row["key"]): str(row["name"])
            for row in self.conn.execute("SELECT key, name FROM planning_spaces")
        }

    def registry_bytes(self) -> tuple[bytes, bytes]:
        return self.inventory.read_bytes(), self.target.read_bytes()

    def create_main(self) -> dict:
        return self.save(
            name="Атлас",
            key="MAIN",
            projects=[
                {"project_id": "app", "default": True},
                {"project_id": "lib", "default": False},
            ],
        )

    def issue_a_number(self, key: str) -> None:
        service.create_work_item(self.conn, space=key, title="First task", kind="task")
        self.conn.commit()

    # -- creating -------------------------------------------------------------

    def test_a_creation_writes_the_space_then_its_projects_with_one_default(self) -> None:
        folder = self.root / "fresh"
        folder.mkdir()
        answer = self.save(
            name="Атлас",
            key="MAIN",
            projects=[
                {"project_id": "fresh", "default": False},
                {"project_id": "app", "default": True},
            ],
            new_projects=[
                {"project_id": "fresh", "display_name": "Fresh", "canonical_root": str(folder)}
            ],
        )
        self.assertEqual("created", answer["operation"])
        self.assertEqual({"status": "written"}, answer["registry"])
        self.assertEqual(self.ref("MAIN"), answer["space_ref"])
        self.assertEqual("app", answer["space"]["default_project"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual(
            {
                "app": ("MAIN", True),
                "docs": None,
                "fresh": ("MAIN", False),
                "lib": None,
                "loose": None,
            },
            self.bindings(),
        )

    def test_an_empty_space_can_add_its_first_project_after_reopening(self) -> None:
        created = self.save(name="Orchid", key="OR", projects=[])
        self.assertIsNone(created["space"]["default_project"])
        reopened = window.form_read(self.conn, {"space": ["OR"]})["space"]
        self.assertEqual("Orchid", reopened["name"])
        self.assertFalse(reopened["key_locked"])
        self.assertIsNone(self.bindings()["app"])
        self.save(
            space=self.ref("OR"),
            name="Orchid",
            projects=[{"project_id": "app", "default": True}],
        )
        self.assertEqual(("OR", True), self.bindings()["app"])

    def test_the_server_binding_has_the_bytes_the_command_writes(self) -> None:
        self.save(name="Main work", key="MAIN", projects=[{"project_id": "app", "default": True}])
        by_window = self.registry_bytes()
        registry_owner.rollback(self.inventory, self.target)
        self.assertEqual({"app": None, "docs": None, "lib": None, "loose": None}, self.bindings())
        with contextlib.redirect_stdout(io.StringIO()):
            cli.main(["projects", "bind", "app", "--space", "MAIN"])
        self.assertEqual(by_window, self.registry_bytes())

    def test_a_name_gives_the_letters_it_sounds_by(self) -> None:
        for name, key in {
            "Атлас": "ATL",
            "Щербет и хурма": "SIK",
            "Объёмы": "OBE",
            "Éclair": "ECL",
        }.items():
            with self.subTest(name=name):
                self.assertEqual(
                    {"key": key, "refusal": None}, window.key_read(self.conn, {"name": [name]})
                )

    def test_a_name_of_no_known_letter_gets_no_key_and_the_save_is_refused_whole(self) -> None:
        before = self.registry_bytes()
        self.assertEqual(
            {"key": None, "refusal": {"code": "key_underivable", "message": mock.ANY}},
            window.key_read(self.conn, {"name": ["地図"]}),
        )
        self.refused("key_underivable", name="地図", projects=[])
        self.assertEqual({}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_a_folder_that_does_not_exist_refuses_the_creation_whole(self) -> None:
        before = self.registry_bytes()
        error = self.refused(
            "registry",
            name="Main work",
            key="MAIN",
            projects=[{"project_id": "gone", "default": True}],
            new_projects=[
                {
                    "project_id": "gone",
                    "display_name": "Gone",
                    "canonical_root": str(self.root / "gone"),
                }
            ],
        )
        self.assertEqual("root_missing", error["reason"])
        self.assertEqual({}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_a_registry_io_failure_after_commit_keeps_the_created_space(self) -> None:
        with mock.patch.object(registry_owner, "update_with_undo", side_effect=OSError("full")):
            answer = self.create_main()
        self.assertEqual("created", answer["operation"])
        self.assertEqual("refused", answer["registry"]["status"])
        self.assertIn("full", answer["registry"]["message"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())

    def test_registry_restore_failure_reports_which_store_changes_stood(self) -> None:
        self.create_main()
        before, projection = self.registry_bytes()
        write = registry_owner.atomic_files.write

        def fail_restore(path: Path, data: bytes) -> None:
            if path == self.target or (path == self.inventory and data == before):
                raise PermissionError("storage")
            write(path, data)

        with mock.patch.object(registry_owner.atomic_files, "write", fail_restore):
            error = self.refused("registry", space=self.ref("MAIN"), name="Next", key="NEXT")
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertNotEqual(before, self.inventory.read_bytes())
        self.assertEqual(projection, self.target.read_bytes())
        self.assertEqual("registry_restore_failed", error["reason"])

        self.inventory.write_bytes(before)
        with mock.patch.object(registry_owner.atomic_files, "write", fail_restore):
            saved = self.save(
                name="Fresh", key="NEW", projects=[{"project_id": "docs", "default": True}]
            )
        self.assertEqual({"MAIN": "Атлас", "NEW": "Fresh"}, self.spaces())
        self.assertNotEqual(before, self.inventory.read_bytes())
        self.assertEqual(projection, self.target.read_bytes())
        self.assertEqual("refused", saved["registry"]["status"])
        self.assertEqual("registry_restore_failed", saved["registry"]["reason"])

    def test_a_read_failure_before_commit_refuses_the_save(self) -> None:
        with mock.patch.object(registry_owner, "read_inventory", side_effect=OSError("unreadable")):
            self.refused("registry", name="First", key="FIRST", projects=[])
        self.assertEqual({}, self.spaces())
        self.assertFalse(self.conn.in_transaction)

    def test_a_failed_commit_and_an_unwritable_undo_report_divergence(self) -> None:
        self.create_main()
        with (
            mock.patch.object(window, "_commit", side_effect=sqlite3.OperationalError("disk")),
            mock.patch.object(registry_owner, "update", side_effect=OSError("storage")),
        ):
            error = self.refused(
                "registry_diverged",
                space=self.ref("MAIN"),
                name="Атлас",
                key="ATLAS",
                projects=[{"project_id": "app", "default": True}],
            )
        self.assertIn("storage", error["message"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())

    def test_a_busy_registry_leaves_the_space_created_and_a_second_save_binds_it(self) -> None:
        with registry_owner._lock(self.target):
            answer = self.create_main()
        self.assertEqual("created", answer["operation"])
        self.assertEqual("refused", answer["registry"]["status"])
        self.assertEqual("busy", answer["registry"]["reason"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertNotIn(("MAIN", True), self.bindings().values())
        # The window then edits the created space: the same save, now naming it.
        again = self.save(
            space=self.ref("MAIN"),
            name="Атлас",
            projects=[
                {"project_id": "app", "default": True},
                {"project_id": "lib", "default": False},
            ],
        )
        self.assertEqual({"status": "written"}, again["registry"])
        self.assertEqual(
            {"app": ("MAIN", True), "lib": ("MAIN", False)},
            {key: value for key, value in self.bindings().items() if value},
        )

    def test_the_default_of_a_space_that_keeps_others_does_not_move_in(self) -> None:
        self.create_main()
        before = self.registry_bytes()
        error = self.refused(
            "registry", name="Second", key="TWO", projects=[{"project_id": "app", "default": True}]
        )
        self.assertEqual("default_leaving", error["reason"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_a_taken_name_or_key_is_refused_by_its_code(self) -> None:
        self.create_main()
        self.refused("name_taken", name="Атлас", key="TWO", projects=[])
        self.refused("key_taken", name="Second", key="MAIN", projects=[])
        self.refused("key_invalid", name="Second", key="two", projects=[])

    # -- editing --------------------------------------------------------------

    def test_an_edit_renames_moves_the_default_adds_and_removes_projects(self) -> None:
        self.create_main()
        answer = self.save(
            space=self.ref("MAIN"),
            name="Atlas",
            projects=[
                {"project_id": "lib", "default": True},
                {"project_id": "docs", "default": False},
            ],
        )
        self.assertEqual("edited", answer["operation"])
        self.assertEqual("Atlas", answer["space"]["name"])
        self.assertEqual({"MAIN": "Atlas"}, self.spaces())
        self.assertEqual(
            {"app": None, "docs": ("MAIN", False), "lib": ("MAIN", True), "loose": None},
            self.bindings(),
        )
        # The space may be left with no project, its default leaving last.
        self.save(space=self.ref("MAIN"), name="Atlas", projects=[])
        self.assertEqual({"app": None, "docs": None, "lib": None, "loose": None}, self.bindings())

    def test_the_next_launch_follows_the_space_setting_after_replacement(self) -> None:
        self.create_main()

        def task(*projects: str) -> str:
            created = service.create_work_item(
                self.conn, space="MAIN", title="Update", kind="task", projects=list(projects)
            )
            self.conn.commit()
            return str(created["work_item_id"])

        def folder(identity: str) -> str | None:
            return item_projects.launch_root(self.conn, identity)["root"]

        old, bare, several = task("app"), task(), task("app", "lib")
        self.assertEqual(str(self.root / "app"), folder(old))
        self.save(
            space=self.ref("MAIN"),
            name="Атлас",
            projects=[
                {"project_id": "app", "default": False},
                {"project_id": "lib", "default": True},
            ],
        )
        new, new_bare = task("app"), task()
        for identity in (old, new, bare, new_bare, several):
            self.assertEqual(str(self.root / "lib"), folder(identity))
        service.set_launch_place(self.conn, "MAIN", "item_project")
        for identity in (old, new):
            self.assertEqual(str(self.root / "app"), folder(identity))
        for identity in (bare, new_bare, several):
            self.assertEqual(str(self.root / "lib"), folder(identity))

    def test_replacement_changes_the_default_folder_but_keeps_tasks_and_files(self) -> None:
        self.create_main()
        self.save(name="Elsewhere", key="OTHER", projects=[{"project_id": "docs", "default": True}])

        def task(space: str, project: str) -> str:
            created = service.create_work_item(
                self.conn, space=space, title="Update", kind="task", projects=[project]
            )
            self.conn.commit()
            return str(created["work_item_id"])

        first = task("MAIN", "app")
        other = task("OTHER", "docs")
        before = self.registry_bytes()
        self.refused(
            "registry",
            space=self.ref("MAIN"),
            name="Атлас",
            projects=[
                {"project_id": "lib", "default": True},
                {"project_id": "absent", "default": False},
            ],
            new_projects=[
                {
                    "project_id": "absent",
                    "display_name": "Absent",
                    "canonical_root": str(self.root / "absent"),
                }
            ],
        )
        self.assertEqual(before, self.registry_bytes())
        self.save(
            space=self.ref("MAIN"), name="Атлас", projects=[{"project_id": "lib", "default": True}]
        )
        newest = task("MAIN", "lib")
        self.assertEqual(
            str(self.root / "lib"), item_projects.launch_root(self.conn, newest)["root"]
        )
        self.save(space=self.ref("MAIN"), name="Атлас", projects=[])
        self.assertEqual(("OTHER", True), self.bindings()["docs"])
        for identity, project in ((first, "app"), (other, "docs"), (newest, "lib")):
            roots = item_projects.project_roots(self.conn, identity)
            self.assertEqual([project], [entry["project_id"] for entry in roots])
            self.assertEqual("mapped", roots[0]["status"])
            self.assertEqual(str(self.root / project), roots[0]["root"])

    def test_a_save_that_changes_nothing_writes_nothing(self) -> None:
        self.create_main()
        before = self.registry_bytes()
        answer = self.save(
            space=self.ref("MAIN"),
            name="Атлас",
            key="MAIN",
            projects=[
                {"project_id": "app", "default": True},
                {"project_id": "lib", "default": False},
            ],
        )
        self.assertEqual({"status": "unchanged"}, answer["registry"])
        self.assertEqual(before, self.registry_bytes())

    def test_a_rename_does_not_replace_projects_another_window_added(self) -> None:
        self.create_main()
        space = self.ref("MAIN")
        self.save(
            space=space,
            name="Атлас",
            projects=[
                {"project_id": "app", "default": True},
                {"project_id": "lib", "default": False},
                {"project_id": "docs", "default": False},
            ],
        )
        before = self.registry_bytes()
        saved = self.save(space=space, name="Atlas")
        self.assertEqual("unchanged", saved["registry"]["status"])
        self.assertEqual({"MAIN": "Atlas"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())
        self.assertEqual(("MAIN", False), self.bindings()["docs"])

    def test_a_binding_edit_cannot_restore_the_name_another_window_replaced(self) -> None:
        record = self.create_main()["space"]
        space = self.ref("MAIN")
        seen = {"planning_space_id": record["planning_space_id"], "name": record["name"]}
        form = window.form_read(self.conn, {"space": ["MAIN"], "identity": ["1"]})["space"]
        self.assertEqual(seen, {key: form[key] for key in seen})
        binding = {
            "app": {"space": space, "default": True},
            "lib": {"space": space, "default": False},
        }
        self.save(space=space, expected_space=seen, name="Atlas 2")
        old = self.registry_bytes()
        self.refused(
            "space_changed",
            space=space,
            expected_space=seen,
            expected_registry=binding,
            name=seen["name"],
            projects=[
                {"project_id": "app", "default": False},
                {"project_id": "lib", "default": True},
            ],
        )
        self.assertEqual("Atlas 2", self.spaces()["MAIN"])
        self.assertEqual(old, self.registry_bytes())

    def test_reusing_a_key_and_name_does_not_retarget_an_old_edit_or_removal(self) -> None:
        space = self.ref("MAIN")
        original = self.save(name="Atlas", key="MAIN")["space"]
        seen = {"planning_space_id": original["planning_space_id"], "name": "Atlas"}
        self.save(space=space, expected_space=seen, expected_registry={}, remove=True)
        current = self.save(name="Atlas", key="MAIN")["space"]
        self.assertNotEqual(original["planning_space_id"], current["planning_space_id"])
        old = self.registry_bytes()
        for edit in ({"name": "Another"}, {"name": "Atlas", "key": "NEXT"}, {"remove": True}):
            with self.subTest(edit=edit):
                self.refused(
                    "space_changed", space=space, expected_space=seen, expected_registry={}, **edit
                )
        self.assertEqual({"MAIN": "Atlas"}, self.spaces())
        self.assertEqual(old, self.registry_bytes())
        self.refused("invalid_request", space=space, expected_space={}, remove=True)
        self.refused("invalid_request", name="New", key="NEW", expected_space=seen)

    def test_a_stale_edit_rekey_or_removal_cannot_drop_a_new_binding(self) -> None:
        self.create_main()
        space = self.ref("MAIN")
        expected = {
            "app": {"space": space, "default": True},
            "lib": {"space": space, "default": False},
        }
        self.save(
            space=space,
            name="Атлас",
            projects=[
                {"project_id": "app", "default": True},
                {"project_id": "lib", "default": False},
                {"project_id": "docs", "default": False},
            ],
        )
        before = self.registry_bytes()
        for edit in (
            {"name": "Atlas", "projects": []},
            {"name": "Atlas", "key": "NEW", "projects": []},
            {"remove": True},
        ):
            with self.subTest(edit=edit):
                self.refused("registry_changed", space=space, expected_registry=expected, **edit)
                self.assertEqual({"MAIN": "Атлас"}, self.spaces())
                self.assertEqual(before, self.registry_bytes())

    def test_a_changed_default_or_source_is_a_conflict_but_unrelated_work_is_not(self) -> None:
        self.create_main()
        space = self.ref("MAIN")
        expected = {
            "app": {"space": space, "default": True},
            "lib": {"space": space, "default": False},
        }
        self.save(
            space=space,
            name="Атлас",
            projects=[
                {"project_id": "app", "default": False},
                {"project_id": "lib", "default": True},
            ],
        )
        self.refused(
            "registry_changed", space=space, expected_registry=expected, name="Atlas", projects=[]
        )
        expected["app"]["default"] = False
        expected["lib"]["default"] = True
        self.save(name="Elsewhere", key="ELSE", projects=[{"project_id": "docs", "default": True}])
        self.refused(
            "registry_changed",
            space=space,
            expected_registry={**expected, "docs": {"space": None, "default": False}},
            name="Atlas",
            projects=[{"project_id": "docs", "default": True}],
        )
        self.assertEqual(("ELSE", True), self.bindings()["docs"])
        self.save(space=space, name="Atlas", projects=[], expected_registry=expected)
        self.assertEqual(
            {"app": None, "docs": ("ELSE", True), "lib": None, "loose": None}, self.bindings()
        )

    def test_missing_projection_is_not_an_empty_space(self) -> None:
        self.create_main()
        space = self.ref("MAIN")
        before = self.inventory.read_bytes()
        self.target.unlink()
        listing = window.projects_read(self.conn, {})
        self.assertEqual("unavailable", listing["registry"]["status"])
        self.assertEqual([], listing["projects"])
        with self.assertRaisesRegex(model.PlanningError, "projects check"), self.conn:
            api.handle_post(self.conn, "/api/planning/spaces", {"name": "Fresh"})
        self.refused("registry", space=space, name="No links", projects=[])
        self.refused("registry", space=space, remove=True)
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.save(space=space, name="Only rename")
        self.assertEqual({"MAIN": "Only rename"}, self.spaces())
        self.assertEqual(before, self.inventory.read_bytes())
        self.assertFalse(self.target.exists())

    def test_a_new_key_cannot_adopt_bindings_left_by_a_failed_rekey(self) -> None:
        self.create_main()
        self.save(name="Empty", key="EMPTY")
        with (
            mock.patch.object(window, "_commit", side_effect=sqlite3.OperationalError("disk")),
            mock.patch.object(registry_owner, "update", side_effect=OSError("storage")),
        ):
            self.refused("registry_diverged", space=self.ref("MAIN"), name="Atlas", key="OTHER")
        self.assertEqual(("OTHER", True), self.bindings()["app"])
        checked = registry_owner.check(self.inventory, self.target, os.environ["VALKAMA_DB"])
        self.assertTrue(checked["ok"])
        listed = window.projects_read(self.conn, {})["projects"]
        app = next(row for row in listed if row["project_id"] == "app")
        self.assertEqual(self.ref("OTHER"), app["space"])
        before = self.registry_bytes()
        with self.assertRaisesRegex(model.PlanningError, "existing bindings"), self.conn:
            api.handle_post(self.conn, "/api/planning/spaces", {"name": "New", "key": "OTHER"})
        self.assertEqual({"MAIN": "Атлас", "EMPTY": "Empty"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())
        for source in (None, "EMPTY", "MAIN"):
            with self.subTest(source=source):
                error = self.refused(
                    "registry",
                    space=self.ref(source) if source else None,
                    name="New space",
                    key="OTHER",
                    projects=[],
                    expected_registry={},
                )
                self.assertEqual("key_bound", error["reason"])
                self.assertEqual({"MAIN": "Атлас", "EMPTY": "Empty"}, self.spaces())
                self.assertEqual(before, self.registry_bytes())
        self.save(space=self.ref("EMPTY"), name="Free", key="FREE", projects=[])
        self.assertEqual({"MAIN": "Атлас", "FREE": "Free"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_a_second_window_cannot_rekey_between_the_store_and_the_binding(self) -> None:
        publish = window._registry_after_commit

        def competing(changes: Any) -> dict:
            self.assertEqual({"MAIN": "Main"}, self.spaces())
            error = self.refused("registry", space=self.ref("MAIN"), name="Next", key="NEXT")
            self.assertEqual("busy", error["reason"])
            return publish(changes)

        with mock.patch.object(window, "_registry_after_commit", competing):
            self.save(name="Main", key="MAIN", projects=[{"project_id": "app", "default": True}])
        self.assertEqual({"MAIN": "Main"}, self.spaces())
        self.assertEqual(("MAIN", True), self.bindings()["app"])

    def test_a_rollback_cannot_restore_the_old_key_while_the_window_commits(self) -> None:
        self.create_main()

        def commit(conn: sqlite3.Connection) -> None:
            with self.assertRaisesRegex(SystemExit, "another writer holds"):
                cli.main(["projects", "rollback"])
            conn.commit()

        with (
            mock.patch.object(window, "_commit", commit),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.save(
                space=self.ref("MAIN"),
                name="Next",
                key="NEXT",
                projects=[{"project_id": "app", "default": True}],
            )
        self.assertEqual({"NEXT": "Next"}, self.spaces())
        self.assertEqual(("NEXT", True), self.bindings()["app"])

    def _create_while_rolling_back_bindings(self, *, tool: bool) -> None:
        self.create_main()
        self.save(
            space=self.ref("MAIN"),
            name="Next",
            key="NEXT",
            projects=[{"project_id": "app", "default": True}],
        )
        attempts: list[str] = []

        def rollback_at_commit(statement: str) -> None:
            if statement == "COMMIT":
                try:
                    cli.main(["projects", "rollback"])
                except SystemExit as error:
                    attempts.append(str(error))
                else:
                    attempts.append("restored")

        payload = {"name": "New", "key": "MAIN"}
        self.conn.set_trace_callback(rollback_at_commit)
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                if tool:
                    answer = mcp_surface.run_tool_call(self.conn, "create_planning_space", payload)
                else:
                    path = "/api/planning/spaces"
                    boundary = http_surface._boundary(http_surface._POST_BOUNDARIES, path)
                    assert boundary is not None
                    with calls.bind(calls.browser(), path):
                        result = boundary.run(http_surface._Call(self.conn, path, "", {}, payload))
                    assert result is not None
                    _, answer = result
        finally:
            self.conn.set_trace_callback(None)
        self.assertEqual([], answer["projects"])
        self.assertEqual(("NEXT", True), self.bindings()["app"])
        self.assertEqual(1, len(attempts))
        self.assertIn("another writer holds", attempts[0])

    def test_plain_http_creation_guards_bindings_through_commit(self) -> None:
        self._create_while_rolling_back_bindings(tool=False)

    def test_tool_creation_guards_bindings_through_commit(self) -> None:
        self._create_while_rolling_back_bindings(tool=True)

    def test_a_busy_binding_guard_refuses_a_plain_creation_before_the_store_changes(self) -> None:
        with registry_owner.binding_guard(self.target):
            with self.assertRaisesRegex(model.PlanningError, "cannot lock project bindings"):
                mcp_surface.run_tool_call(
                    self.conn, "create_planning_space", {"name": "New", "key": "NEW"}
                )
            self.assertFalse(self.conn.in_transaction)
            self.assertEqual({}, self.spaces())

    def test_a_space_without_projects_changes_key_before_the_first_registration(self) -> None:
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.root / "empty")}):
            self.save(name="Main", key="MAIN")
            answer = self.save(space=self.ref("MAIN"), name="Next", key="NEXT")
            self.assertEqual(self.ref("NEXT"), answer["space_ref"])
            self.assertEqual({"status": "unchanged"}, answer["registry"])
            self.assertFalse(registry_owner.inventory_path().exists())
            self.assertFalse(registry_owner.projection_path().exists())
        self.assertEqual({"NEXT": "Next"}, self.spaces())

    def test_the_window_cannot_remove_a_space_while_the_command_binds_it(self) -> None:
        self.save(name="Main", key="MAIN")
        lookup = space_binding.of_space

        def bind(conn: sqlite3.Connection, space: str) -> dict[str, str]:
            reference = lookup(conn, space)
            error = self.refused("registry", space=self.ref("MAIN"), remove=True)
            self.assertEqual("busy", error["reason"])
            return reference

        with (
            mock.patch.object(space_binding, "of_space", bind),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            cli.main(["projects", "bind", "app", "--space", "MAIN"])
        self.assertEqual({"MAIN": "Main"}, self.spaces())
        self.assertEqual(("MAIN", True), self.bindings()["app"])
        self.save(space=self.ref("MAIN"), remove=True)
        self.assertIsNone(self.bindings()["app"])

    def test_a_command_cannot_bind_the_old_key_while_the_window_commits(self) -> None:
        self.save(name="Main", key="MAIN")
        before = self.registry_bytes()

        keys = iter(("MAIN", "NEXT"))

        def commit(conn: sqlite3.Connection) -> None:
            key = next(keys)
            with self.assertRaisesRegex(SystemExit, "another writer holds"):
                cli.main(["projects", "bind", "app", "--space", key])
            conn.commit()

        with (
            mock.patch.object(window, "_commit", commit),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.save(space=self.ref("MAIN"), name="Next", key="NEXT")
            self.save(space=self.ref("NEXT"), remove=True)
        self.assertEqual({}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_the_key_changes_while_no_number_is_issued_and_its_projects_follow(self) -> None:
        self.create_main()
        answer = self.save(
            space=self.ref("MAIN"),
            name="Атлас",
            key="ATLAS",
            projects=[
                {"project_id": "app", "default": False},
                {"project_id": "lib", "default": True},
            ],
        )
        self.assertEqual(self.ref("ATLAS"), answer["space_ref"])
        self.assertEqual({"status": "written"}, answer["registry"])
        self.assertEqual({"ATLAS": "Атлас"}, self.spaces())
        self.assertEqual(
            {"app": ("ATLAS", False), "docs": None, "lib": ("ATLAS", True), "loose": None},
            self.bindings(),
        )

    def test_the_key_does_not_change_once_a_number_is_issued(self) -> None:
        self.create_main()
        self.issue_a_number("MAIN")
        before = self.registry_bytes()
        self.assertTrue(window.form_read(self.conn, {"space": ["MAIN"]})["space"]["key_locked"])
        self.refused(
            "key_issued",
            space=self.ref("MAIN"),
            name="Атлас",
            key="ATLAS",
            projects=[{"project_id": "app", "default": True}],
        )
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_a_refused_registry_rolls_the_key_change_back(self) -> None:
        self.create_main()
        before = self.registry_bytes()
        with registry_owner._lock(self.target):
            error = self.refused(
                "registry",
                space=self.ref("MAIN"),
                name="Renamed",
                key="ATLAS",
                projects=[{"project_id": "app", "default": True}],
            )
        self.assertEqual("busy", error["reason"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    def test_a_store_that_refuses_its_commit_gets_the_registry_put_back(self) -> None:
        self.create_main()
        bindings = self.bindings()
        before = self.registry_bytes()
        failing = mock.patch.object(
            window, "_commit", side_effect=sqlite3.OperationalError("disk I/O error")
        )
        with failing:
            error = self.refused(
                "store_refused",
                space=self.ref("MAIN"),
                name="Атлас",
                key="ATLAS",
                projects=[
                    {"project_id": "app", "default": True},
                    {"project_id": "docs", "default": False},
                ],
            )
        self.assertIn("disk I/O error", error["message"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual(bindings, self.bindings())
        self.assertEqual(before, self.registry_bytes())

    def names(self) -> dict[str, str]:
        return {
            entry["project_id"]: entry["display_name"]
            for entry in registry_owner.read_inventory(self.inventory)
        }

    def another_writer(self, when: str, project_id: str, name: str) -> Any:
        """The registry step with another command's rename landing just before or after it."""

        own = window._write

        def rename() -> None:
            registry_owner.update(
                self.inventory, self.target, [registry_owner.Edit(project_id, name=name)]
            )

        def write(changes: Any) -> Any:
            if when == "before":
                rename()
            written = own(changes)
            if when == "after":
                rename()
            return written

        return mock.patch.object(window, "_write", write)

    def test_a_failed_commit_puts_back_its_own_write_and_keeps_another_writers(self) -> None:
        self.create_main()
        bindings = self.bindings()
        saves = {
            "edited": {
                "space": self.ref("MAIN"),
                "name": "Атлас",
                "key": "ATLAS",
                "projects": [
                    {"project_id": "app", "default": True},
                    {"project_id": "docs", "default": False},
                ],
            },
            "removed": {"space": self.ref("MAIN"), "remove": True},
        }
        failing = mock.patch.object(
            window, "_commit", side_effect=sqlite3.OperationalError("disk I/O error")
        )
        for operation, payload in saves.items():
            for when in ("before", "after"):
                with self.subTest(operation=operation, when=when):
                    renamed = f"Loose {operation} {when}"
                    with failing, self.another_writer(when, "loose", renamed):
                        self.refused("store_refused", **payload)
                    self.assertEqual({"MAIN": "Атлас"}, self.spaces())
                    self.assertEqual(bindings, self.bindings())
                    self.assertEqual(renamed, self.names()["loose"])

    def test_a_failed_commit_does_not_overwrite_a_later_change_to_a_project_it_moved(self) -> None:
        self.create_main()
        failing = mock.patch.object(
            window, "_commit", side_effect=sqlite3.OperationalError("disk I/O error")
        )
        with failing, self.another_writer("after", "app", "App renamed meanwhile"):
            error = self.refused(
                "registry_diverged",
                space=self.ref("MAIN"),
                name="Атлас",
                key="ATLAS",
                projects=[{"project_id": "app", "default": True}],
            )
        self.assertIn("disk I/O error", error["message"])
        self.assertIn("app", error["message"])
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual("App renamed meanwhile", self.names()["app"])
        self.assertEqual(("ATLAS", True), self.bindings()["app"])

    # -- removing -------------------------------------------------------------

    def test_an_empty_space_is_removed_and_its_projects_stay_registered(self) -> None:
        self.create_main()
        answer = self.save(space=self.ref("MAIN"), remove=True)
        self.assertEqual(
            {"operation": "removed", "space": None, "space_ref": None},
            {key: answer[key] for key in ("operation", "space", "space_ref")},
        )
        self.assertEqual({}, self.spaces())
        self.assertEqual({"app": None, "docs": None, "lib": None, "loose": None}, self.bindings())
        self.assertEqual(0, self.conn.execute("SELECT COUNT(*) FROM workflows").fetchone()[0])

    def test_a_space_with_work_is_not_removed(self) -> None:
        self.create_main()
        self.issue_a_number("MAIN")
        before = self.registry_bytes()
        self.assertEqual(1, window.form_read(self.conn, {"space": ["MAIN"]})["space"]["work_items"])
        self.refused("space_not_empty", space=self.ref("MAIN"), remove=True)
        self.assertEqual({"MAIN": "Атлас"}, self.spaces())
        self.assertEqual(before, self.registry_bytes())

    # -- who and where ----------------------------------------------------------

    def test_only_the_owner_saves_and_only_a_space_of_the_main_store(self) -> None:
        self.create_main()
        with self.assertRaises(Exception) as caught:
            window.save(self.conn, {"name": "Agent's", "projects": []})
        status, body = http_surface._space_window_error(caught.exception)
        self.assertEqual((403, "owner_only"), (status, body["error"]["code"]))
        other = {"data_scope_id": "33333333-3333-4333-8333-333333333333", "space_key": "MAIN"}
        self.refused("not_main_store", space=other, name="Атлас", projects=[])
        self.refused("space_missing", space=self.ref("NONE"), name="Атлас", projects=[])

    def test_the_write_has_a_boundary_of_its_own_ahead_of_plannings(self) -> None:
        boundary = http_surface._boundary(http_surface._POST_BOUNDARIES, window.WRITE_PATH)
        assert boundary is not None
        self.assertIs(http_surface._Commit.DOMAIN, boundary.commit)
        self.assertIs(http_surface._space_window_error, boundary.errors)
        self.assertIsNone(api.handle_post(self.conn, window.WRITE_PATH, {}))

    # -- the reads ----------------------------------------------------------------

    def test_the_reads_name_every_project_the_key_and_what_may_still_change(self) -> None:
        self.create_main()
        projects = api.handle_get(self.conn, "/api/planning/projects", {})
        assert projects is not None
        listed = {entry["project_id"]: entry for entry in projects[1]["projects"]}
        self.assertEqual({"status": "available", "reason": ""}, projects[1]["registry"])
        self.assertEqual(self.ref("MAIN"), listed["app"]["space"])
        self.assertTrue(listed["app"]["default"])
        self.assertIsNone(listed["loose"]["space"])
        self.assertEqual(str(self.root / "loose"), listed["loose"]["root"])

        self.assertEqual(
            {"key": "MW", "refusal": None}, window.key_read(self.conn, {"name": ["Main work"]})
        )
        self.assertEqual(
            {"key": "MAI", "refusal": None}, window.key_read(self.conn, {"name": ["Main"]})
        )
        form = window.form_read(self.conn, {"space": ["MAIN"]})
        self.assertEqual(
            {"name": "Атлас", "key": "MAIN", "key_locked": False, "work_items": 0}, form["space"]
        )
        self.assertEqual(form["workflow"], window.form_read(self.conn, {})["workflow"])
        self.assertEqual(9, form["workflow"]["states"])


if __name__ == "__main__":
    unittest.main()
