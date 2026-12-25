"""Window boundaries are independent of the two client formats."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import cast

from server import transcript_window
from server.executions.drivers.contract import ExecutionDriver
from server.transcript_window import MAX_LINE, PAGE_BLOCKS, WINDOW, Source, StaleError, Window


def blocks(row: dict, **_context: object) -> list[dict]:
    return [{"kind": "user", "text": str(value)} for value in row.get("items", [])]


def line(first: int, count: int) -> bytes:
    return (json.dumps({"items": list(range(first, first + count))}) + "\n").encode()


class WindowTests(unittest.TestCase):
    def setUp(self) -> None:
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "journal.jsonl"
        self.stream = self.enterContext(path.open("w+b"))
        driver = cast(ExecutionDriver, SimpleNamespace(read_transcript_record=blocks))
        self.source = Source("a", None, "fixture.jsonl", driver, True)

    def append(self, value: bytes) -> None:
        self.stream.seek(0, 2)
        self.stream.write(value)
        self.stream.flush()

    def page(self, before: str = "", after: str = "") -> dict:
        return Window(self.source, self.stream).page(before, after)

    def test_splitting_a_physical_line_in_both_directions_loses_no_block(self) -> None:
        self.append(line(0, 80))
        newest = self.page()
        self.assertEqual(PAGE_BLOCKS, len(newest["entries"]))
        middle = self.page(before=newest["before"])
        oldest = self.page(before=middle["before"])
        self.assertIsNone(oldest["before"])
        records = oldest["entries"] + middle["entries"] + newest["entries"]
        self.assertEqual(list(range(80)), [int(x["text"]) for x in records])
        self.append(line(80, 62) + line(142, 2))
        for _ in range(3):
            newest = self.page(after=newest["after"])
            records += newest["entries"]
        self.assertEqual(list(range(144)), [int(x["text"]) for x in records])
        self.assertEqual(144, len({x["id"] for x in records}))
        with self.assertRaises(StaleError):
            self.page(before=newest["after"])

    def test_closed_tail_drains_across_blocks_and_empty_pages_without_repolling(self) -> None:
        self.append(line(0, 1))
        anchor = self.page()["after"]
        self.append(b"{}\n" * 1030 + line(1, 68)[:-1])
        self.source = replace(self.source, live=False)
        seen: list[int] = []
        for wanted in [0, 30, 30, 8]:
            page = self.page(after=anchor)
            self.assertFalse(page["live"])
            self.assertEqual(wanted, len(page["entries"]))
            self.assertEqual(wanted != 8, page["has_newer"])
            self.assertNotEqual(anchor, page["after"])
            anchor = page["after"]
            seen.extend(int(item["text"]) for item in page["entries"])
        self.assertEqual(list(range(1, 69)), seen)

    def test_pending_live_line_waits_and_full_final_page_stops(self) -> None:
        self.append(line(0, 1))
        anchor = self.page()["after"]
        self.append(line(1, PAGE_BLOCKS)[:-1])
        partial = self.page(after=anchor)
        self.assertFalse(partial["has_newer"])
        self.assertEqual([], partial["entries"])
        self.append(b"\n")
        final = self.page(after=anchor)
        self.assertEqual(PAGE_BLOCKS, len(final["entries"]))
        self.assertFalse(final["has_newer"])

    def test_same_size_rewrite_with_unchanged_edges_invalidates_the_tail(self) -> None:
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "rewrite.jsonl"
        self.stream = self.enterContext(path.open("w+b"))
        self.append(line(1, 100))
        anchor = self.page()["after"]
        middle = line(1, 100).index(b"50")
        self.stream.seek(middle)
        self.stream.write(b"7")
        self.stream.flush()
        newer = os.fstat(self.stream.fileno()).st_mtime_ns + 2_000_000_000
        os.utime(path, ns=(newer, newer))
        with self.assertRaises(StaleError):
            self.page(after=anchor)

    def test_a_live_partial_line_is_retried_at_its_start(self) -> None:
        self.append(line(0, 1) + line(1, 1)[:-1])
        initial = self.page()
        self.assertEqual(["0"], [r["text"] for r in initial["entries"]])
        self.append(b"\n")
        self.assertEqual(["1"], [r["text"] for r in self.page(after=initial["after"])["entries"]])

    def test_large_and_invalid_rows_never_turn_a_suffix_into_a_message(self) -> None:
        self.append(line(0, 1))
        first = self.page()
        self.append(b"x" * WINDOW + line(111, 1) + b"{\x90\n" + line(1, 1))
        second = self.page(after=first["after"])
        third = self.page(after=second["after"])
        self.assertEqual([], second["entries"])
        self.assertEqual(["1"], [r["text"] for r in third["entries"]])
        seen: list[dict] = []
        page = self.page()
        for _ in range(4):
            seen = page["entries"] + seen
            if not page["before"]:
                break
            page = self.page(before=page["before"])
        self.assertEqual(["0", "1"], [r["text"] for r in seen])

    def test_many_blocks_on_one_line_remain_reachable_in_both_directions(self) -> None:
        self.append(line(0, 1))
        anchor = self.page()["after"]
        self.append(line(1, 1200))
        forward: list[int] = []
        for _ in range(41):
            page = self.page(after=anchor)
            forward.extend(int(item["text"]) for item in page["entries"])
            anchor = page["after"]
            if not page["entries"]:
                break
        self.assertEqual(list(range(1, 1201)), forward)
        before = ""
        reverse: list[int] = []
        for _ in range(42):
            page = self.page(before=before)
            reverse = [int(item["text"]) for item in page["entries"]] + reverse
            before = page["before"]
            if not before:
                break
        self.assertEqual(list(range(1201)), reverse)

    def test_what_is_cut_fills_the_wire_limit_whatever_it_is_written_in(self) -> None:
        for text in ("a" * 500, '"' * 500, 'say "x" ' * 80, "\x01" * 500, "я" * 500, '"я' * 300):
            with self.subTest(text=text[:8]):
                said, cut = transcript_window._short(text, 240)
                wire = len(json.dumps(said, ensure_ascii=False).encode()) - 2
                self.assertTrue(cut)
                self.assertLessEqual(wire, 240)
                self.assertGreater(wire, 240 - 6)
                self.assertTrue(text.startswith(said))
        self.assertEqual(('say "x"', False), transcript_window._short('say "x"', 240))

    def test_control_characters_and_invalid_unicode_fit_the_wire_limit(self) -> None:
        text = "\ud800" + "\x01" * 3500
        payload = (json.dumps({"items": [text]}) + "\n").encode()
        self.assertLess(len(payload), MAX_LINE)
        self.append(payload * PAGE_BLOCKS)
        page = self.page()
        self.assertLess(len(json.dumps(page, ensure_ascii=False).encode()), 128 * 1024)
        self.assertTrue(all(e["truncated"] for e in page["entries"]))
