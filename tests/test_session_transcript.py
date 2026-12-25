"""Local UI transcript reads. Only temporary journals written by these tests are used."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from email.message import Message
from pathlib import Path
from unittest import mock
from urllib.parse import urlencode

from server import (
    http_security,
    http_surface,
    session_transcript,
    sessions,
    store,
    transcript_window,
)
from server.hooks import ingest, normalize
from server.planning import leases
from server.transcript_window import MAX_ANCESTORS, WINDOW

SID = "765f4445-3eee-4733-8d57-e43724050ba3"
OTHER = "aa3cec2d-13cf-44b2-bd4c-519688445718"


def message(text: str, *, session: str = SID, role: str = "user") -> dict:
    return {
        "sessionId": session,
        "type": role,
        "message": {"role": role, "content": text},
        "timestamp": "2026-11-01T10:22:51Z",
    }


def encoded(*rows: dict) -> bytes:
    return b"".join((json.dumps(row, ensure_ascii=False) + "\n").encode() for row in rows)


class TranscriptTests(unittest.TestCase):
    def setUp(self) -> None:
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.root = self.home / "projects"
        self.root.mkdir()
        self.path = self.root / (SID + ".jsonl")
        self.path.write_bytes(encoded(message("Здравствуйте")))
        self.enterContext(mock.patch.dict(os.environ, {"VALKAMA_DB": str(self.home / "ui.db")}))
        self.enterContext(
            mock.patch.object(
                session_transcript.transcript_roots, "read_roots", return_value=(str(self.root),)
            )
        )
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        self.add(SID, "claude", self.path)

    def add(self, session: str, client: str, path: Path) -> None:
        sessions.touch(
            self.conn, session, client=client, at="2026-11-01T10:10:10Z", transcript_path=str(path)
        )
        self.conn.commit()

    def read(self, **query: str) -> dict:
        args = {"session_id": SID, **query}
        status, result = session_transcript.read(
            self.conn, {k: [v] for k, v in args.items()}, continuation=True
        )
        self.assertEqual(200, status)
        return result

    def request(
        self, *, origin: str = "same-origin", continuation: str = "", **query: str
    ) -> tuple[int, dict, dict]:
        handler = object.__new__(http_surface.Handler)
        handler.server = object.__new__(http_surface.PlatformHTTPServer)
        handler.server.security_context = http_security.SecurityContext(
            "127.0.0.1:8642", frozenset({"http://127.0.0.1:8642"}), "token", "test"
        )
        handler.path = "/api/session-transcript?" + urlencode({"session_id": SID, **query})
        handler.headers = Message()
        handler.headers["Host"] = "127.0.0.1:8642"
        handler.headers["Sec-Fetch-Site"] = origin
        if continuation:
            handler.headers["X-Valkama-Transcript-Continuation"] = continuation
        with mock.patch.object(handler, "_send") as send:
            handler.do_GET()
        send.assert_called_once()
        status, body, _type = send.call_args.args
        return status, json.loads(body), send.call_args.kwargs["headers"]

    def test_earlier_message_continues_in_bound_chunks_and_rechecks_access(self) -> None:
        answer = "я" * 1535 + "🌲" + "ответ " * 21300 + "Конец!"
        self.path.write_bytes(encoded(message(answer, role="assistant"), *[message("short")] * 30))
        latest = self.read()
        self.assertNotIn("continuation", latest["entries"][0])
        old = self.request(before=latest["before"])[1]["entries"][0]
        entry = self.request(before=latest["before"], continuation="1")[1]["entries"][0]
        self.assertEqual(old, {k: v for k, v in entry.items() if k != "continuation"})
        self.assertEqual("я" * 1535, entry["text"])
        first = entry["continuation"]
        chunk = self.read(detail=first)
        self.assertTrue(chunk["truncated"])
        self.assertLessEqual(len(chunk["text"].encode()), 120 * 1024)
        tail = self.read(detail=chunk["continuation"])
        self.assertFalse(tail["truncated"])
        self.assertNotIn("continuation", tail)
        self.assertEqual(answer, entry["text"] + chunk["text"] + tail["text"])
        self.assertEqual(404, self.request(detail=first)[0])
        self.assertEqual(
            404, self.request(detail="1:" + first.partition(":")[2], continuation="1")[0]
        )
        self.assertEqual(403, self.request(detail=first, origin="cross-site", continuation="1")[0])
        with mock.patch.object(
            session_transcript.transcript_roots,
            "read_roots",
            return_value=(str(self.home / "other"),),
        ):
            self.assertEqual(404, self.request(detail=first, continuation="1")[0])
        self.path.unlink()
        self.assertEqual(404, self.request(detail=first, continuation="1")[0])

    def test_final_answer_arrives_whole_only_in_a_tab_that_names_it(self) -> None:
        answer = "ответ " * 5000 + "Конец!"
        ended = message(answer, role="assistant")
        ended["message"]["stop_reason"] = "end_turn"
        self.path.write_bytes(encoded(message(answer, role="assistant"), ended))
        note, final = self.request(continuation="2")[1]["entries"]
        self.assertTrue(final["final"])
        self.assertEqual(answer, final["text"])
        self.assertFalse(final["truncated"])
        self.assertNotIn("final", note)
        self.assertIn("continuation", note)
        old = self.request(continuation="1")[1]["entries"][1]
        self.assertNotIn("final", old)
        self.assertIn("continuation", old)
        self.assertLessEqual(len(old["text"].encode()), 3072)

    def test_fetch_is_origin_bound_read_only_and_never_accepts_a_path_or_prefix(self) -> None:
        before = self.conn.total_changes
        with mock.patch.object(http_surface.Handler, "_open_store", side_effect=AssertionError):
            self.assertEqual(403, self.request(origin="cross-site")[0])
        status, page, headers = self.request()
        self.assertEqual(200, status)
        self.assertEqual("no-store", headers["Cache-Control"])
        self.assertEqual("same-origin", headers["Cross-Origin-Resource-Policy"])
        self.assertEqual("Здравствуйте", page["entries"][0]["text"])
        self.assertNotIn(str(self.home), json.dumps(page))
        self.assertEqual(before, self.conn.total_changes)
        self.assertEqual(400, self.request(path=str(self.path))[0])
        self.assertEqual(400, self.request(session_id="../elsewhere")[0])
        self.assertEqual(400, self.request(agent_id="..")[0])
        self.assertEqual(400, self.request(before="a", after="b")[0])
        self.assertEqual("unavailable", self.read(session_id=SID[:8])["state"])
        self.assertEqual("unavailable", self.read(client="codex")["state"])
        with self.assertRaises(session_transcript.InvalidQueryError):
            session_transcript.read(self.conn, {"session_id": [SID, OTHER]})

    def test_tool_output_is_fetched_separately_for_the_exact_session_and_line(self) -> None:
        def result(value: str) -> bytes:
            item = message("")
            item["message"]["content"] = [
                {"type": "tool_result", "tool_use_id": "t", "content": value},
            ]
            return encoded(item)

        self.path.write_bytes(result("private output"))
        page = self.read()
        self.assertNotIn("private output", json.dumps(page))
        token = page["entries"][0]["detail_token"]
        self.assertEqual("private output", self.request(detail=token)[1]["text"])
        self.assertEqual(404, self.request(detail=token + "a")[0])
        self.assertEqual(404, self.request(detail=page["after"])[0])
        path = self.root / (OTHER + ".jsonl")
        path.write_bytes(encoded(message("elsewhere", session=OTHER)))
        self.add(OTHER, "claude", path)
        self.assertEqual(404, self.request(session_id=OTHER, detail=token)[0])
        self.assertEqual("reset", self.read(session_id=OTHER, after=page["after"])["state"])
        self.path.write_bytes(result("another output"))
        self.assertEqual(404, self.request(detail=token)[0])
        self.path.unlink()
        self.assertEqual("unavailable", self.read()["state"])

    def test_parallel_calls_match_only_their_own_results_across_page_boundaries(self) -> None:
        def record(role: str, parts: list[dict]) -> dict:
            row = message("", role=role)
            row["message"]["content"] = parts
            return row

        ids = ["private-first", "private-second"]
        self.path.write_bytes(
            encoded(
                record(
                    "assistant",
                    [
                        {"type": "tool_use", "name": "Read", "id": ids[0]},
                        {"type": "tool_use", "name": "Search", "id": ids[1]},
                    ],
                ),
                *(message(str(i)) for i in range(30)),
                record(
                    "user",
                    [
                        {"type": "tool_result", "tool_use_id": ids[1], "is_error": True},
                        {"type": "tool_result", "tool_use_id": ids[0], "is_error": False},
                        {"type": "tool_result", "content": "no pair"},
                    ],
                ),
            )
        )
        last = self.read()
        first = self.read(before=last["before"])
        read, search = first["entries"][:2]
        failure, success, orphan = last["entries"][-3:]
        self.assertEqual(("Read", "Search"), (read["name"], search["name"]))
        self.assertEqual(("error", "ok"), (failure["status"], success["status"]))
        self.assertNotEqual(read["pair_id"], search["pair_id"])
        self.assertEqual(search["pair_id"], failure["pair_id"])
        self.assertEqual(read["pair_id"], success["pair_id"])
        self.assertNotIn("pair_id", orphan)
        self.assertNotIn("private-", json.dumps([first, last]))

    def test_large_codex_header_is_verified_without_revealing_instructions_or_call_ids(
        self,
    ) -> None:
        path = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        self.add(OTHER, "codex", path)

        def journal(thread: str) -> bytes:
            return encoded(
                {"type": "session_meta", "payload": {"id": thread, "instructions": "x" * 660000}},
                {
                    "type": "response_item",
                    "payload": {"type": "function_call", "name": "read", "call_id": "private-1"},
                },
                {
                    "type": "response_item",
                    "payload": {"type": "custom_tool_call", "name": "exec", "call_id": "private-2"},
                },
                {
                    "type": "response_item",
                    "payload": {"type": "custom_tool_call_output", "call_id": "private-2"},
                },
                {
                    "type": "response_item",
                    "payload": {"type": "function_call_output", "call_id": "private-1"},
                },
            )

        path.write_bytes(journal(OTHER))
        page = self.read(session_id=OTHER)
        self.assertEqual("ready", page["state"])
        read, run, ran, got = page["entries"]
        self.assertEqual(read["pair_id"], got["pair_id"])
        self.assertEqual(run["pair_id"], ran["pair_id"])
        self.assertNotEqual(read["pair_id"], run["pair_id"])
        self.assertNotIn("private-", json.dumps(page))
        self.assertNotIn("x" * 16, json.dumps(page))
        path.write_bytes(journal(SID) + journal(OTHER))
        self.assertEqual("unavailable", self.read(session_id=OTHER)["state"])

    def test_source_identity_and_file_boundary_are_checked_again(self) -> None:
        self.path.write_bytes(encoded(message("not ours", session=OTHER)))
        self.assertEqual("unavailable", self.read()["state"])
        outer = self.home / self.path.name
        outer.write_bytes(encoded(message("not in the allowed root")))
        self.conn.execute("UPDATE sessions SET transcript_path=?", (str(outer),))
        self.assertEqual("unavailable", self.read()["state"])
        self.conn.execute("UPDATE sessions SET transcript_path=?", (str(self.path),))
        self.path.unlink()
        try:
            self.path.symlink_to(outer)
        except OSError:
            self.skipTest("creating a symlink requires permission on this system")
        self.assertEqual("unavailable", self.read()["state"])

    def test_invalid_routes_and_oversize_tokens_never_open_a_source(self) -> None:
        queries = [
            {"client": "not a client"},
            {"via": OTHER},
            {"agent_id": "worker", "via": "x" * (MAX_ANCESTORS * 129 + 1)},
            {"before": "x" * 257},
            {"detail": "x" * 257},
        ]
        with mock.patch("server.session_transcript.open", side_effect=AssertionError):
            for query in queries:
                with self.subTest(fields=query.keys()):
                    code, body, headers = self.request(**query)
                    self.assertEqual(400, code)
                    self.assertEqual({"error": {"code": "invalid_transcript_query"}}, body)
                    self.assertEqual("no-store", headers["Cache-Control"])

    def test_access_denied_is_indistinguishable_from_an_unknown_session(self) -> None:
        row = message("")
        row["message"]["content"] = [
            {"type": "tool_result", "tool_use_id": "t", "content": "sensitive detail"}
        ]
        self.path.write_bytes(encoded(row))
        token = self.read()["entries"][0]["detail_token"]
        self.assertEqual("sensitive detail", self.request(detail=token)[1]["text"])
        unknown = self.request(session_id=OTHER)
        self.assertEqual(200, unknown[0])
        self.assertEqual("unavailable", unknown[1]["state"])
        self.assertEqual([], unknown[1]["entries"])
        with mock.patch(
            "server.session_transcript.open", side_effect=PermissionError(str(self.path))
        ):
            self.assertEqual(unknown, self.request())
            status, body, headers = self.request(detail=token)
        self.assertEqual(404, status)
        self.assertEqual({"error": {"code": "unavailable"}}, body)
        self.assertEqual("no-store", headers["Cache-Control"])

    def test_unsafe_recorded_paths_never_reach_the_filesystem(self) -> None:
        for raw in (
            self.path.name,
            str(self.root / "sub" / ".." / self.path.name),
            str(self.path) + "\0.jsonl",
        ):
            with self.subTest(path=raw):
                self.conn.execute("UPDATE sessions SET transcript_path=?", (raw,))
                with mock.patch("server.session_transcript.open", side_effect=AssertionError):
                    self.assertEqual("unavailable", self.read()["state"])

    def test_network_and_stream_paths_are_refused_before_resolving(self) -> None:
        with (
            mock.patch.object(session_transcript.transcript_roots, "read_roots", return_value=()),
            mock.patch.object(session_transcript, "os", wraps=os) as platform,
        ):
            platform.name = "nt"
            platform.path.realpath.side_effect = AssertionError
            for raw in (
                "//files.invalid/share/" + self.path.name,
                str(self.root / "private:stream" / self.path.name),
            ):
                with self.subTest(path=raw):
                    self.conn.execute("UPDATE sessions SET transcript_path=?", (raw,))
                    self.assertEqual("unavailable", self.read()["state"])

    def test_alias_to_another_journal_inside_the_same_root_is_refused(self) -> None:
        other = self.root / "alias" / self.path.name
        other.parent.mkdir()
        self.path.rename(other)
        try:
            self.path.symlink_to(other)
        except OSError:
            self.skipTest("creating a symlink requires permission on this system")
        self.assertEqual("unavailable", self.read()["state"])

    def test_hard_link_does_not_grant_access_to_a_journal(self) -> None:
        try:
            (self.home / "alias").hardlink_to(self.path)
        except OSError:
            self.skipTest("hard links are unavailable on this filesystem")
        self.assertEqual("unavailable", self.read()["state"])

    def test_another_file_opened_after_stat_is_rejected_before_parsing(self) -> None:
        replacement = self.root / "replacement.jsonl"
        replacement.write_bytes(encoded(message("different source with a matching header")))
        with (
            replacement.open("rb") as opened,
            mock.patch("server.session_transcript.open", return_value=opened),
        ):
            self.assertEqual("unavailable", self.read()["state"])

    def test_damaged_prefix_needs_a_verified_record_not_an_embedded_suffix(self) -> None:
        self.path.write_bytes(b"{\xff\n" + encoded(message("verified")))
        self.assertEqual(["verified"], [row["text"] for row in self.read()["entries"]])
        damaged = b"x" * WINDOW + encoded(message("not a complete row"))
        self.path.write_bytes(damaged)
        self.assertEqual("unavailable", self.read()["state"])
        self.path.write_bytes(damaged + encoded(message("recovered")))
        self.assertEqual(["recovered"], [row["text"] for row in self.read()["entries"]])

    def test_unknown_client_and_inconsistent_subagent_rows_fail_closed(self) -> None:
        self.conn.execute("UPDATE sessions SET client='unregistered'")
        self.assertEqual("unavailable", self.read()["state"])
        self.conn.execute("UPDATE sessions SET client='claude'")
        child = sessions.subagent_session_id(SID, "worker")
        path = self.root / SID / "subagents" / "agent-worker.jsonl"
        path.parent.mkdir(parents=True)
        path.write_bytes(encoded({**message("nested"), "agentId": "worker", "isSidechain": True}))
        self.add(child, "claude", path)
        for parent, agent, client in [
            (OTHER, "worker", "claude"),
            (SID, "other", "claude"),
            (SID, "worker", "codex"),
        ]:
            with self.subTest(parent=parent, agent=agent, client=client):
                self.conn.execute(
                    "UPDATE sessions SET parent_session_id=?, agent_id=?, client=? WHERE id=?",
                    (parent, agent, client, child),
                )
                self.assertEqual("unavailable", self.read(agent_id="worker")["state"])
        self.conn.execute("UPDATE sessions SET client='claude' WHERE id=?", (child,))
        self.assertEqual("nested", self.read(agent_id="worker")["entries"][0]["text"])

    def child_row(self, agent: str, *, session: str = SID, client: str = "claude") -> str:
        key = sessions.subagent_session_id(session, agent)
        sessions.touch(
            self.conn,
            key,
            client=client,
            at="2026-11-01T10:12:10Z",
            parent_session_id=session,
            agent_id=agent,
        )
        self.conn.commit()
        return key

    def test_parent_lists_its_own_children_even_when_their_launch_has_scrolled_out(self) -> None:
        one = self.child_row("worker")
        self.child_row("worker-2")
        self.child_row("other", session=OTHER)
        self.child_row("foreign", client="codex")
        self.child_row("unsafe.id")
        conflicting = self.child_row("unrelated")
        self.conn.execute("UPDATE sessions SET agent_id='wrong' WHERE id=?", (conflicting,))
        self.conn.execute("UPDATE sessions SET label='Check copy' WHERE id=?", (one,))
        before = self.conn.total_changes
        self.assertNotIn("children", self.read())
        with self.assertRaises(session_transcript.InvalidQueryError):
            self.read(children="all")
        with self.assertRaises(session_transcript.InvalidQueryError):
            self.read(children="1", before="earlier")
        with mock.patch("server.session_transcript.open", wraps=open) as opener:
            page = self.read(children="1")
        opener.assert_called_once_with(str(self.path), "rb")
        self.assertEqual(before, self.conn.total_changes)
        children = {c["target"]["agent_id"]: c for c in page["children"]}
        self.assertEqual({"worker", "worker-2"}, set(children))
        self.assertEqual("Check copy", children["worker"]["label"])
        self.assertIsNone(children["worker"]["ended_at"])
        self.assertEqual(
            {"session_id": SID, "agent_id": "worker", "client": "claude"},
            children["worker"]["target"],
        )
        self.conn.execute(
            "UPDATE sessions SET status='ended', ended_at='2026-11-01T10:32:10Z' WHERE id=?", (one,)
        )
        self.assertNotIn("children", self.read(after=page["after"]))
        changed = self.read(after=page["after"], children="1")
        self.assertEqual([], changed["entries"])
        ended = [c["target"]["agent_id"] for c in changed["children"] if c["ended_at"]]
        self.assertEqual(["worker"], ended)

    def test_replies_lead_into_the_journal_and_grow_with_it(self) -> None:
        def answer(text: str, stop: str = "tool_use") -> dict:
            row = message(text, role="assistant")
            row["message"] |= {"content": [{"type": "text", "text": text}], "stop_reason": stop}
            return row

        def called(size: int) -> dict:
            row = message("")
            part = {"type": "tool_result", "tool_use_id": "one", "content": "x" * size}
            row["message"]["content"] = [part]
            return row

        self.path.write_bytes(
            encoded(
                message("First"),
                answer("Looking"),
                answer("Done", "end_turn"),
                answer("Aside"),
                *(called(WINDOW // 4) for _ in range(6)),
                message("Second " + "word " * 100),
                answer("On it"),
            )
        )
        replies = self.read(replies="1")["replies"]
        self.assertEqual(["Done", "On it"], [row["answer"] for row in replies])
        self.assertEqual("First", replies[0]["text"])
        self.assertTrue(replies[1]["text"].endswith("…"))
        first, latest = self.read(after=replies[0]["from"]), self.read()
        self.assertEqual(replies[0]["id"], first["entries"][0]["id"])
        self.assertTrue(first["has_newer"])
        self.assertIn(replies[1]["id"], [row["id"] for row in latest["entries"]])
        with self.path.open("ab") as journal:
            journal.write(encoded(message("Third")) + b'{"half":')
        grown = self.read(replies="1")["replies"]
        self.assertEqual([row["id"] for row in replies], [row["id"] for row in grown[:2]])
        self.assertEqual("Third", grown[2]["text"])
        self.path.write_bytes(encoded(message("Another journal")))
        self.assertEqual(
            ["Another journal"], [row["text"] for row in self.read(replies="1")["replies"]]
        )
        for other in ({"after": "1"}, {"children": "1"}, {"progress": "signal"}):
            with self.assertRaises(session_transcript.InvalidQueryError):
                self.read(replies="1", **other)

    def test_a_find_reads_every_message_of_the_journal_and_opens_it_at_one(self) -> None:
        def called(text: str) -> dict:
            row = message("")
            row["message"]["content"] = [
                {"type": "tool_result", "tool_use_id": "one", "content": text}
            ]
            return row

        self.path.write_bytes(
            encoded(
                message("Почини **счётчик** в [отчёте](docs/total.md)"),
                message("The r\u00e9sum\u00e9 is\n  open", role="assistant"),
                *(called("счетчик " * (WINDOW // 32)) for _ in range(6)),
                message("Счетчик\n\nв отчёте", role="assistant"),
                message("Done"),
            )
        )
        found = self.read(find="СЧЁТЧИК")
        self.assertEqual(2, found["total"])
        ids = [match["id"] for match in found["matches"]]
        shown = [row["id"] for row in self.read()["entries"]]
        self.assertNotIn(ids[0], shown, "the first match stands past the page a reader opens on")
        opened = self.read(after=found["matches"][0]["from"])
        self.assertEqual(ids[0], opened["entries"][0]["id"])

        # As the page prints it: the marks of Markdown and an address are not words of the
        # message, and a phrase runs on over a line's end and not over an empty line.
        for words, total in {
            "счетчик в отчёте": 1,
            "total.md": 0,
            "**": 0,
            "resume is open": 1,
            "nothing of the kind": 0,
            "   ": 0,
        }.items():
            with self.subTest(words=words):
                self.assertEqual(total, self.read(find=words)["total"])

        with self.path.open("ab") as journal:
            journal.write(encoded(message("И снова счётчик")))
        self.assertEqual(3, self.read(find="счётчик")["total"])
        for other in ({"after": "1"}, {"children": "1"}, {"replies": "1"}):
            with self.assertRaises(session_transcript.InvalidQueryError):
                self.read(find="one", **other)

    def test_a_message_sent_while_a_turn_runs_is_the_persons_reply(self) -> None:
        def queued(prompt: object, kind: str, **more: object) -> dict:
            sent = {"type": "queued_command", "prompt": prompt, "origin": {"kind": kind}, **more}
            return {
                "sessionId": SID,
                "type": "attachment",
                "attachment": sent,
                "timestamp": "2026-11-01T10:23:51Z",
            }

        self.path.write_bytes(
            encoded(
                queued(
                    [{"type": "image", "source": {}}, {"type": "text", "text": "Also"}], "human"
                ),
                queued("And this", "human"),
                queued("<task-notification>Finished", "task-notification"),
                queued("From another agent", "peer", isMeta=True),
            )
        )
        said = [(row["kind"], row["text"]) for row in self.read()["entries"]]
        self.assertEqual([("user", "Also"), ("user", "And this")], said)
        self.assertEqual(
            ["Also", "And this"], [row["text"] for row in self.read(replies="1")["replies"]]
        )

    def test_a_message_holds_only_what_the_person_wrote(self) -> None:
        said = {
            "<browser_instruction># Tools\nUse them</browser_instruction>": None,
            "<local-command-stdout>Set model</local-command-stdout>": None,
            "<system-reminder>Note</system-reminder>\nAnd my words": "And my words",
            '<pasted_content id="1a">\n> Quoted\n</pasted_content>\nWhy?': "> Quoted\n\nWhy?",
            "<command-name>/model</command-name>\n <command-message>model</command-message>\n"
            " <command-args>opus</command-args>": "/model opus",
            "<command-name>/compact</command-name>\n<command-args></command-args>": "/compact",
            "Keep <b>this</b> as written": "Keep <b>this</b> as written",
        }
        self.path.write_bytes(encoded(*map(message, said)))
        self.assertEqual(
            [text for text in said.values() if text],
            [row["text"] for row in self.read()["entries"]],
        )

    def test_a_call_with_no_description_says_what_it_was_about(self) -> None:
        folder = "C:\\work\\product"
        about = [
            ("Read", {"file_path": f"{folder}\\web\\page.ts", "limit": 5}, "web/page.ts"),
            ("Write", {"file_path": "/srv/other/notes/plan.md", "content": "x"}, "notes/plan.md"),
            ("Grep", {"pattern": "say  this", "path": "private"}, "say this"),
            ("WebFetch", {"url": "https://example.com/a?token=private#b"}, "https://example.com/a"),
            ("mcp__tracker__find", {"query": "private"}, None),
            ("Read", {"description": "Own words", "file_path": "private"}, "Own words"),
            (
                "mcp__tracker__create",
                {"title": "Fix the gauge", "description": "**Goal.** private"},
                "Fix the gauge",
            ),
        ]
        rows = []
        for name, arguments, _ in about:
            call = {"type": "tool_use", "name": name, "input": arguments}
            row = message("", role="assistant")
            row["message"]["content"] = [call]
            rows.append(row | {"cwd": folder})
        self.path.write_bytes(encoded(*rows))
        page = self.read()
        self.assertEqual([words for _, _, words in about], [e.get("text") for e in page["entries"]])
        self.assertNotIn("private", json.dumps(page))

    def test_a_command_nobody_described_says_how_it_begins(self) -> None:
        """Its line had the shell's name alone, so a log of commands was one word over and over."""
        long = "printf " + "x" * 300
        for command, begins in (
            ("ls  -la", "ls -la"),
            ('cd "C:/a b" && npm test', "npm test"),
            ("cd /work/product; cd web && git log\n\n  git status", "git log ↵ git status"),
            ("cd /work/product", "cd /work/product"),
            (["bash", "-lc", "cd /work && rg gauge"], "rg gauge"),
            (["git", "status"], "git status"),
            ('say "' + "a" * 200 + '" "b"', 'say "' + "a" * 200 + '" "b"'),
            (long, long[:240] + "…"),
        ):
            with self.subTest(command=command):
                row = message("", role="assistant")
                row["message"]["content"] = [
                    {"type": "tool_use", "name": "Bash", "input": {"command": command}}
                ]
                self.path.write_bytes(encoded(row))
                [entry] = self.read()["entries"]
                self.assertEqual(begins, entry["command"])
                self.assertNotIn("text", entry)
        row["message"]["content"][0]["input"] = {"command": "ls", "description": "Own words"}
        self.path.write_bytes(encoded(row))
        [entry] = self.read()["entries"]
        self.assertEqual(("Own words", None), (entry["text"], entry.get("command")))

    def test_words_of_a_call_that_do_not_fit_end_in_an_ellipsis(self) -> None:
        """Two bytes a letter fit half as many letters, and the cut said nothing of the rest."""
        for word in ("check", "\u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0430"):
            row = message("", role="assistant")
            row["message"]["content"] = [
                {"type": "tool_use", "name": "Bash", "input": {"description": f"{word} " * 80}}
            ]
            self.path.write_bytes(encoded(row))
            [entry] = self.read()["entries"]
            self.assertTrue(entry["text"].startswith(f"{word} {word}"))
            self.assertRegex(entry["text"], r"\w…$")
            self.assertLessEqual(len(entry["text"].encode()), 243)

    def test_an_agents_report_is_the_answer_it_ended_with(self) -> None:
        row = message("", role="assistant")
        report = {"message": "**Done**: two files"}
        row["message"]["content"] = [
            {"type": "tool_use", "id": "one", "name": "SubagentHandback", "input": report}
        ]
        self.path.write_bytes(encoded(message("Do it"), row))
        entries = self.read()["entries"]
        self.assertEqual(["user", "tool", "assistant"], [entry["kind"] for entry in entries])
        self.assertEqual("**Done**: two files", entries[2]["text"])

    def test_an_agent_the_client_ran_for_itself_is_not_listed(self) -> None:
        self.child_row("worker")
        for index, (kind, agent) in enumerate(
            (
                ("subagent-stop", "suggestion"),
                ("subagent-start", "nameless"),
                ("subagent-stop", "nameless"),
            )
        ):
            event = normalize.lifecycle_event(
                "claude",
                kind,
                {"session_id": SID, "transcript_path": str(self.path), "agent_id": agent},
                event_uid=f"00000000-0000-4000-8000-{index:012d}",
                occurred_at="2026-11-01T10:12:10.000Z",
            )
            assert event is not None
            self.assertTrue(ingest.record(self.conn, event, delivery="direct"))
        listed = {c["target"]["agent_id"] for c in self.read(children="1")["children"]}
        self.assertEqual({"worker", "nameless"}, listed)

    def test_progress_requires_a_known_live_child_and_projects_only_tool_names_and_descriptions(
        self,
    ) -> None:
        path = self.root / SID / "subagents" / "agent-worker.jsonl"
        path.parent.mkdir(parents=True)
        allowed = {
            "type": "tool_use",
            "name": "Bash",
            "input": {
                "description": "Check the changes",
                "command": "private command",
                "token": "private token",
            },
        }
        row = {**message("ignored", role="assistant"), "agentId": "worker"}
        row["message"]["content"] = [{"type": "text", "text": "private body"}, allowed]
        result = {**message("ignored"), "agentId": "worker"}
        result["message"]["content"] = [{"type": "tool_result", "content": "private result"}]
        path.write_bytes(
            encoded(
                row,
                result,
                {
                    **row,
                    "agentId": "sibling",
                    "message": {"content": [{**allowed, "name": "Other"}]},
                },
            )
        )
        query = {"progress": "tools", "agent_id": "worker"}
        with mock.patch("server.session_transcript.open", side_effect=AssertionError):
            self.assertEqual("unavailable", self.read(**query)["state"])
            self.assertEqual(400, self.request(progress="tools")[0])
            self.assertEqual(400, self.request(**query, detail="token")[0])
            self.assertEqual(403, self.request(origin="cross-site", **query)[0])
        key = self.child_row("worker")
        before = self.conn.total_changes
        status, body, headers = self.request(**query)
        self.assertEqual(200, status)
        self.assertEqual("no-store", headers["Cache-Control"])
        self.assertEqual(
            {"state": "ready", "tools": [{"name": "Bash", "description": "Check the changes"}]},
            body,
        )
        self.assertEqual(before, self.conn.total_changes)
        path.write_bytes(encoded({**row, "message": {"content": [{"type": "unknown"}]}}))
        self.assertEqual({"state": "unrecognized", "tools": []}, self.read(**query))
        path.write_bytes(encoded({**row, "agentId": "wrong"}))
        self.assertEqual({"state": "unavailable", "tools": []}, self.read(**query))
        self.conn.execute("UPDATE sessions SET status='ended' WHERE id=?", (key,))
        with mock.patch("server.session_transcript.open", side_effect=AssertionError):
            self.assertEqual("unavailable", self.read(**query)["state"])

    def test_a_signal_is_the_journals_last_write_and_its_latest_call(self) -> None:
        def call(name: str) -> dict:
            part = {"type": "tool_use", "name": name, "input": {"description": "private words"}}
            return {**message("ignored", role="assistant"), "message": {"content": [part]}}

        self.child_row("worker")
        child = self.root / SID / "subagents" / "agent-worker.jsonl"
        child.parent.mkdir(parents=True)
        self.path.write_bytes(encoded(call("Read"), call("Bash"), message("private result")))
        child.write_bytes(encoded({**call("Grep"), "agentId": "worker"}))
        now = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)
        unavailable = {"state": "unavailable", "at": None, "tool": None, "silent": False}
        with mock.patch.object(leases, "utc_now", return_value=now):
            for query, path, tool, minutes, silent in (
                ({}, self.path, "Bash", 2, False),
                ({}, self.path, "Bash", 15, False),
                ({}, self.path, "Bash", 16, True),
                ({"agent_id": "worker"}, child, "Grep", 16, False),
                ({"agent_id": "worker"}, child, "Grep", 121, True),
            ):
                with self.subTest(query=query, minutes=minutes):
                    at = now - timedelta(minutes=minutes)
                    os.utime(path, (at.timestamp(), at.timestamp()))
                    self.assertEqual(
                        {
                            "state": "ready",
                            "at": at.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                            "tool": tool,
                            "silent": silent,
                        },
                        self.read(progress="signal", **query),
                    )
            self.path.write_bytes(encoded(message("no call yet")))
            self.assertIsNone(self.read(progress="signal")["tool"])
            self.assertEqual(400, self.request(progress="signal", before="token")[0])
            self.assertEqual(400, self.request(progress="other")[0])
            self.assertEqual(403, self.request(origin="cross-site", progress="signal")[0])
            self.conn.execute("UPDATE sessions SET status='ended' WHERE id=?", (SID,))
            self.assertEqual(unavailable, self.read(progress="signal"))
            self.assertEqual(unavailable, self.read(progress="signal", agent_id="worker"))

    def test_live_progress_stops_at_three_complete_calls_within_the_tail(self) -> None:
        self.child_row("worker")
        path = self.root / SID / "subagents" / "agent-worker.jsonl"
        path.parent.mkdir(parents=True)

        def call(name: str) -> dict:
            return {
                **message("ignored", role="assistant"),
                "agentId": "worker",
                "message": {"content": [{"type": "tool_use", "name": name, "input": {}}]},
            }

        path.write_bytes(
            encoded(*(call(name) for name in ("One", "Two", "Three", "Four", "Five")))[:-1]
        )
        query = {"progress": "tools", "agent_id": "worker"}
        self.assertEqual(
            [{"name": "Two"}, {"name": "Three"}, {"name": "Four"}],
            self.read(**query)["tools"],
        )
        path.write_bytes(
            encoded(call("Old")) + b"x" * WINDOW + encoded(call("Suffix"), call("Fresh"))
        )
        self.assertEqual([{"name": "Fresh"}], self.read(**query)["tools"])

    def test_codex_progress_excludes_copied_history_results_and_mismatched_threads(self) -> None:
        child = "00000000-0000-4000-8000-000000000022"
        parent = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        parent.write_bytes(encoded({"type": "session_meta", "payload": {"id": OTHER}}))
        self.add(OTHER, "codex", parent)
        path = self.root / f"rollout-2026-11-01T10-10-10-{child}.jsonl"
        started = normalize.lifecycle_event(
            "codex",
            "subagent-start",
            {"session_id": OTHER, "agent_id": child, "transcript_path": str(path)},
            event_uid="00000000-0000-4000-8000-000000000033",
            occurred_at="2026-11-01T10:10:11.000Z",
        )
        assert started is not None
        self.assertTrue(ingest.record(self.conn, started, delivery="direct"))
        header = {
            "type": "session_meta",
            "payload": {
                "id": child,
                "parent_thread_id": OTHER,
                "history_mode": "paginated",
                "subagent_history_start_ordinal": 7,
            },
        }
        tool = {
            "type": "response_item",
            "payload": {
                "type": "function_call",
                "name": "inspect",
                "arguments": json.dumps({"description": "Inspect labels", "cmd": "private input"}),
            },
        }
        path.write_bytes(
            encoded(
                header,
                {**tool, "ordinal": 6},
                {**tool, "ordinal": 7},
                {**tool, "ordinal": 8, "thread_id": SID},
                {
                    "type": "response_item",
                    "ordinal": 9,
                    "payload": {
                        "type": "custom_tool_call",
                        "name": "apply_patch",
                        "input": "private patch",
                    },
                },
                {
                    "type": "response_item",
                    "ordinal": 10,
                    "payload": {
                        "type": "function_call_output",
                        "output": "private result",
                    },
                },
            )
        )
        self.assertEqual(
            {
                "state": "ready",
                "tools": [
                    {"name": "inspect", "description": "Inspect labels"},
                    {"name": "apply_patch"},
                ],
            },
            self.read(session_id=OTHER, agent_id=child, progress="tools"),
        )

    def test_subagent_never_falls_back_to_its_parent(self) -> None:
        self.assertEqual("unavailable", self.read(agent_id="worker")["state"])
        path = self.root / SID / "subagents" / "agent-worker.jsonl"
        path.parent.mkdir(parents=True)
        path.write_bytes(encoded({**message("nested"), "agentId": "worker", "isSidechain": True}))
        self.assertEqual("nested", self.read(agent_id="worker")["entries"][0]["text"])
        path.write_bytes(encoded({**message("wrong"), "agentId": "different"}))
        self.assertEqual("unavailable", self.read(agent_id="worker")["state"])

    def test_pages_follow_appends_once_and_reject_an_in_place_rewrite(self) -> None:
        self.path.write_bytes(encoded(*(message(str(i)) for i in range(92))))
        page = self.read()
        first = page
        lines: list[dict] = []
        for _ in range(5):
            lines = page["entries"] + lines
            if not page["before"]:
                break
            page = self.read(before=page["before"])
        self.assertFalse(page["before"])
        self.assertEqual(list(range(92)), [int(row["text"]) for row in lines])
        self.assertEqual(len(lines), len({row["id"] for row in lines}))
        tail = encoded(message("последняя"))
        with self.path.open("ab") as out:
            out.write(tail[:-3])
        self.assertFalse(self.read(after=first["after"])["entries"])
        with self.path.open("ab") as out:
            out.write(tail[-3:])
        later = self.read(after=first["after"])
        self.assertEqual(["последняя"], [item["text"] for item in later["entries"]])
        self.assertFalse(self.read(after=later["after"])["entries"])
        self.path.write_bytes(encoded(message("rotated")))
        self.assertEqual("reset", self.read(after=later["after"])["state"])

    def test_invalid_and_overlong_lines_keep_earlier_records_reachable(self) -> None:
        self.path.write_bytes(
            encoded(message("first"))
            + b"x" * (WINDOW * 2 + 97)
            + b"\n"
            + b"{\xff\n"
            + encoded(message("last"))
        )
        page = self.read()
        seen: list[str] = []
        for _ in range(6):
            seen = [row["text"] for row in page["entries"]] + seen
            if not page["before"]:
                break
            previous = page["before"]
            page = self.read(before=previous)
            self.assertNotEqual(previous, page["before"])
        self.assertEqual(["first", "last"], seen)

    def codex_journal(self, *lines: bytes, end: bytes = b"") -> Path:
        path = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        path.write_bytes(
            encoded({"type": "session_meta", "payload": {"id": OTHER}}) + b"".join(lines) + end
        )
        self.add(OTHER, "codex", path)
        return path

    def walk(self, key: str, page: dict, session: str = OTHER) -> tuple[list[str], int]:
        """The texts and the skips of `page` and every page after it, read by cursor `key`."""

        pages = [page]
        while pages[-1][key] and (key == "before" or pages[-1]["has_newer"]):
            pages.append(self.read(session_id=session, **{key: pages[-1][key]}))
            self.assertLess(len(pages), 30)
        ordered = pages if key == "after" else pages[::-1]
        texts = [row["text"] for one in ordered for row in one["entries"] if "text" in row]
        return texts, sum(one["skipped"] for one in pages)

    def test_an_overlong_record_counts_once_and_only_if_it_may_hold_a_message(self) -> None:
        def said(text: str) -> bytes:
            return encoded(
                {"type": "event_msg", "payload": {"type": "user_message", "message": text}}
            )

        output = {"type": "custom_tool_call_output", "call_id": "c"}
        for size in (300 * 1024, WINDOW + 5, 2 * WINDOW + 97, 5 * WINDOW):
            text = "x" * size
            for name, line, count in (
                ("service", encoded({"timestamp": "t", "type": "compacted", "payload": text}), 0),
                (
                    "result",
                    encoded({"type": "response_item", "payload": {**output, "output": text}}),
                    1,
                ),
                (
                    "a type named inside a value",
                    encoded({"note": {"type": "compacted"}, "x": text, "type": "event_msg"}),
                    1,
                ),
                ("damaged", b'{"type" "compacted"' + text.encode() + b"\n", 1),
            ):
                # A record is read whole up to a limit and passed over beyond it.
                for longest in (transcript_window.LONGEST, WINDOW):
                    with (
                        self.subTest(name, size=size, longest=longest),
                        mock.patch.object(transcript_window, "LONGEST", longest),
                    ):
                        self.codex_journal()
                        start = self.read(session_id=OTHER)["after"]
                        self.codex_journal(said("first"), line, said("last"))
                        want = (["first", "last"], count)
                        self.assertEqual(want, self.walk("before", self.read(session_id=OTHER)))
                        self.assertEqual(
                            want, self.walk("after", self.read(session_id=OTHER, after=start))
                        )

    def test_a_beginning_past_the_search_counts_once_whatever_the_record_is(self) -> None:
        line = encoded({"type": "compacted", "payload": "x" * (35 * WINDOW)})
        self.codex_journal(line)
        with mock.patch.object(transcript_window, "LONGEST", WINDOW):
            self.assertEqual(([], 1), self.walk("before", self.read(session_id=OTHER)))

    def test_an_unfinished_overlong_line_counts_once_and_then_the_next_record_is_read(self) -> None:
        for kind, count in (("compacted", 0), ("response_item", 1)):
            with self.subTest(kind):
                line = encoded({"type": kind, "payload": "x" * (3 * WINDOW)})
                path = self.codex_journal(line[:-1])
                first = self.read(session_id=OTHER)
                self.assertTrue(first["live"])
                self.assertEqual(count, first["skipped"])
                self.assertEqual(([], count), self.walk("before", first))
                with path.open("ab") as out:
                    out.write(
                        b"\n"
                        + encoded(
                            {
                                "type": "event_msg",
                                "payload": {"type": "user_message", "message": "after it"},
                            }
                        )
                    )
                later = self.read(session_id=OTHER, after=first["after"])
                self.assertEqual((["after it"], 0), self.walk("after", later))

    def test_the_end_of_an_overlong_last_line_is_no_record_of_its_own(self) -> None:
        inner = encoded(message("not a record"))[:-1]
        inner += b" " * (WINDOW - len(inner))
        self.path.write_bytes(encoded(message("first")) + b"x" * WINDOW + inner)
        self.conn.execute("UPDATE sessions SET status='ended'")
        page = self.read()
        self.assertFalse(page["live"])
        self.assertEqual((["first"], 1), self.walk("before", page, SID))

    def test_initial_http_page_does_not_scan_a_large_journal(self) -> None:
        with self.path.open("ab") as out:
            out.seek(0, 2)
            out.truncate(112 * 1024 * 1024)
        with self.path.open("ab") as out:
            out.write(b"\n" + encoded(*(message(str(i)) for i in range(40))))
        opened = self.path.open("rb")
        with opened, mock.patch("server.session_transcript.open") as opener:
            traced = mock.MagicMock(wraps=opened)
            opener.return_value.__enter__.return_value = traced
            page = self.request()[1]
        self.assertEqual(30, len(page["entries"]))
        self.assertEqual("39", page["entries"][-1]["text"])
        self.assertIsNotNone(page["before"])
        sizes = [c.args[0] for c in traced.read.call_args_list]
        self.assertTrue(all(n >= 0 for n in sizes))
        self.assertLessEqual(sum(sizes), WINDOW + 1024)
        self.assertLessEqual(len(traced.readline.call_args_list), 64)
        self.assertLessEqual(len(json.dumps(page).encode()), 128 * 1024)

    def test_claude_fork_shows_only_its_own_records_after_a_long_inherited_prefix(self) -> None:
        foreign = encoded(message("foreign", session=OTHER))
        self.path.write_bytes(foreign * 5400 + encoded(message("ours")))
        page = self.read()
        self.assertEqual(["ours"], [item["text"] for item in page["entries"]])
        for _ in range(10):
            if not page["before"]:
                break
            page = self.read(before=page["before"])
            self.assertEqual([], page["entries"])
        self.assertIsNone(page["before"])
        with self.path.open("ab") as out:
            out.write(foreign + encoded(message("also ours")))
        latest = self.read()
        self.assertEqual(["ours", "also ours"], [item["text"] for item in latest["entries"]])

    def test_codex_fork_keeps_only_messages_explicitly_owned_by_this_thread(self) -> None:
        path = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        self.add(OTHER, "codex", path)

        def marked(thread: str, item: dict) -> dict:
            return {
                "type": "event_msg",
                "payload": {
                    "type": "item_completed",
                    "thread_id": thread,
                    "item": item,
                },
            }

        reply = {"type": "AgentMessage", "content": [{"type": "Text", "text": "our reply"}]}
        path.write_bytes(
            encoded(
                {"type": "session_meta", "payload": {"id": OTHER, "forked_from_id": SID}},
                {"type": "session_meta", "payload": {"id": SID}},
                {"type": "event_msg", "payload": {"type": "user_message", "message": "copied"}},
                {
                    "type": "response_item",
                    "payload": {"type": "function_call_output", "output": "foreign output"},
                },
                marked(
                    SID, {"type": "AgentMessage", "content": [{"type": "Text", "text": "foreign"}]}
                ),
                marked(OTHER, reply),
                marked(
                    OTHER,
                    {
                        "type": "CommandExecution",
                        "command": ["whoami"],
                        "aggregated_output": "mine",
                        "exit_code": 0,
                    },
                ),
            )
        )
        page = self.read(session_id=OTHER)
        self.assertEqual(["assistant", "tool", "result"], [e["kind"] for e in page["entries"]])
        self.assertEqual("our reply", page["entries"][0]["text"])
        detail = self.request(session_id=OTHER, detail=page["entries"][-1]["detail_token"])
        self.assertEqual("mine", detail[1]["text"])
        path.write_bytes(
            encoded(
                {"type": "session_meta", "payload": {"id": SID}},
                {"type": "session_meta", "payload": {"id": OTHER}},
                marked(OTHER, reply),
            )
        )
        self.assertEqual("unavailable", self.read(session_id=OTHER)["state"])

    def _thread_file(self, thread: str, parent: str | None, folder: str, text: str) -> Path:
        path = self.root / folder / f"rollout-2026-11-01T10-10-10-{thread}.jsonl"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(
            encoded(
                {"type": "session_meta", "payload": {"id": thread, "parent_thread_id": parent}},
                {"type": "event_msg", "payload": {"type": "user_message", "message": text}},
                {
                    "type": "response_item",
                    "payload": {"type": "function_call", "name": "inspect", "arguments": "{}"},
                },
            )
        )
        return path

    def _thread_event(self, index: int, kind: str, path: Path, **fields: str) -> None:
        event = normalize.lifecycle_event(
            "codex",
            kind,
            {"session_id": OTHER, "transcript_path": str(path), **fields},
            event_uid=f"00000000-0000-4000-8000-{index:012d}",
            occurred_at=f"2026-11-01T10:10:{index:02d}.000Z",
        )
        assert event is not None
        self.assertTrue(ingest.record(self.conn, event, delivery="direct"))

    def test_recorded_grandchild_reopens_from_the_card_and_the_conversation(self) -> None:
        middle = "00000000-0000-4000-8000-000000000022"
        leaf = "00000000-0000-4000-8000-000000000033"
        root = self._thread_file(OTHER, None, "one", "root")
        between = self._thread_file(middle, OTHER, "two", "caller")
        path = self._thread_file(leaf, middle, "three", "leaf")
        self._thread_event(1, "session-start", root)
        self._thread_event(2, "subagent-start", between, agent_id=middle)
        self._thread_event(3, "subagent-start", path, agent_id=leaf)
        card = {"session_id": OTHER, "agent_id": leaf}
        nested = {"session_id": middle, "agent_id": leaf, "via": OTHER}
        tree = self.read(session_id=OTHER, children="1")
        listed = {i["target"]["agent_id"]: i["target"] for i in tree["children"]}
        self.assertEqual({middle, leaf}, set(listed))
        for target in (listed[leaf], card, nested):
            with self.subTest(target=target):
                page = self.read(**target)
                self.assertEqual("ready", page["state"])
                self.assertEqual("leaf", page["entries"][0]["text"])
                self.assertTrue(page["live"])
        self.assertEqual([{"name": "inspect"}], self.read(**card, progress="tools")["tools"])
        self._thread_event(
            4, "subagent-stop", between, agent_id=leaf, agent_transcript_path=str(path)
        )
        before = self.conn.total_changes
        for target in (card, nested):
            page = self.read(**target)
            self.assertEqual("ready", page["state"])
            self.assertFalse(page["live"])
        self.assertTrue(self.read(session_id=OTHER, agent_id=middle)["live"])
        self.assertEqual("unavailable", self.read(**card, progress="tools")["state"])
        self.assertEqual(before, self.conn.total_changes)
        # Revalidate the whole chain on every request, even a direct card link.
        for parent in (SID, leaf, middle, None):
            self._thread_file(middle, parent, "two", "unrelated")
            for target in (card, nested):
                with self.subTest(parent=parent, target=target):
                    self.assertEqual("unavailable", self.read(**target)["state"])
        self._thread_file(middle, OTHER, "two", "caller")
        self.conn.execute("UPDATE sessions SET client='claude' WHERE agent_id=?", (middle,))
        self.assertEqual("unavailable", self.read(**card)["state"])

    def test_registered_lineage_has_the_same_cursor_and_depth_bound_as_an_explicit_route(
        self,
    ) -> None:
        root = self._thread_file(OTHER, None, "root", "owner")
        self._thread_event(1, "session-start", root)
        parents = [OTHER]
        for index in range(MAX_ANCESTORS + 2):
            agent = f"00000000-0000-4000-8000-{index + 200:012d}"
            path = self._thread_file(agent, parents[-1], str(index), str(index))
            self._thread_event(index + 2, "subagent-start", path, agent_id=agent)
            if index >= MAX_ANCESTORS:
                flat = self.read(session_id=OTHER, agent_id=agent)
                if index == MAX_ANCESTORS:
                    route = {
                        "session_id": parents[-1],
                        "agent_id": agent,
                        "via": ",".join(parents[:-1]),
                    }
                    self.assertEqual("ready", flat["state"])
                    self.assertEqual(str(index), flat["entries"][0]["text"])
                    self.assertEqual(flat, self.read(**route))
                    self.assertEqual([], self.read(**route, after=flat["after"])["entries"])
                else:
                    self.assertEqual("unavailable", flat["state"])
            parents.append(agent)

    def test_a_flat_link_finds_an_unrecorded_parent_path_as_the_explicit_link_does(self) -> None:
        middle = "00000000-0000-4000-8000-000000000022"
        leaf = "00000000-0000-4000-8000-000000000033"
        root = self._thread_file(OTHER, None, "together", "root")
        between = self._thread_file(middle, OTHER, "together", "caller")
        path = self._thread_file(leaf, middle, "separate", "leaf")
        self._thread_event(1, "session-start", root)
        self._thread_event(2, "subagent-start", between, agent_id=middle)
        self._thread_event(3, "subagent-start", path, agent_id=leaf)
        self.conn.execute("UPDATE sessions SET transcript_path='' WHERE agent_id=?", (middle,))
        for start in (root, between):
            self.conn.execute(
                "UPDATE sessions SET transcript_path=? WHERE id=?", (str(start), OTHER)
            )
            nested = self.read(session_id=middle, agent_id=leaf, via=OTHER)
            self.assertEqual("ready", nested["state"])
            self.assertEqual(nested, self.read(session_id=OTHER, agent_id=leaf))
        self._thread_file(middle, SID, "together", "unrelated")
        self.assertEqual("unavailable", self.read(session_id=OTHER, agent_id=leaf)["state"])

    def test_misfiled_child_path_recovers_only_a_recorded_verified_root_read_only(self) -> None:
        child = "00000000-0000-4000-8000-000000000022"
        root = self._thread_file(OTHER, None, "first", "root")
        path = self._thread_file(child, OTHER, "second", "agent")
        self._thread_event(1, "session-start", root)
        self._thread_event(2, "subagent-start", path, agent_id=child)
        # A previous release copied the child's path into its parent's row.
        self.conn.execute("UPDATE sessions SET transcript_path=? WHERE id=?", (str(path), OTHER))
        self.conn.execute("UPDATE sessions SET transcript_path='' WHERE agent_id=?", (child,))
        before = self.conn.total_changes
        self.assertEqual("ready", self.read(session_id=OTHER)["state"])
        self.assertEqual("root", self.read(session_id=OTHER)["entries"][0]["text"])
        self.assertEqual("ready", self.read(session_id=OTHER, agent_id=child)["state"])
        self.assertEqual("agent", self.read(session_id=OTHER, agent_id=child)["entries"][0]["text"])
        self.assertEqual(before, self.conn.total_changes)
        self._thread_file(OTHER, SID, "first", "unrelated")
        self.assertEqual("unavailable", self.read(session_id=OTHER)["state"])
        self._thread_file(OTHER, None, "first", "root")
        self.conn.rollback()
        with mock.patch.object(ingest, "IDENTITY_STATE", "unconfirmed"):
            self._thread_event(1, "session-start", root)
        self._thread_event(2, "subagent-start", path, agent_id=child)
        self.conn.execute("UPDATE sessions SET transcript_path=? WHERE id=?", (str(path), OTHER))
        self.assertEqual("unavailable", self.read(session_id=OTHER)["state"])

    def test_codex_grandchild_reopens_only_through_its_verified_parent_chain(self) -> None:
        middle = "00000000-0000-4000-8000-000000000022"
        leaf = "00000000-0000-4000-8000-000000000033"

        def path(thread: str) -> Path:
            return self.root / f"rollout-2026-11-01T10-10-10-{thread}.jsonl"

        def header(thread: str, parent: str | None) -> dict:
            return {"type": "session_meta", "payload": {"id": thread, "parent_thread_id": parent}}

        def spawned(thread: str, kid: str) -> dict:
            return {
                "type": "event_msg",
                "payload": {
                    "type": "collab_agent_spawn_end",
                    "sender_thread_id": thread,
                    "new_thread_id": kid,
                },
            }

        self.add(OTHER, "codex", path(OTHER))
        path(OTHER).write_bytes(encoded(header(OTHER, None), spawned(OTHER, middle)))
        path(middle).write_bytes(encoded(header(middle, OTHER), spawned(middle, leaf)))
        path(leaf).write_bytes(
            encoded(
                header(leaf, middle),
                {"type": "event_msg", "payload": {"type": "user_message", "message": "deep"}},
            )
        )
        self.assertEqual("unavailable", self.read(session_id=OTHER, agent_id=SID)["state"])
        top = self.read(session_id=OTHER)["entries"][0]["child"]
        self.assertNotIn("via", top)
        deep = self.read(**top)["entries"][0]["child"]
        self.assertEqual(
            {"client": "codex", "session_id": middle, "agent_id": leaf, "via": OTHER}, deep
        )
        self.assertEqual("deep", self.read(**deep)["entries"][0]["text"])
        self.assertEqual("unavailable", self.read(session_id=OTHER, agent_id=leaf)["state"])
        self.assertEqual(400, self.request(session_id=middle, agent_id=leaf, via=middle)[0])
        self.assertEqual(
            400, self.request(session_id=middle, agent_id=leaf, via="../outside-session")[0]
        )
        path(middle).write_bytes(encoded(header(middle, SID), spawned(middle, leaf)))
        self.assertEqual("unavailable", self.read(**deep)["state"])

    def test_paginated_child_uses_inclusive_native_ordinal_and_revalidates_its_details(
        self,
    ) -> None:
        child = "00000000-0000-4000-8000-000000000022"

        def path(thread: str) -> Path:
            return self.root / f"rollout-2026-11-01T10-10-10-{thread}.jsonl"

        parent_meta = {"type": "session_meta", "payload": {"id": OTHER}}
        child_meta: dict = {
            "type": "session_meta",
            "ordinal": 0,
            "payload": {
                "id": child,
                "parent_thread_id": OTHER,
                "history_mode": "paginated",
                "subagent_history_start_ordinal": 7,
            },
        }

        def output(stamp: object, text: str, **fields: str) -> dict:
            return {
                "type": "response_item",
                "ordinal": stamp,
                "payload": {
                    "type": "function_call_output",
                    "output": text,
                    **fields,
                },
            }

        self.add(OTHER, "codex", path(OTHER))
        path(OTHER).write_bytes(encoded(parent_meta))
        prefix = output(6, "inherited")
        own = output(7, "boundary")
        path(child).write_bytes(
            encoded(
                child_meta,
                prefix,
                own,
                output(8, "wrong", thread_id=SID),
                output(True, "bool"),
                output("9", "untyped"),
            )
        )
        page = self.read(session_id=OTHER, agent_id=child)
        self.assertEqual("verified_thread_only", page["visibility"])
        self.assertEqual(["result"], [e["kind"] for e in page["entries"]])
        token = page["entries"][0]["detail_token"]
        self.assertEqual(
            "boundary", self.request(session_id=OTHER, agent_id=child, detail=token)[1]["text"]
        )
        child_meta["payload"]["history_mode"] = "legacy"
        path(child).write_bytes(encoded(child_meta, prefix, own))
        restricted = self.read(session_id=OTHER, agent_id=child)
        self.assertEqual([], restricted["entries"])
        self.assertEqual("verified_thread_only", restricted["visibility"])
        self.assertEqual(404, self.request(session_id=OTHER, agent_id=child, detail=token)[0])

    def test_large_valid_patch_is_opt_in_clipped_and_an_oversized_one_cannot_hide_its_neighbours(
        self,
    ) -> None:
        def patch_row(text: str) -> dict:
            return {
                "type": "response_item",
                "payload": {"type": "custom_tool_call", "name": "apply_patch", "input": text},
            }

        def prompt(text: str) -> dict:
            return {"type": "event_msg", "payload": {"type": "user_message", "message": text}}

        path = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        self.add(OTHER, "codex", path)
        path.write_bytes(
            encoded({"type": "session_meta", "payload": {"id": OTHER}}, prompt("start"))
        )
        start = self.read(session_id=OTHER)
        self.assertNotIn("visibility", start)
        small = patch_row("private diff " * 12000)
        with path.open("ab") as out:
            out.write(
                encoded(small)
                + encoded(patch_row("private oversized diff " * 60000))
                + encoded(prompt("end"))[:-1]
            )
        new = self.read(session_id=OTHER, after=start["after"])
        commands = new["entries"].copy()
        skipped = new["skipped"]
        for _ in range(5):
            next_page = self.read(session_id=OTHER, after=new["after"])
            commands.extend(next_page["entries"])
            skipped += next_page["skipped"]
            if new["after"] == next_page["after"]:
                break
            new = next_page
        self.assertEqual(["tool"], [e["kind"] for e in commands])
        self.assertGreaterEqual(skipped, 1)
        self.assertNotIn("private", json.dumps(commands))
        detail = self.request(session_id=OTHER, detail=commands[0]["detail_token"])[1]
        self.assertTrue(detail["truncated"])
        self.assertLessEqual(len(detail["text"].encode()), 120 * 1024)
        self.assertTrue(detail["text"].startswith("private diff "))
        with path.open("ab") as out:
            out.write(b"\n")
        last = self.read(session_id=OTHER, after=new["after"])
        self.assertEqual(["end"], [row["text"] for row in last["entries"]])

    def test_a_claude_result_with_a_picture_is_no_skipped_record(self) -> None:
        picture = "AAAA" * 50000
        shown = {"type": "image", "source": {"type": "base64", "data": picture}}
        part = {"type": "tool_result", "tool_use_id": "t1", "content": [shown]}
        row = {
            **message("ignored"),
            "message": {"role": "user", "content": [part]},
            "toolUseResult": {"type": "image", "file": {"base64": picture}},
        }
        asked = message("Покажи")
        self.path.write_bytes(encoded(asked, row))
        page = self.read()
        self.assertEqual(0, page["skipped"])
        self.assertEqual(["user", "result"], [entry["kind"] for entry in page["entries"]])
        self.assertNotIn("AAAA", json.dumps(page))
        # Words as long as the picture are no picture: the record stays skipped.
        self.path.write_bytes(encoded(asked, {**row, "note": "слово " * 50000}))
        self.assertEqual(1, self.read()["skipped"])

    def test_a_record_longer_than_a_window_is_read_when_pictures_make_it_long(self) -> None:
        def seen(words: str) -> dict:
            row = message("")
            picture = {"type": "image", "source": {"type": "base64", "data": "AAAA" * WINDOW}}
            row["message"]["content"] = [{"type": "text", "text": words}, picture]
            return row

        said = ["Before", "First picture", "Second picture", "After"]
        rows = [message(said[0]), seen(said[1]), seen(said[2]), message(said[3])]
        self.path.write_bytes(encoded(*rows))
        back: list[dict] = []
        page = self.read()
        while True:
            self.assertEqual(0, page["skipped"])
            back = [*page["entries"], *back]
            if not page["before"]:
                break
            page = self.read(before=page["before"])
        self.assertEqual(said, [entry["text"] for entry in back])
        replies = self.read(replies="1")["replies"]
        self.assertEqual(said, [reply["text"] for reply in replies])
        forward, page = [], self.read(after=replies[1]["from"])
        while True:
            self.assertEqual(0, page["skipped"])
            forward += page["entries"]
            if not page["has_newer"]:
                break
            page = self.read(after=page["after"])
        self.assertEqual(said[1:], [entry["text"] for entry in forward])

    def test_codex_image_fits_a_page_even_when_split_across_live_reads(self) -> None:
        path = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        self.add(OTHER, "codex", path)
        path.write_bytes(encoded({"type": "session_meta", "payload": {"id": OTHER}}))
        image = {"type": "input_image", "image_url": "data:image/png;base64," + "AAAA" * 100000}

        def response(**payload: object) -> dict:
            return {"type": "response_item", "payload": payload}

        anchor = self.read(session_id=OTHER)["after"]
        raw = encoded(response(type="message", role="user", content=[image]))
        prompt = {"type": "event_msg", "payload": {"type": "user_message", "message": "read"}}
        with path.open("ab") as out:
            out.write(raw[:-1])
        waiting = self.read(session_id=OTHER, after=anchor)
        self.assertEqual(0, waiting["skipped"])
        with path.open("ab") as out:
            out.write(b"\n" + encoded(prompt))
        for page in (
            self.read(session_id=OTHER),
            self.read(session_id=OTHER, after=waiting["after"]),
        ):
            self.assertEqual(0, page["skipped"])
            self.assertEqual(["read"], [e["text"] for e in page["entries"]])
        command = response(
            type="function_call",
            name="exec_command",
            arguments=json.dumps({"cmd": "private", "description": "Check  labels"}),
        )
        output = response(
            type="function_call_output", output=[image, {"type": "input_text", "text": "shown"}]
        )
        path.write_bytes(
            encoded({"type": "session_meta", "payload": {"id": OTHER}}, command, output)
        )
        call, result = self.read(session_id=OTHER)["entries"]
        self.assertEqual("Check labels", call["text"])
        self.assertNotIn("private", json.dumps(call))
        self.assertEqual(
            "private", self.read(session_id=OTHER, detail=call["detail_token"])["text"]
        )
        self.assertNotIn("AAAA", json.dumps(result))
        detail = self.read(session_id=OTHER, detail=result["detail_token"])
        self.assertEqual({"text": "shown", "truncated": False}, detail)
        path.write_bytes(
            encoded({"type": "session_meta", "payload": {"id": OTHER}})
            + raw[:-3]
            + b"\n"
            + encoded(prompt)
        )
        damaged = self.read(session_id=OTHER)
        self.assertEqual(1, damaged["skipped"])
        self.assertEqual(["read"], [e["text"] for e in damaged["entries"]])

    def test_codex_never_returns_system_instructions_or_raw_payloads(self) -> None:
        file = self.root / f"rollout-2026-11-01T10-10-10-{OTHER}.jsonl"
        self.add(OTHER, "codex", file)
        file.write_bytes(
            encoded(
                {"type": "session_meta", "payload": {"id": OTHER, "instructions": "private"}},
                {"type": "response_item", "payload": {"type": "reasoning", "summary": "private"}},
                {"type": "event_msg", "payload": {"type": "user_message", "message": "visible"}},
            )
        )
        page = self.read(client="codex", session_id=OTHER)
        self.assertEqual(["visible"], [item["text"] for item in page["entries"]])
        self.assertNotIn("private", json.dumps(page))
