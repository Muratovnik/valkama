"""What the command line does with each of its commands.

This surface had no coverage at all. It is reached in production only through
a subprocess -- the desktop app and the gate both run `valkama.py` rather than
importing it -- so a whole-suite pass said nothing about the
hundred and thirty statements here, and neither did the green board it printed.

Every case runs against a throwaway store in a temporary home. The owner's
board is never a subject: this repository can destroy it.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from server import cli, mcp_surface, store, store_backups
from server.hooks import ingest
from server.ops import configuration
from server.planning import read_model, service
from server.projects import scopes
from server.telemetry import liveness, usage_collect
from tests import usage_fixtures

SPACE_NAME = "Command Line"
SPACE_KEY = "COM"


class CliTestCase(unittest.TestCase):
    def setUp(self) -> None:
        # Each command opens its own connection and never closes it, because
        # the process it normally runs in is about to exit. In-process that
        # leaves a handle Windows will not let the cleanup delete.
        self.home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.home.cleanup)
        self.database = os.path.join(self.home.name, "valkama.sqlite3")
        patch = mock.patch.dict(
            os.environ,
            {
                "VALKAMA_DB": self.database,
                "USERPROFILE": self.home.name,
                "HOME": self.home.name,
            },
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name=SPACE_NAME, key=SPACE_KEY)
        self.conn.commit()

    def item(self, title: str, **fields) -> str:
        """One work item, returning the reference a command would name."""

        created = service.create_work_item(self.conn, space=SPACE_KEY, title=title, **fields)
        self.conn.commit()
        return str(created["reference"])

    def invoke(self, *argv: str) -> str:
        """One command line, with whatever it printed."""
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            cli.main(list(argv))
        return stream.getvalue()


class SpaceReportingTests(CliTestCase):
    def test_summary_names_the_space_its_states_and_what_is_ready(self) -> None:
        self.item("an untriaged item")
        self.item("a ready item", state="ready", acceptance="assignment")
        started = self.item("an item in flight")
        service.claim_work_item(self.conn, started, author="agent-one")
        self.conn.commit()
        output = self.invoke("summary", "--space", SPACE_KEY)
        self.assertIn(f"space '{SPACE_NAME}'", output)
        # Claiming starts an item, so one is in triage, one ready and one under way.
        self.assertIn("Triage 1, Ready 1, Dev 1", output)
        # Only accepted work in a ready state is there to take; triage is not.
        taken = output.split("- ready to take", 1)[1].splitlines()[0]
        self.assertIn("a ready item", taken)
        self.assertNotIn("an untriaged item", taken)

    def test_summary_reports_an_epic(self) -> None:
        epic = self.item("an umbrella", kind="goal")
        self.item("a child", parent=epic)
        output = self.invoke("summary", "--space", SPACE_KEY)
        self.assertIn("goals:", output)
        self.assertIn("an umbrella", output)

    def test_summary_reports_who_holds_what(self) -> None:
        held = self.item("claimed and quiet")
        service.claim_work_item(self.conn, held, author="agent-one")
        self.conn.commit()
        output = self.invoke("summary", "--space", SPACE_KEY)
        self.assertIn("held:", output)
        self.assertIn("agent-one", output)

    def test_summary_says_so_when_there_is_no_space_at_all(self) -> None:
        self.conn.execute("DELETE FROM planning_spaces")
        self.conn.commit()
        self.assertIn("no planning space", self.invoke("summary"))


class ScopeTests(CliTestCase):
    def second_store(self) -> str:
        path = os.path.join(self.home.name, "other.sqlite3")
        with mock.patch.dict(os.environ, {"VALKAMA_DB": path}):
            connection = store.connect()
            service.create_planning_space(connection, name="Elsewhere")
            connection.commit()
            connection.close()
        return path

    def test_scopes_lists_the_primary_store_as_text_and_as_json(self) -> None:
        text = self.invoke("scopes")
        self.assertIn(scopes.PRIMARY_SCOPE, text)
        payload = json.loads(self.invoke("scopes", "--json"))
        self.assertEqual([scopes.PRIMARY_SCOPE], [scope["name"] for scope in payload["scopes"]])

    def test_attaching_a_store_adds_it_and_detaching_takes_it_away(self) -> None:
        path = self.second_store()
        self.assertEqual(
            [scopes.PRIMARY_SCOPE, "other"], json.loads(self.invoke("attach", "other", path))
        )
        # The listing names a space by its key, which is what stays stable.
        self.assertIn("other#ELS", self.invoke("scopes"))
        self.assertEqual([scopes.PRIMARY_SCOPE], json.loads(self.invoke("detach", "other")))

    def test_a_copy_of_a_store_on_the_list_is_marked_set_aside_and_hides_nothing(self) -> None:
        """A list written before `attach` refused a copy may still carry one.

        The copy carries the identity of the store it was taken from, so it is set aside:
        the listing says so in its place of "ok" and lists none of its spaces, and the
        spaces of the store read in its place stay listed, a space the copy lacks too.
        """

        other = self.second_store()
        copy_of_primary = store.copy_store(self.database, os.path.join(self.home.name, "a"))
        copy_of_other = store.copy_store(other, os.path.join(self.home.name, "b"))
        service.create_planning_space(self.conn, name="Later", key="LAT")
        self.conn.commit()
        scopes.save(
            self.database,
            [
                {"name": "mine", "path": copy_of_primary},
                {"name": "other", "path": other},
                {"name": "theirs", "path": copy_of_other},
            ],
        )

        # Neither detail calls the file a copy: an original can be set aside behind its
        # copy, and the files cannot tell which is which.
        behind_primary = (
            "carries the same store as the main store 'personal', which is read instead"
        )
        behind_other = (
            "carries the same store as 'other', which is read instead;"
            " if 'other' is the copy, detach it"
        )
        lines = {line.split()[0]: line for line in self.invoke("scopes").splitlines()}
        self.assertIn(f"SET ASIDE: {behind_primary}  ", lines["mine"])
        self.assertIn(f"SET ASIDE: {behind_other}  ", lines["theirs"])
        self.assertIn(" ok ", lines["other"])
        self.assertNotIn("SET ASIDE", lines[scopes.PRIMARY_SCOPE])
        self.assertEqual(
            {"personal#COM:", "personal#LAT:", "other#ELS:"},
            {key for key in lines if "#" in key},
        )

        payload = json.loads(self.invoke("scopes", "--json"))
        by_name = {scope["name"]: scope for scope in payload["scopes"]}
        self.assertEqual(["personal", "mine", "other", "theirs"], list(by_name))
        self.assertEqual(
            (False, "store_ambiguous", behind_primary),
            (by_name["mine"]["available"], by_name["mine"]["reason"], by_name["mine"]["detail"]),
        )
        self.assertEqual(
            (False, "store_ambiguous", behind_other),
            (
                by_name["theirs"]["available"],
                by_name["theirs"]["reason"],
                by_name["theirs"]["detail"],
            ),
        )
        for name in (scopes.PRIMARY_SCOPE, "other"):
            self.assertEqual((True, None), (by_name[name]["available"], by_name[name]["reason"]))
        self.assertEqual(
            {("personal", "COM"), ("personal", "LAT"), ("other", "ELS")},
            {(space["scope"], space["key"]) for space in payload["planning_spaces"]},
        )

    def test_a_file_replaced_by_another_store_is_marked_and_read_as_neither(self) -> None:
        other = self.second_store()
        self.invoke("attach", "other", other)
        replacement = os.path.join(self.home.name, "replacement.sqlite3")
        with mock.patch.dict(os.environ, {"VALKAMA_DB": replacement}):
            connection = store.connect()
            service.create_planning_space(connection, name="Newcomer")
            connection.commit()
            connection.close()
        os.replace(replacement, other)

        detail = "the file holds another store than the one attached as 'other', not read"
        lines = {line.split()[0]: line for line in self.invoke("scopes").splitlines()}
        self.assertIn(f"SET ASIDE: {detail}", lines["other"])
        self.assertEqual({"personal#COM:"}, {key for key in lines if "#" in key})
        payload = json.loads(self.invoke("scopes", "--json"))
        [entry] = [scope for scope in payload["scopes"] if scope["name"] == "other"]
        self.assertEqual(
            (False, "store_replaced", detail),
            (entry["available"], entry["reason"], entry["detail"]),
        )

    def test_a_refused_attach_detach_or_listing_is_a_message_not_a_traceback(self) -> None:
        copy = store.copy_store(self.database, os.path.join(self.home.name, "a"))

        def broken_list() -> None:
            with open(scopes.registry_path(self.database), "w", encoding="utf-8") as handle:
                handle.write("{not json")

        for argv, message, before in (
            (("attach", "mine", copy), "attach: that database file carries the same store", None),
            (("detach", "nowhere"), "no attached scope named 'nowhere'", None),
            (("scopes",), "scopes: cannot read the scope registry", broken_list),
        ):
            if before is not None:
                before()
            with self.subTest(command=argv[0]), self.assertRaises(SystemExit) as refused:
                self.invoke(*argv)
            self.assertIsInstance(refused.exception.code, str)
            self.assertIn(message, str(refused.exception.code))


class ConfigurationReportTests(CliTestCase):
    """The report names the author in use, not only the layer it came from."""

    def author_row(self) -> dict:
        reading = json.loads(self.invoke("config", "--json"))
        return next(item for item in reading["settings"] if item["key"] == "author")

    def test_with_nothing_set_the_author_in_use_is_the_planning_default(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("VALKAMA_AUTHOR", None)
            row = self.author_row()
        self.assertEqual(("agent", "default"), (row["effective"], row["source"]))

    def test_the_environment_author_is_the_one_in_use(self) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_AUTHOR": "codex"}):
            row = self.author_row()
        self.assertEqual(("codex", "environment"), (row["effective"], row["source"]))


class ConsoleEncodingTests(CliTestCase):
    def test_output_stays_utf8_when_the_console_says_otherwise(self) -> None:
        # Card #292: `summary` printed an arrow out of a title and raised
        # UnicodeEncodeError whenever a CP1251 console had its stdout
        # redirected -- which is exactly how the session hooks run it. A real
        # child process, because the defect is in what the encoder does at the
        # stream, and nothing in-process reproduces that.
        # Ready, so the summary lists it among the work to take.
        self.item("переход → готово", state="ready", acceptance="assignment")
        finished = subprocess.run(
            [sys.executable, os.path.join(ROOT, "valkama.py"), "summary", "--space", SPACE_KEY],
            capture_output=True,
            env={**os.environ, "PYTHONIOENCODING": "cp1251"},
            check=False,
        )
        self.assertEqual(0, finished.returncode, finished.stderr[:400])
        self.assertIn("переход → готово", finished.stdout.decode("utf-8"))


class ExportTests(CliTestCase):
    def setUp(self) -> None:
        super().setUp()
        service.create_planning_space(self.conn, name="Other", key="OTH")
        service.create_work_item(self.conn, space="OTH", title="not in the narrowed export")
        self.item("in the narrowed export")
        self.target = os.path.join(self.home.name, "export.json")

    def test_export_refuses_the_open_store_and_its_sidecars(self) -> None:
        self.conn.close()
        database = Path(self.database)
        child = database.parent / "sub"
        child.mkdir()
        for suffix in (
            "",
            "-wal",
            "-shm",
            "-journal",
            ".migration.lock",
            ".migration.holder",
            ".runner.lock",
            ".quota-poll.lock",
            ".transcript-sweep.lock",
        ):
            target = child / ".." / (database.name + suffix)
            with self.subTest(suffix=suffix), self.assertRaisesRegex(SystemExit, "store"):
                self.invoke("export", "--output", str(target))
        with contextlib.closing(store.connect()) as reopened:
            self.assertEqual(2, reopened.execute("SELECT COUNT(*) FROM work_items").fetchone()[0])
        Path(self.target).write_text("previous", encoding="utf-8")
        self.invoke("export", "--output", self.target)
        self.assertEqual(
            2, len(json.loads(Path(self.target).read_bytes())["planning"]["work_items"])
        )

    def test_export_keeps_the_migration_lock_beside_a_store_alias(self) -> None:
        self.conn.close()
        alias = Path(self.home.name) / "alias.db"
        try:
            alias.symlink_to(self.database)
        except OSError as error:
            self.skipTest(f"cannot make a file symlink: {error}")
        lock = Path(f"{alias}.migration.lock")
        with mock.patch.dict(os.environ, {"VALKAMA_DB": str(alias)}):
            self.invoke("export")
            original = lock.read_bytes()
            with self.assertRaisesRegex(SystemExit, "store"):
                self.invoke("export", "--output", str(lock))
            self.assertEqual(original, lock.read_bytes())

    def test_export_preserves_the_stores_own_side_databases(self) -> None:
        liveness.tick(self.database, 1_800_000_000)
        alive = Path(liveness.path_for(self.database))
        snapshot = alive.read_bytes()
        counters = ".tunnel-misses-" + "b" * 32
        for suffix in (
            ".liveness",
            ".liveness-journal",
            ".landed",
            counters,
            counters + "-wal",
            ".quota-poll.json",
        ):
            with self.subTest(suffix=suffix), self.assertRaisesRegex(SystemExit, "store"):
                self.invoke("export", "--output", self.database + suffix)
        self.assertEqual(snapshot, alive.read_bytes())
        self.assertTrue(liveness.intervals(self.database))
        self.invoke("export", "--output", self.database + ".json")

    def test_bare_store_filename_works_for_creation_and_reopening(self) -> None:
        with (
            contextlib.chdir(self.home.name),
            mock.patch.dict(os.environ, {"VALKAMA_DB": "tiny.sqlite3"}),
        ):
            with contextlib.closing(store.connect()) as connection:
                service.create_planning_space(connection, key="NEW", name="Relative path")
                connection.commit()
            self.invoke("export", "--output", self.target)
            spaces = json.loads(Path(self.target).read_bytes())["planning"]["planning_spaces"]
            self.assertEqual(["NEW"], [space["key"] for space in spaces])
            with self.assertRaisesRegex(SystemExit, "store"):
                self.invoke("export", "--output", "./tiny.sqlite3")

    def test_without_output_the_export_goes_to_stdout_as_before(self) -> None:
        payload = json.loads(self.invoke("export"))
        self.assertEqual(
            {"COM", "OTH"}, {space["key"] for space in payload["planning"]["planning_spaces"]}
        )
        self.assertNotIn("space_filter", payload)

    def test_one_space_to_a_file_prints_only_a_summary(self) -> None:
        output = self.invoke("export", "--space", SPACE_KEY, "--output", self.target)
        self.assertEqual(
            f"wrote {os.path.abspath(self.target)}: 1 planning space(s) ({SPACE_KEY}),"
            " 1 work item(s)\n",
            output,
        )
        with open(self.target, encoding="utf-8") as handle:
            payload = json.load(handle)
        self.assertEqual([SPACE_KEY], payload["space_filter"])
        self.assertEqual(
            ["in the narrowed export"],
            [item["title"] for item in payload["planning"]["work_items"]],
        )

    def test_the_space_option_repeats(self) -> None:
        payload = json.loads(self.invoke("export", "--space", SPACE_KEY, "--space", "OTH"))
        self.assertEqual(["COM", "OTH"], sorted(payload["space_filter"]))
        self.assertEqual(2, len(payload["planning"]["work_items"]))

    def test_an_unknown_space_exits_non_zero_and_writes_nothing(self) -> None:
        with self.assertRaises(SystemExit) as stopped:
            self.invoke("export", "--space", "NOPE", "--output", self.target)
        self.assertIn("no planning space named NOPE", str(stopped.exception.code))
        self.assertFalse(os.path.exists(self.target))

    def test_an_unwritable_output_exits_non_zero(self) -> None:
        missing = os.path.join(self.home.name, "absent", "export.json")
        with self.assertRaises(SystemExit) as stopped:
            self.invoke("export", "--output", missing)
        self.assertIn("cannot write", str(stopped.exception.code))


class ItemTests(CliTestCase):
    def read(self, *arguments: str) -> tuple[list[dict], str, int]:
        """What `item` prints, what it says beside it, and its exit code."""

        said = io.StringIO()
        out = io.StringIO()
        code = 0
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(said):
            try:
                cli.main(["item", *arguments])
            except SystemExit as stopped:
                assert isinstance(stopped.code, int), stopped.code
                code = stopped.code
        return [json.loads(line) for line in out.getvalue().splitlines()], said.getvalue(), code

    def test_items_are_printed_in_the_order_named_as_the_tool_answers_them(self) -> None:
        first = self.item("Первая задача", description="Что сделать\nи как")
        second = self.item("Second")
        service.set_checklist(self.conn, first, ["One", "Two"])
        service.comment_work_item(self.conn, first, "Said", author="someone")
        self.conn.commit()
        version_before = self.conn.execute("PRAGMA data_version").fetchone()[0]

        rows, said, code = self.read(second, first)
        self.assertEqual(([second, first], "", 0), ([row["reference"] for row in rows], said, code))
        self.assertEqual("Что сделать\nи как", rows[1]["description"])
        self.assertEqual(["One", "Two"], [step["text"] for step in rows[1]["checklist"]])
        self.assertNotIn("comments", rows[1])

        for parts in (["card"], ["card", "comments", "questions"]):
            answer = mcp_surface.call_tool(
                self.conn, "get_work_item", {"id": first, "parts": parts}, meta={}
            )
            self.assertEqual([answer], self.read(first, "--parts", ", ".join(parts))[0])
        self.assertEqual(version_before, self.conn.execute("PRAGMA data_version").fetchone()[0])

    def test_the_exit_code_tells_a_missing_item_a_closed_store_and_a_wrong_call_apart(self) -> None:
        here = self.item("Here")
        self.conn.commit()
        missing = f"{SPACE_KEY}-999"
        rows, said, code = self.read(missing, here)
        self.assertEqual(([here], cli.ITEM_NOT_FOUND), ([row["reference"] for row in rows], code))
        self.assertIn(missing, said)
        self.assertEqual(2, self.read(here, "--parts", "nothing")[2])
        self.assertEqual(2, self.read("not a reference")[2])
        absent = os.path.join(self.home.name, "absent.sqlite3")
        with mock.patch.dict(os.environ, {"VALKAMA_DB": absent}):
            self.assertEqual(([], cli.STORE_UNREADABLE), self.read(here)[::2])
        self.assertFalse(os.path.exists(absent))
        with mock.patch.dict(os.environ, {"VALKAMA_PROTECTED_STORE": os.environ["VALKAMA_DB"]}):
            self.assertEqual(([], cli.STORE_UNREADABLE), self.read(here)[::2])


class TriageExportTests(CliTestCase):
    def rows(self) -> list[dict]:
        output = self.invoke("triage", "export", "--space", SPACE_KEY)
        return [json.loads(line) for line in output.splitlines()]

    def test_inventory_uses_the_mcp_stack_order_and_leaves_the_store_untouched(self) -> None:
        parent = self.item(
            "Принятая цель",
            kind="goal",
            acceptance="assignment",
            source="docs/plan.md#kb:plan",
        )
        description = "Сбой при сохранении\n" * 50
        under_parent = self.item(
            "Проверка сохранения",
            parent=parent,
            state="triage",
            priority="high",
            labels=["storage"],
            description=description,
            source="docs/plan.md#kb:save",
        )
        proposal = self.item("A goal awaiting acceptance", kind="goal")
        below_proposal = self.item("Unaccepted goal's work", parent=proposal)
        marked = self.item("Already reviewed")
        service.mark_triage(self.conn, marked, True, author="reviewer")
        service.link_work_items(self.conn, under_parent, proposal, "relates-to")
        service.create_planning_space(self.conn, name="Elsewhere", key="ELS")
        elsewhere = service.create_work_item(self.conn, space="ELS", title="Another space")
        for index in range(229):
            service.create_work_item(self.conn, space=SPACE_KEY, title=f"Finding {index}")
        self.conn.commit()
        version_before = self.conn.execute("PRAGMA data_version").fetchone()[0]

        rows = self.rows()

        self.assertEqual(231, len(rows))
        references = [row["reference"] for row in rows]
        first_page = service.list_work_items_page(self.conn, space=SPACE_KEY, triage_stack="unseen")
        self.assertTrue(first_page["truncated"])
        last_page = service.list_work_items_page(
            self.conn, space=SPACE_KEY, triage_stack="unseen", offset=first_page["next_offset"]
        )
        self.assertFalse(last_page["truncated"])
        listed = first_page["work_items"] + last_page["work_items"]
        self.assertEqual([row["reference"] for row in listed], references)
        self.assertEqual(len(references), len(set(references)))
        self.assertFalse({parent, below_proposal, marked, elsewhere["reference"]} & set(references))
        card = read_model.card(self.conn, read_model.item_row(self.conn, under_parent))
        row = rows[references.index(under_parent)]
        for field in (
            "reference",
            "priority",
            "labels",
            "parent",
            "projects",
            "source",
            "state",
            "revision",
        ):
            self.assertEqual(card[field], row[field], field)
        self.assertEqual("Принятая цель", row["parent_title"])
        self.assertEqual("docs/plan.md#kb:plan", row["parent_source"])
        self.assertEqual(card["description"][:600], row["description"])
        self.assertEqual(len(card["description"]), row["description_chars"])
        self.assertEqual(
            read_model.links(
                self.conn, read_model.item_row(self.conn, under_parent)["work_item_id"]
            ),
            row["links"],
        )
        self.assertEqual(version_before, self.conn.execute("PRAGMA data_version").fetchone()[0])

    def test_hint_can_find_an_accepted_repeat_and_surface_ambiguous_neighbors(self) -> None:
        accepted = self.item(
            "Dental compressor pressure gauge freezes",
            acceptance="assignment",
        )
        repeat = self.item("Dental compressor pressure gauge freezes")
        ambiguous = self.item("Elevator door latches stall")
        first = self.item("Elevator door latches stall after reset")
        second = self.item("Elevator door latches stall when cold")
        service.link_work_items(self.conn, repeat, ambiguous, "relates-to")
        self.conn.commit()

        by_ref = {row["reference"]: row for row in self.rows()}
        self.assertNotIn(accepted, by_ref)
        self.assertEqual(
            [{"reference": accepted, "title": "Dental compressor pressure gauge freezes"}],
            by_ref[repeat]["similar"],
        )
        self.assertEqual(
            {first, second}, {hint["reference"] for hint in by_ref[ambiguous]["similar"]}
        )
        self.assertEqual({ambiguous}, {end["reference"] for end in by_ref[repeat]["links"]})
        self.assertIsNone(by_ref[repeat]["parent"])

    def test_check_exits_nonzero_until_the_proposals_have_arrived(self) -> None:
        item = self.item("Экспорт теряет строку", description="- one\n- two")
        self.assertEqual(["one", "two"], self.rows()[0]["points"])
        proposals = Path(self.home.name) / "proposals.jsonl"
        proposal = {
            "reference": item,
            "revision": service.get_work_item(self.conn, item)["revision"],
            "priority": "low",
            "labels": ["экспорт"],
            "action": "mark_seen",
        }
        proposals.write_text(json.dumps(proposal, ensure_ascii=False) + "\n\n", encoding="utf-8")
        command = ("triage", "check", "--space", SPACE_KEY, str(proposals))
        printed, said = io.StringIO(), io.StringIO()
        with (
            contextlib.redirect_stdout(printed),
            contextlib.redirect_stderr(said),
            self.assertRaises(SystemExit) as left,
        ):
            cli.main(list(command))
        self.assertEqual(1, left.exception.code)
        row = json.loads(printed.getvalue())
        self.assertEqual({"labels_add": ["экспорт"], "priority": "low"}, row["update"])
        self.assertIn("1 proposals: write 1", said.getvalue())

        service.update_work_item(self.conn, item, labels_add=["экспорт"], priority="low")
        service.mark_triage(self.conn, item, True, author="reviewer")
        self.conn.commit()
        self.assertEqual("", self.invoke(*command))
        proposals.write_text("{", encoding="utf-8")
        with self.assertRaisesRegex(SystemExit, "triage check: "):
            self.invoke(*command)

    def test_empty_space_prints_nothing_and_a_refusal_exits_nonzero(self) -> None:
        self.assertEqual("", self.invoke("triage", "export", "--space", SPACE_NAME))
        with self.assertRaisesRegex(SystemExit, "triage export: no planning space named ABSENT"):
            self.invoke("triage", "export", "--space", "ABSENT")
        absent = str(Path(self.home.name) / "missing.sqlite3")
        with mock.patch.dict(os.environ, {"VALKAMA_DB": absent}):
            with self.assertRaisesRegex(SystemExit, "triage export: unable to open database file"):
                self.invoke("triage", "export", "--space", SPACE_KEY)
        self.assertFalse(Path(absent).exists())


class RoutingTests(CliTestCase):
    def test_capabilities_advertises_only_commands_the_parser_implements(self) -> None:
        payload = json.loads(self.invoke("capabilities"))
        for command in payload["commands"]:
            with self.subTest(command=command), self.assertRaises(SystemExit) as stopped:
                self.invoke(command, "--help")
            self.assertEqual(0, stopped.exception.code)

    def test_capabilities_names_the_port_and_the_address_to_register_the_display_hook_on(
        self,
    ) -> None:
        with mock.patch.dict(os.environ, {"VALKAMA_PORT": "9123"}):
            http = json.loads(self.invoke("capabilities"))["interfaces"]["http"]
        self.assertEqual(9123, http["port"])
        self.assertEqual(
            "http://127.0.0.1:9123/api/hooks/message-display",
            http["hooks"]["claude"]["MessageDisplay"],
        )

    def test_capabilities_names_the_status_line_command_and_its_interface(self) -> None:
        named = json.loads(self.invoke("capabilities"))["interfaces"]["statusline"]
        self.assertEqual({"command": "statusline", "version": 1}, named)

    def test_runtime_prints_the_identity_a_new_server_would_expose(self) -> None:
        identity = json.loads(self.invoke("runtime"))
        self.assertIn("backend", identity)

    def test_no_command_starts_the_mcp_surface(self) -> None:
        # The default route, and the one the MCP registrations rely on.
        with mock.patch.object(cli, "mcp_main") as started:
            self.invoke()
        started.assert_called_once_with()

    def test_scoped_reader_takes_precedence_over_the_tunnel(self) -> None:
        with (
            mock.patch.object(cli, "mcp_main") as main,
            mock.patch("server.mcp_surface.read_space_main") as read,
        ):
            self.invoke("mcp", "--via-tunnel", "--read-space", "MAIN")
            read.assert_called_once_with("MAIN")
            main.assert_not_called()
            self.invoke("mcp", "--via-tunnel")
            main.assert_called_once_with(via_tunnel=True)

    def test_on_demand_propagates_origin_and_exit_status(self) -> None:
        origin = "http://127.0.0.1:5173"
        with (
            mock.patch.object(cli.on_demand, "run", return_value=7) as run,
            self.assertRaises(SystemExit) as stopped,
        ):
            self.invoke("serve", "--on-demand", "--port", "9000", "--development-origin", origin)
        run.assert_called_once_with(9000, development_origin=origin, collect=False)
        self.assertEqual(7, stopped.exception.code)

    def test_serve_passes_the_port_it_was_given(self) -> None:
        with mock.patch.object(cli, "serve_main") as served:
            self.invoke("serve", "--port", "9999")
        served.assert_called_once_with(9999, development_origin=None)

    def test_serve_listens_where_a_work_item_address_points_by_default(self) -> None:
        with mock.patch.object(cli, "serve_main") as served:
            self.invoke("serve")
        served.assert_called_once_with(configuration.DEFAULT_LISTENER_PORT, development_origin=None)


class UsageRebuildTests(CliTestCase):
    """`usage rebuild` over one session the reader has read: a prompt, a script, an answer."""

    def setUp(self) -> None:
        super().setUp()
        transcript = Path(self.home.name) / "projects" / "sess-cli.jsonl"
        self.conn.execute(
            "INSERT INTO sessions(id, client, transcript_path, status, started_at, last_seen)"
            " VALUES ('sess-cli', 'claude', ?, 'active', ?, ?)",
            (str(transcript), usage_fixtures.stamp(0), usage_fixtures.stamp(0)),
        )
        self.conn.commit()
        for minute in range(61):
            liveness.tick(self.database, usage_fixtures.epoch(minute * 60))
        run = usage_fixtures.ClaudeRun(transcript, "sess-cli")
        run.prompt(0)
        run.reply(10, tools=(("t1", "Bash"),))
        run.result(610, "t1")
        run.end_turn(620)
        reader = ingest.open_light(self.database, store.STORE_SCHEMA_VERSION)
        self.addCleanup(reader.close)
        usage_collect.Collector(reader, self.database).run_pass(print, 30.0)
        self.backups = os.path.join(self.home.name, "backups")

    def counted(self) -> list:
        return [
            tuple(row)
            for row in self.conn.execute(
                "SELECT id, work_item_id, seconds, output_tokens FROM usage_segments ORDER BY id"
            )
        ]

    def late_attention(self) -> None:
        """A permission request the reader never saw, which takes the call's wait off the work."""

        self.conn.execute(
            "INSERT INTO execution_events(event_uid, kind, identity_state, identity_source,"
            " session_id, received_at) VALUES ('a1', 'attention', 'confirmed', 'hook', ?, ?)",
            ("sess-cli", usage_fixtures.stamp(20)),
        )
        self.conn.commit()

    def test_one_run_with_nothing_changed_reports_its_totals_unchanged(self) -> None:
        before = self.counted()
        output = self.invoke("usage", "rebuild", "--session", "sess-cli")
        self.assertIn("usage rebuild: rebuilt 1 run(s), refused 0", output)
        self.assertIn("sess-cli: rebuilt, totals unchanged", output)
        self.assertEqual([row[1:] for row in before], [row[1:] for row in self.counted()])
        self.assertFalse(os.path.isdir(self.backups))

    def test_a_dry_run_prints_the_differences_and_writes_nothing(self) -> None:
        self.late_attention()
        before = self.counted()
        output = self.invoke("usage", "rebuild", "--session", "sess-cli", "--dry-run")
        self.assertIn("would rebuild 1 run(s)", output)
        self.assertIn("seconds 620.0 -> 30.0", output)
        self.assertIn("human_seconds 0.0 -> 590.0", output)
        self.assertIn("dry run: nothing was rebuilt", output)
        self.assertEqual(before, self.counted())
        payload = json.loads(
            self.invoke("usage", "rebuild", "--session", "sess-cli", "--dry-run", "--json")
        )
        (run,) = payload["runs"]
        self.assertEqual((620.0, 30.0), (run["before"]["seconds"], run["after"]["seconds"]))
        self.assertEqual(before, self.counted())

    def test_every_run_takes_a_snapshot_with_the_liveness_file_first(self) -> None:
        self.late_attention()
        output = self.invoke("usage", "rebuild", "--all")
        self.assertIn("rebuilt 1 run(s), refused 0", output)
        (snapshot,) = [name for name in os.listdir(self.backups) if name.endswith(".sqlite3")]
        self.assertIn(f"snapshot: {os.path.join(self.backups, snapshot)}", output)
        self.assertTrue(os.path.isfile(os.path.join(self.backups, f"{snapshot}.liveness")))
        self.assertEqual(30.0, sum(row[2] for row in self.counted()))

    def test_a_refusal_is_printed_and_exits_non_zero(self) -> None:
        os.remove(liveness.path_for(self.database))
        before = self.counted()
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream), self.assertRaises(SystemExit) as stopped:
            cli.main(["usage", "rebuild", "--all"])
        self.assertEqual(1, stopped.exception.code)
        self.assertIn("refused (no-liveness)", stream.getvalue())
        self.assertEqual(before, self.counted())
        self.assertFalse(os.path.isdir(self.backups))

    def test_a_snapshot_that_cannot_be_taken_stops_the_rebuild_before_any_run(self) -> None:
        self.late_attention()
        before = self.counted()
        with (
            mock.patch.object(
                store_backups, "snapshot_identity", side_effect=RuntimeError("torn copy")
            ),
            self.assertRaises(SystemExit) as stopped,
        ):
            self.invoke("usage", "rebuild", "--all")
        self.assertEqual("usage rebuild: torn copy", stopped.exception.code)
        self.assertEqual(before, self.counted())

    def test_one_run_or_all_and_an_agent_only_with_its_session(self) -> None:
        for argv in (
            ["usage", "rebuild"],
            ["usage", "rebuild", "--all", "--session", "sess-cli"],
            ["usage", "rebuild", "--all", "--agent", "worker"],
        ):
            with (
                self.subTest(argv=argv),
                mock.patch.object(sys, "stderr", io.StringIO()),
                self.assertRaises(SystemExit) as stopped,
            ):
                cli.main(argv)
            self.assertEqual(2, stopped.exception.code)


if __name__ == "__main__":
    unittest.main()
