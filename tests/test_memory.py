"""Knowledge Valkama points at and does not own.

The provider under test is deliberately incomplete: a Markdown folder can be
searched and read and cannot be written. These cases are mostly about that
asymmetry staying visible, and about a pointer never resolving outside the root
it belongs to.
"""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest import mock
from urllib import error, request
from urllib.parse import urlencode

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import http_security, http_surface, store
from server.memory import agentmemory, contracts, service
from server.memory import api as memory_api
from server.memory.markdown import MAX_BYTES, MarkdownKnowledgeProvider
from server.planning import service as planning_service
from server.projects import project_registry
from tests.registry_fixtures import project_entry, registry_bytes, space_entry


class MemoryRefTests(unittest.TestCase):
    def test_a_pointer_names_the_connection_that_can_resolve_it(self) -> None:
        # Two providers may both mint `note-14`. An id with no connection is an
        # id that resolves against whichever provider is asked first.
        with self.assertRaises(contracts.KnowledgeError):
            contracts.memory_ref(connection_id="", resource_type="note", external_id="note-14")

    def test_an_unbounded_or_shaped_id_is_refused(self) -> None:
        for value in ("", " ", "x" * 300, "has space", "has\nnewline"):
            with self.subTest(value=value[:20]):
                with self.assertRaises(contracts.KnowledgeError):
                    contracts.memory_ref(
                        connection_id="local", resource_type="note", external_id=value
                    )

    def test_metadata_stays_flat_and_small(self) -> None:
        # Nested structure is where a copy of the record starts, and §16.6
        # forbids the copy rather than the nesting.
        ref = contracts.memory_ref(
            connection_id="local",
            resource_type="note",
            external_id="note-14",
            label="A label",
            metadata={"author": "owner", "nested": {"no": True}, "count": 3},
        )
        self.assertEqual({"author": "owner", "count": "3"}, ref["metadata"])
        self.assertEqual("A label", ref["label"])


class MarkdownProviderTests(unittest.TestCase):
    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.root = os.path.join(self._dir.name, "docs")
        os.makedirs(os.path.join(self.root, "decisions"))
        self.write("readme.md", "# Readme\n\nThe cutover is one way.\n")
        self.write("decisions/0001-store.md", "# Store decision\n\nA ratchet only tightens.\n")
        self.write("notes.txt", "cutover but not markdown\n")
        self.provider = MarkdownKnowledgeProvider(self.root)

    def write(self, name: str, body: str) -> None:
        with open(os.path.join(self.root, name), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(body)

    def test_no_markdown_files_is_distinct_from_a_query_without_matches(self) -> None:
        self.assertIsNone(self.provider.search("unmatched")["reason"])
        empty = os.path.join(self.root, "empty")
        os.mkdir(empty)
        self.write("empty/notes.txt", "not searchable")
        answer = MarkdownKnowledgeProvider(empty).search("unmatched")
        self.assertEqual(set(answer), {"results", "truncated", "health", "reason"})
        self.assertEqual(answer["health"], "ready")
        self.assertEqual(answer["reason"]["code"], "source_empty")

    def test_it_declares_what_it_cannot_do(self) -> None:
        # A capability a provider does not declare is one the interface never
        # offers, which is how a read-only source stays visibly read-only.
        self.assertIn("memory.search", MarkdownKnowledgeProvider.CAPABILITIES)
        self.assertNotIn("memory.write", MarkdownKnowledgeProvider.CAPABILITIES)
        self.assertNotIn("memory.attach", MarkdownKnowledgeProvider.CAPABILITIES)

    def test_a_search_finds_by_text_and_by_path_and_titles_the_result(self) -> None:
        answer = self.provider.search("ratchet")
        self.assertEqual(
            ["decisions/0001-store.md"], [item["external_id"] for item in answer["results"]]
        )
        self.assertEqual("Store decision", answer["results"][0]["label"])
        self.assertIn("ratchet", answer["results"][0]["snippet"])

        by_path = self.provider.search("decisions/")
        self.assertEqual(1, len(by_path["results"]))

    def test_a_result_limit_stops_discovery_before_the_next_file(self) -> None:
        def files():
            yield Path(self.root, "readme.md")
            self.fail("continued discovering files after the first match")

        with mock.patch.object(self.provider, "_files", files):
            answer = self.provider.search("cutover", limit=1)
        self.assertEqual(["readme.md"], [item["external_id"] for item in answer["results"]])
        self.assertTrue(answer["truncated"])

    def test_search_does_not_read_through_an_outside_link(self) -> None:
        outside = Path(self._dir.name, "outside.md")
        outside.write_text("# Outside\n\ncutover", encoding="utf-8")
        try:
            Path(self.root, "shortcut.md").symlink_to(outside)
        except OSError as error:
            self.skipTest(f"cannot create a symbolic link here: {error}")
        self.assertEqual([], self.provider.search("shortcut")["results"])
        self.assertEqual([], self.provider.search("outside")["results"])
        self.assertEqual(1, len(self.provider.search("cutover")["results"]))

    def test_read_and_search_share_a_byte_limit_without_a_partial_character(self) -> None:
        prefix = "ю" * (MAX_BYTES // 2 - 1)
        self.write("exact.md", prefix + "я")
        self.write("large.md", prefix + "€" + "overshoot")
        exact = self.provider.read("exact.md")
        self.assertFalse(exact["truncated"])
        self.assertEqual(prefix + "я", exact["markdown"])
        large = self.provider.read("large.md")
        self.assertTrue(large["truncated"])
        self.assertEqual(MAX_BYTES - 2, len(large["markdown"].encode("utf-8")))
        self.assertEqual(prefix, large["markdown"])
        self.assertEqual([], self.provider.search("overshoot")["results"])

    def test_only_markdown_is_knowledge_here(self) -> None:
        answer = self.provider.search("cutover")
        self.assertEqual(["readme.md"], [item["external_id"] for item in answer["results"]])

    def test_an_empty_query_is_refused_rather_than_matching_everything(self) -> None:
        with self.assertRaises(contracts.KnowledgeError):
            self.provider.search("   ")

    def test_a_pointer_cannot_escape_its_root(self) -> None:
        outside = os.path.join(self._dir.name, "secret.md")
        with open(outside, "w", encoding="utf-8", newline="\n") as handle:
            handle.write("# Secret\n")
        for pointer in ("../secret.md", "decisions/../../secret.md"):
            with self.subTest(pointer=pointer):
                with self.assertRaises(contracts.KnowledgeError):
                    self.provider.read(pointer)

    def test_a_missing_root_is_unavailable_rather_than_empty(self) -> None:
        # An empty result and an absent source read the same on a screen, and
        # only one of them is worth acting on.
        absent = MarkdownKnowledgeProvider(os.path.join(self._dir.name, "nowhere"))
        self.assertEqual("unavailable", absent.health()[0])
        self.assertEqual("unavailable", absent.search("anything")["health"])

    def test_reading_returns_the_document_and_its_own_pointer(self) -> None:
        answer = self.provider.read("readme.md")
        self.assertEqual("readme.md", answer["ref"]["external_id"])
        self.assertEqual("Readme", answer["ref"]["label"])
        self.assertIn("cutover", answer["markdown"])
        self.assertFalse(answer["truncated"])

    def test_a_snippet_is_cut_at_words_not_at_offsets(self) -> None:
        """A page of snippets makes a bad cut look like a bad document.

        The window is chosen by character count and lands mid-word at both
        ends. One of these in an inspector panel survives it; a list of them
        reads as corrupted text, and nothing tells the reader which it is.
        """

        root = os.path.join(self._dir.name, "wordy")
        os.makedirs(root)
        filler = "alpha bravo charlie delta echo foxtrot golf hotel india juliet "
        with open(os.path.join(root, "long.md"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(filler * 4 + "RATCHET " + filler * 20)
        (result,) = MarkdownKnowledgeProvider(root).search("ratchet")["results"]
        snippet = result["snippet"]
        self.assertIn("RATCHET", snippet)
        # The text goes on at both ends, and an ellipsis says so.
        self.assertTrue(snippet.startswith("…") and snippet.endswith("…"), snippet)
        # Both ends are whole words of the source, not fragments of one.
        words = set(filler.split()) | {"RATCHET"}
        self.assertIn(snippet.strip("…").split()[0], words)
        self.assertIn(snippet.strip("…").split()[-1], words)

    def test_a_window_with_no_space_in_it_is_kept_rather_than_emptied(self) -> None:
        root = os.path.join(self._dir.name, "unbroken")
        os.makedirs(root)
        with open(os.path.join(root, "wall.md"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write("x" * 200 + "ratchet" + "y" * 400)
        (result,) = MarkdownKnowledgeProvider(root).search("ratchet")["results"]
        self.assertIn("ratchet", result["snippet"])


class MemoryServiceTests(unittest.TestCase):
    """The project's own root, found through the registry that maps it."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.project = os.path.join(self._dir.name, "project")
        os.makedirs(os.path.join(self.project, "docs"))
        with open(
            os.path.join(self.project, "docs", "plan.md"), "w", encoding="utf-8", newline="\n"
        ) as handle:
            handle.write("# Plan\n\nOne migration, verified first.\n")
        self.registry = os.path.join(self._dir.name, "projects.json")
        Path(self.registry).write_bytes(
            registry_bytes(
                [
                    project_entry("sample", self.project, board="Sample"),
                    project_entry(
                        "rootless",
                        os.path.join(self._dir.name, "gone"),
                        board="Rootless",
                        source_hash="b" * 64,
                    ),
                ]
            )
        )
        self.registry_reader = Path(self.registry).read_bytes

    def test_the_root_comes_from_the_registry_that_maps_the_project(self) -> None:
        located = service.knowledge_root("sample", registry_reader=self.registry_reader)
        self.assertEqual("mapped", located["status"])
        self.assertTrue(located["root"].endswith("docs"))

    def test_a_project_with_no_docs_says_so_instead_of_searching_elsewhere(self) -> None:
        # A search that answers from the wrong repository is a worse failure
        # than one that answers nothing.
        answer = service.search("rootless", "migration", registry_reader=self.registry_reader)
        self.assertEqual([], answer["results"])
        self.assertEqual("unavailable", answer["health"])
        # A reason is `{code, message}` everywhere, provider or not. It was
        # plain text on this branch alone, so the view read `reason.message`
        # off a string and printed a generic line in place of the specific one.
        self.assertEqual("knowledge_root_absent", answer["reason"]["code"])
        self.assertIn("docs", answer["reason"]["message"])

    def test_every_registered_project_is_listed_with_whether_it_can_answer(self) -> None:
        """A project that cannot answer is stated, never omitted.

        Leaving it out would read as a project with no knowledge, and the two
        are different facts: one has nothing to say and the other cannot be
        asked. The page exists mostly for the second.
        """

        listing = service.providers(registry_reader=self.registry_reader)["providers"]
        self.assertEqual(["sample", "rootless"], [item["project_id"] for item in listing])
        self.assertEqual("ready", listing[0]["health"])
        self.assertIsNone(listing[0]["reason"])
        self.assertTrue(listing[0]["root"].endswith("docs"))
        self.assertEqual("unavailable", listing[1]["health"])
        self.assertEqual("knowledge_root_absent", listing[1]["reason"]["code"])
        self.assertEqual("", listing[1]["root"])
        for item in listing:
            self.assertNotIn("memory.write", item["capabilities"])

    def test_the_listing_is_worst_last_and_then_by_name(self) -> None:
        # Ready first: this list is read to pick a project to search, and one
        # that cannot answer is not a candidate.
        listing = service.providers(registry_reader=self.registry_reader)["providers"]
        self.assertEqual([False, True], [item["health"] != "ready" for item in listing])

    def test_an_answer_names_the_folder_that_produced_it(self) -> None:
        # Two projects both searching `docs` is the ordinary case here.
        answer = service.search("sample", "migration", registry_reader=self.registry_reader)
        self.assertTrue(answer["root"].endswith("docs"))
        self.assertEqual(
            "", service.search("rootless", "x", registry_reader=self.registry_reader)["root"]
        )

    def test_an_answer_carries_the_provider_and_what_it_can_do(self) -> None:
        answer = service.search("sample", "migration", registry_reader=self.registry_reader)
        self.assertEqual("markdown-knowledge", answer["provider_id"])
        self.assertNotIn("memory.write", answer["capabilities"])
        self.assertEqual(["plan.md"], [item["external_id"] for item in answer["results"]])

    def test_an_unknown_project_is_refused_by_name(self) -> None:
        answer = service.search("nobody", "x", registry_reader=self.registry_reader)
        self.assertEqual("unavailable", answer["health"])


class MemoryLinkTests(unittest.TestCase):
    """Attached pointers, which are Valkama's own record and need no provider."""

    def setUp(self) -> None:
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.path = os.path.join(self._dir.name, "valkama.sqlite3")
        patch = mock.patch.dict(os.environ, {"VALKAMA_DB": self.path})
        patch.start()
        self.addCleanup(patch.stop)
        registry = mock.patch.object(
            project_registry,
            "_read_registry_bytes",
            lambda: registry_bytes(
                [
                    project_entry(project, os.path.join(self._dir.name, project))
                    for project in ("sample", "valkama", "example-project")
                ]
            ),
        )
        registry.start()
        self.addCleanup(registry.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        planning_service.create_planning_space(self.conn, name="Sample", key="SMP")
        self.item = planning_service.create_work_item(
            self.conn, space="Sample", title="One work item", projects=["sample"]
        )

    def attach(self, value: str, label: str, item: dict | None = None) -> None:
        planning_service.attach_ref(
            self.conn, (item or self.item)["work_item_id"], "memory", value, label=label
        )

    def linked_over_http(self, project: str) -> list[str]:
        found = memory_api.handle_get(self.conn, "/api/memory/linked", {"project": [project]})
        assert found is not None
        status, body = found
        self.assertEqual(200, status, body)
        return [link["value"] for link in body["links"]]

    def local_service(self) -> mock.Mock:
        root = Path(self._dir.name)
        directory = root / ".agentmemory"
        directory.mkdir()
        (directory / "secret").write_bytes(b"x" * 64 + b"\n")
        self.enterContext(mock.patch.object(agentmemory, "Path")).home.return_value = root
        self.enterContext(mock.patch.object(request, "getproxies", side_effect=AssertionError))
        return self.enterContext(mock.patch.object(request.OpenerDirector, "open", autospec=True))

    def open_record(self, identifier: str, *, site: str = "same-origin") -> tuple[int, dict, dict]:
        self.conn.commit()
        handler = object.__new__(http_surface.Handler)
        handler.server = object.__new__(http_surface.PlatformHTTPServer)
        handler.server.security_context = http_security.SecurityContext(
            "127.0.0.1:8642", frozenset({"http://127.0.0.1:8642"}), "token", "test"
        )
        query = urlencode({"work_item_id": self.item["work_item_id"], "id": identifier})
        handler.command = "GET"
        handler.path = f"/api/memory/record?{query}"
        handler.headers = Message()
        handler.headers["Host"] = "127.0.0.1:8642"
        handler.headers["Sec-Fetch-Site"] = site
        with mock.patch.object(handler, "_send") as send:
            handler.do_GET()
        send.assert_called_once()
        status, body, _type = send.call_args.args
        return status, json.loads(body), send.call_args.kwargs["headers"]

    def test_record_only_reads_the_exact_attachment_from_the_local_browser(self) -> None:
        fetch = self.local_service()
        identifier = "mem_date_ab1234"
        self.attach(identifier, "Decision")
        another = planning_service.create_work_item(self.conn, space="Sample", title="Another")
        self.attach("mem_other", "Other", another)
        self.attach("mem_bad/../export", "Malformed")
        self.assertEqual(403, self.open_record(identifier, site="cross-site")[0])
        for value in ("mem_other", "mem_bad/../export", "mem_date", "lsn_missing"):
            self.assertEqual(404, self.open_record(value)[0])
        query = {"work_item_id": [self.item["work_item_id"]], "id": [identifier]}
        for extra in ({"id": [identifier, identifier]}, {"url": ["https://example.test/"]}):
            self.assertEqual(400, memory_api.read_record(self.conn, query | extra)[0])
        self.assertCountEqual([identifier, "mem_bad/../export"], self.linked_over_http("sample"))
        fetch.assert_not_called()
        content = "A private decision\n" + "x" * 64 + "\napi_key=sample\nC:\\private\\document.txt"
        payload = {"memory": {"id": identifier, "content": content, "files": ["private"]}}
        fetch.return_value = io.BytesIO(json.dumps(payload).encode())
        before = list(self.conn.iterdump())
        status, result, headers = self.open_record(identifier)
        self.assertEqual(200, status, result)
        self.assertEqual("no-store", headers["Cache-Control"])
        self.assertEqual("same-origin", headers["Cross-Origin-Resource-Policy"])
        self.assertEqual(
            {
                "interface_version": "valkama-memory-api",
                "id": identifier,
                "work_item_id": self.item["work_item_id"],
                "text": "A private decision\n[redacted]\n[redacted]\n[path]",
                "truncated": False,
            },
            result,
        )
        self.assertEqual(before, list(self.conn.iterdump()))
        fetch.assert_called_once()
        sent = fetch.call_args.args[1]
        self.assertEqual("GET", sent.get_method())
        self.assertEqual("http://127.0.0.1:3111/agentmemory/memories/" + identifier, sent.full_url)
        self.assertEqual("Bearer " + "x" * 64, sent.get_header("Authorization"))
        self.assertTrue(fetch.return_value.closed)

    def test_lesson_uses_only_the_bound_space_and_item_roots(self) -> None:
        fetch = self.local_service()
        identifier = "lsn_b01234"
        self.attach(identifier, "Lesson")
        root = Path(self._dir.name)
        listing = registry_bytes(
            [
                space_entry(self.conn, "workspace", root / "Planning", "SMP"),
                project_entry("sample", root / "UI"),
                project_entry("other", root / "Unrelated"),
            ]
        )
        lesson = {"id": identifier, "content": "Check the desktop", "project": "ui"}
        missing = error.HTTPError("", 404, "absent", Message(), None)
        fetch.side_effect = [
            missing,
            io.BytesIO(json.dumps({"success": True, "lesson": lesson}).encode()),
        ]
        with mock.patch.object(project_registry, "_read_registry_bytes", return_value=listing):
            status, result, _ = self.open_record(identifier)
        self.assertEqual(200, status, result)
        self.assertEqual("Check the desktop", result["text"])
        sent = [call.args[1] for call in fetch.call_args_list]
        self.assertEqual(2, len(sent))
        for req, project in zip(sent, ["planning", "ui"], strict=True):
            self.assertEqual("POST", req.get_method())
            self.assertEqual("http://127.0.0.1:3111/agentmemory/lessons/get", req.full_url)
            self.assertEqual({"lessonId": identifier, "project": project}, json.loads(req.data))

    def test_lesson_without_bindings_can_read_only_an_unscoped_lesson(self) -> None:
        fetch = self.local_service()
        identifier = "lsn_a1"
        self.attach(identifier, "Lesson")
        lesson = {"id": identifier, "content": "Check the desktop"}
        cases = [
            ({"success": True, "lesson": lesson}, 200),
            ({"success": True, "lesson": lesson | {"project": "another"}}, 502),
            ({"success": False, "lesson": lesson}, 502),
        ]
        with mock.patch.object(
            project_registry, "_read_registry_bytes", side_effect=FileNotFoundError
        ):
            for body, status in cases:
                fetch.return_value = io.BytesIO(json.dumps(body).encode())
                self.assertEqual(status, self.open_record(identifier)[0])
                self.assertEqual(
                    {"lessonId": identifier, "project": ""},
                    json.loads(fetch.call_args.args[1].data),
                )
        self.assertEqual(len(cases), fetch.call_count)

    def test_record_rejects_an_attachment_in_a_foreign_store(self) -> None:
        fetch = self.local_service()
        self.attach("mem_one", "Label")
        query = {"work_item_id": [self.item["work_item_id"]], "id": ["mem_one"]}
        self.conn.execute("UPDATE platform_store_metadata SET is_primary=0")
        # A connection already open still hides an attachment that ceased to be primary.
        missing = 404, {"error": {"code": "memory_missing"}}
        self.assertEqual(missing, memory_api.read_record(self.conn, query))
        # A new request must fail before reading any attachment from this store.
        unavailable = 503, {"error": {"code": "memory_unavailable"}}
        status, body, headers = self.open_record("mem_one")
        self.assertEqual(unavailable, (status, body))
        self.assertEqual("no-store", headers["Cache-Control"])
        self.assertEqual("same-origin", headers["Cross-Origin-Resource-Policy"])
        self.conn.execute("DELETE FROM platform_store_metadata")
        self.assertEqual(unavailable, memory_api.read_record(self.conn, query))
        status, body, headers = self.open_record("mem_one")
        self.assertEqual(unavailable, (status, body))
        self.assertEqual("no-store", headers["Cache-Control"])
        fetch.assert_not_called()

    def test_record_failures_never_serve_a_wrong_answer_or_expose_diagnostics(self) -> None:
        fetch = self.local_service()
        self.attach("mem_one", "Label")
        for reply, status, code in (
            (error.HTTPError("", 404, "internal", Message(), None), 404, "memory_missing"),
            (error.HTTPError("", 401, "internal", Message(), None), 503, "memory_disconnected"),
            (error.HTTPError("", 302, "internal", Message(), None), 502, "memory_unavailable"),
            (TimeoutError("internal"), 502, "memory_unavailable"),
            (io.BytesIO(b"malformed"), 502, "memory_unavailable"),
            (io.BytesIO(b"[" * 1500 + b"]" * 1500), 502, "memory_unavailable"),
            (io.BytesIO(b'{"memory":{"id":"mem_one","content":" "}}'), 502, "memory_unavailable"),
            (
                io.BytesIO(b'{"memory":{"id":"mem_two","content":"wrong"}}'),
                502,
                "memory_unavailable",
            ),
            (io.BytesIO(b'{"memory":{"id":"mem_one","deleted":true}}'), 404, "memory_missing"),
            (io.BytesIO(b"x" * 131_073), 502, "memory_unavailable"),
        ):
            with self.subTest(reply=reply):
                fetch.side_effect = [reply]
                actual, result, headers = self.open_record("mem_one")
                self.assertEqual((status, {"error": {"code": code}}), (actual, result))
                self.assertEqual("no-store", headers["Cache-Control"])
        fetch.reset_mock()
        (Path(self._dir.name) / ".agentmemory" / "secret").unlink()
        self.assertEqual(503, self.open_record("mem_one")[0])
        fetch.assert_not_called()

    def test_record_marks_a_cut_and_discards_a_late_answer_after_detach(self) -> None:
        fetch = self.local_service()
        self.attach("mem_one", "Label")
        raw = json.dumps({"memory": {"id": "mem_one", "content": "a" * 10_001}}).encode()
        fetch.return_value = io.BytesIO(raw)
        status, result, _ = self.open_record("mem_one")
        self.assertEqual(200, status, result)
        self.assertTrue(result["truncated"])
        self.assertEqual("a" * 10_000, result["text"])

        payload = {"id": "mem_one", "content": "-----BEGIN PRIVATE KEY-----\nprivate"}
        fetch.return_value = io.BytesIO(json.dumps({"memory": payload}).encode())
        self.assertEqual("[redacted]", self.open_record("mem_one")[1]["text"])

        def detach(*_args, **_kwargs):
            self.conn.execute("DELETE FROM work_item_refs WHERE value = 'mem_one'")
            self.conn.commit()
            return io.BytesIO(raw)

        fetch.side_effect = detach
        self.assertEqual(404, self.open_record("mem_one")[0])

    def test_the_work_is_every_item_that_names_the_project_in_any_space(self) -> None:
        """An item in a space whose project is another names its own projects."""

        planning_service.create_planning_space(self.conn, name="Example project", key="MAIN")
        named = planning_service.create_work_item(
            self.conn, space="MAIN", title="Change the service", projects=["valkama"]
        )
        bare = planning_service.create_work_item(self.conn, space="MAIN", title="Change nothing")
        self.attach("memory://record/named", "Named", named)
        self.attach("memory://record/bare", "Bare", bare)

        self.assertEqual(["memory://record/named"], self.linked_over_http("valkama"))
        # The space's own project is not the item's: neither item names it.
        self.assertEqual([], self.linked_over_http("example-project"))
        (link,) = service.linked(self.conn, "valkama")["links"]
        self.assertEqual(("MAIN", "MAIN-1"), (link["space_key"], link["work_item_key"]))

    def test_a_goal_or_stage_is_work_of_the_projects_its_tasks_name(self) -> None:
        goal = planning_service.create_work_item(
            self.conn, space="SMP", title="The goal", kind="goal"
        )
        stage = planning_service.create_work_item(
            self.conn, space="SMP", title="The stage", kind="stage", parent=goal["work_item_id"]
        )
        planning_service.create_work_item(
            self.conn,
            space="SMP",
            title="The task",
            parent=stage["work_item_id"],
            projects=["valkama"],
        )
        other = planning_service.create_work_item(
            self.conn, space="SMP", title="Another goal", kind="goal"
        )
        self.attach("memory://record/goal", "Goal", goal)
        self.attach("memory://record/stage", "Stage", stage)
        self.attach("memory://record/other", "Other", other)

        self.assertEqual(
            ["memory://record/goal", "memory://record/stage"],
            sorted(self.linked_over_http("valkama")),
        )
        self.assertEqual([], self.linked_over_http("example-project"))

    def test_a_pointer_reads_by_its_stored_label_and_names_its_work_item(self) -> None:
        """The label is stored, not resolved, which is why this still reads.

        The list never asks AgentMemory. Only a separate, explicit read of
        one attachment needs a connection to the service.
        """

        self.attach("memory://record/abc123", "Why the cutover was one-way")
        answer = service.linked(self.conn, "sample")
        self.assertFalse(answer["truncated"])
        (link,) = answer["links"]
        self.assertEqual("memory://record/abc123", link["value"])
        self.assertEqual("Why the cutover was one-way", link["label"])
        self.assertEqual("SMP-1", link["work_item_key"])
        self.assertEqual("SMP", link["space_key"])
        self.assertEqual("One work item", link["work_item_title"])

    def test_another_project_is_not_this_project(self) -> None:
        self.attach("memory://record/abc123", "Ours")
        self.assertEqual([], service.linked(self.conn, "other")["links"])

    def test_only_memory_refs_are_memory(self) -> None:
        planning_service.attach_ref(
            self.conn,
            self.item["work_item_id"],
            "url",
            "https://example.test/0f1e2d3",
            label="a page",
        )
        self.assertEqual([], service.linked(self.conn, "sample")["links"])

    def test_the_page_is_bounded_and_says_when_it_cut(self) -> None:
        for index in range(service.MAX_LINKED + 3):
            self.attach(f"memory://record/{index:04d}", f"Record {index}")
        answer = service.linked(self.conn, "sample")
        self.assertEqual(service.MAX_LINKED, len(answer["links"]))
        self.assertTrue(answer["truncated"])


class MemoryRouteTests(unittest.TestCase):
    def test_every_memory_path_is_dispatched(self) -> None:
        """A handler nobody routes to answers a bare 404, as layer 1 shipped."""

        for path in memory_api.READ_PATHS:
            # Asked of the dispatch table rather than of the file's text: what
            # answers a request is the row that claims the path, so that is what
            # a test about routing has to resolve.
            boundary = http_surface._boundary(http_surface._GET_BOUNDARIES, path)
            self.assertIsNotNone(boundary, path)
            assert boundary is not None
            self.assertIs(http_surface._memory_read, boundary.handler, path)

    def test_the_boundary_has_no_write(self) -> None:
        # The provider behind it cannot write, and a boundary that offered one
        # would be the interface pretending a read-only source is another one.
        self.assertFalse(hasattr(memory_api, "WRITE_PATHS"))

    def test_a_request_that_names_no_project_is_refused(self) -> None:
        with self.assertRaises(memory_api.MemoryHttpError) as raised:
            memory_api.handle_get(None, "/api/memory/search", {"q": ["x"]})
        self.assertEqual(400, raised.exception.status)
        status, body = memory_api.error_response(raised.exception)
        self.assertEqual(400, status)
        self.assertEqual("invalid_request", body["error"]["code"])


if __name__ == "__main__":
    unittest.main()
