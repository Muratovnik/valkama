"""A Codex rollout read the same whether Codex left it plain or compressed it."""

from __future__ import annotations

import tempfile
import unittest
from compression import zstd
from pathlib import Path

from server.telemetry import rollouts

LINES = b'{"type":"session_meta","payload":{"id":"t-1"}}\n{"type":"turn"}\n'


class RolloutFileTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.plain = self.folder / "rollout-2030-03-04T09-00-00-t-1.jsonl"
        self.packed = self.folder / (self.plain.name + ".zst")

    def write_packed(self, *, sized: bool) -> None:
        if sized:
            self.packed.write_bytes(zstd.compress(LINES))
            return
        with zstd.ZstdFile(self.packed, "wb") as out:
            out.write(LINES)

    def test_either_name_finds_the_plain_file_while_it_is_there_else_the_compressed_one(
        self,
    ) -> None:
        self.assertIsNone(rollouts.located(str(self.plain)))
        self.write_packed(sized=True)
        self.assertEqual(str(self.packed), rollouts.located(str(self.plain)))
        self.plain.write_bytes(LINES)
        self.assertEqual(str(self.plain), rollouts.located(str(self.packed)))
        other = self.folder / "notes.txt"
        other.write_text("x")
        self.assertEqual(str(other), rollouts.located(str(other)))

    def test_a_compressed_rollout_reads_as_its_plain_bytes_with_or_without_a_declared_size(
        self,
    ) -> None:
        for sized in (True, False):
            with self.subTest(sized=sized):
                self.write_packed(sized=sized)
                path = str(self.packed)
                self.assertEqual(len(LINES), rollouts.size(path))
                self.assertEqual(LINES.split(b"\n")[0] + b"\n", rollouts.first_line(path, 4096))
                with rollouts.open_bytes(path) as handle:
                    handle.seek(len(LINES.split(b"\n")[0]) + 1)
                    self.assertEqual(b'{"type":"turn"}\n', handle.read())

    def test_a_damaged_stream_raises_what_readers_catch(self) -> None:
        self.packed.write_bytes(zstd.compress(LINES)[:-4])
        with self.assertRaises(rollouts.DAMAGED), rollouts.open_bytes(str(self.packed)) as handle:
            handle.read()

    def test_names_of_both_forms_say_the_same_rollout_and_day(self) -> None:
        for name in (self.plain.name, self.packed.name):
            self.assertTrue(rollouts.is_rollout(name))
            self.assertEqual(self.plain.name[: -len(".jsonl")], rollouts.stem(name))
            self.assertEqual("2030-03-04", rollouts.day_of(name))
        self.assertFalse(rollouts.is_rollout("history.jsonl"))
        self.assertEqual("", rollouts.day_of("rollout-t-1.jsonl"))
        self.assertEqual(
            ["a.jsonl", "b.jsonl.zst"],
            rollouts.plain_first(["a.jsonl", "a.jsonl.zst", "b.jsonl.zst"]),
        )


if __name__ == "__main__":
    unittest.main()
