"""No tracked file but the changelog names an MCP tool that was removed.

A module of its own, since it reads the whole tree: `tests/affected.py` runs it on every
change of a file that is not Python (`WHOLE_TREE`), and it takes a second.
"""

from __future__ import annotations

import subprocess
import unittest
from pathlib import Path

from server.planning import tools as planning_tools

ROOT = Path(__file__).resolve().parents[1]


class RemovedToolNamesTests(unittest.TestCase):
    def test_no_tracked_file_but_the_changelog_names_a_removed_tool(self) -> None:
        """The skill, the docs, the web client and the rest: only history keeps the old names.

        Python is left out: the domain functions behind the HTTP writes share these
        names, and the refusal table must spell them. Their tool use is held by the
        catalogue and instruction checks of `tests/test_mcp_surface.py`.
        """

        try:
            listed = subprocess.run(
                ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True
            ).stdout.decode("utf-8")
        except (OSError, subprocess.CalledProcessError) as missing:
            self.skipTest(f"not a Git checkout: {missing}")
        found: list[str] = []
        for path in filter(None, listed.split("\0")):
            if path == "CHANGELOG.md" or path.endswith(".py"):
                continue
            try:
                text = (ROOT / path).read_bytes().decode("utf-8", errors="replace")
            except OSError:
                continue
            found.extend(f"{path}: {name}" for name in planning_tools.REMOVED_TOOLS if name in text)
        self.assertEqual([], found)


if __name__ == "__main__":
    unittest.main()
