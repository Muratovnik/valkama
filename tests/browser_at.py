"""Run committed browser tests against another revision in a disposable checkout."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import git_worktrees, processes


class BrowserAtError(RuntimeError):
    """A baseline run could not be prepared or cleaned up."""


def _checked(command: list[str]) -> str:
    return _output(processes.run_text(command))


def _output(ran: processes.TextResult) -> str:
    if ran.returncode:
        raise BrowserAtError(ran.stderr.strip() or ran.stdout.strip())
    return ran.stdout


def _git(root: Path, *arguments: str) -> str:
    return _output(git_worktrees.git_text(root, *arguments))


def _commit(root: Path, revision: str) -> str:
    return _git(
        root, "rev-parse", "--verify", git_worktrees.safe_ref(revision) + "^{commit}"
    ).strip()


def _run_browser(tree: Path, specs: Path, log: Path) -> int:
    environment = {
        name: value
        for name, value in os.environ.items()
        if name.upper() not in {"VALKAMA_BROWSER_STORE", "VALKAMA_BROWSER_CLIPBOARD"}
    }
    with log.open("wb") as stream:
        return subprocess.run(
            ["node", "tests/browser/allowedRun.ts", f"--specs={specs}"],
            cwd=tree / "web",
            env=environment,
            stdout=stream,
            stderr=subprocess.STDOUT,
            check=False,
        ).returncode


def run(root: Path, out: Path, baseline: str, specs: Path) -> int:
    root = root.resolve()
    out = out.resolve()
    if not out.is_relative_to(root / "tmp"):
        raise BrowserAtError("the baseline output must stay under this checkout's tmp/")
    ignored = git_worktrees.git_text(str(root), "check-ignore", "-q", "--", str(out))
    if ignored.returncode != 0:
        raise BrowserAtError("the baseline output must be ignored")
    if not specs.is_file():
        raise BrowserAtError("specs must name a browser spec list file")
    base = _commit(root, baseline)
    tests_from = _commit(root, "HEAD")

    out.mkdir(parents=True, exist_ok=False)
    copied_specs = out / "specs.txt"
    shutil.copyfile(specs, copied_specs)
    tree = out / "checkout"
    tool = [sys.executable, str(root / "tests" / "worktree.py")]
    manifest: dict[str, object] = {"baseline": base, "tests": tests_from}
    try:
        _checked([*tool, "add", "--detach", str(tree), base])
        if not (tree / "web" / "node_modules").is_dir():
            raise BrowserAtError("this baseline needs its own npm modules before it can run")
        try:
            _git(
                tree,
                "restore",
                f"--source={tests_from}",
                "--staged",
                "--worktree",
                "--",
                "web/tests",
            )
            result = _run_browser(tree, copied_specs, out / "browser.log")
            manifest["exit"] = result
        finally:
            # The index contains the overlay too, so restoring removes test files added since base.
            _git(tree, "restore", f"--source={base}", "--staged", "--worktree", "--", "web/tests")
    finally:
        try:
            if git_worktrees.canonical(tree) in git_worktrees.registered_worktrees(str(root)):
                _checked([*tool, "remove", str(tree)])
        finally:
            manifest["checkout_removed"] = not os.path.lexists(tree)
            (out / "baseline.json").write_text(
                json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
            )
    if not manifest["checkout_removed"]:
        raise BrowserAtError(f"baseline checkout remains at {tree}")
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--specs", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        result = run(ROOT, args.out, args.revision, args.specs)
    except (OSError, BrowserAtError, git_worktrees.PathSafetyError) as error:
        sys.stderr.write(f"browser-at: {error}\n")
        return 2
    sys.stdout.write(f"browser-at: exit {result}; log and revisions in {args.out}\n")
    return result


if __name__ == "__main__":
    sys.exit(main())
