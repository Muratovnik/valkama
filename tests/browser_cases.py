"""Compare the tests two recorded browser runs selected, how each ended, and their bundles.

`web/tests/browser/caseRecord.ts` writes `logs/browser-cases-<run>.json` for each browser run
under a record. `python tests/run_record.py cases OLD NEW` says what differs between two of
them before a result is carried from one to the other: a spec file that passes both times can
have lost a test, gained another or had one marked to fail. A renamed test is one gone and one
new, since nothing in the two runs says they are the same.
"""

from __future__ import annotations

import json
import sys
from collections.abc import Callable, Mapping
from pathlib import Path

PATTERN = "browser-cases-*.json"
SAME, DIFFERENT, UNREADABLE = 0, 1, 3

Case = tuple[str, str, str, int]


class CasesError(ValueError):
    """The argument names no one browser run's cases."""


def _load(source: Path) -> Mapping:
    """The cases in `source`: such a file, or the result directory of a record holding one."""

    if source.is_dir():
        found = sorted((source / "logs").glob(PATTERN))
        if not found:
            raise CasesError(
                f"{source} holds no {PATTERN}: no browser run in it reached its end,"
                " or it was made before runs kept their cases"
            )
        if len(found) > 1:
            names = ", ".join(str(path) for path in found)
            raise CasesError(f"{source} holds {len(found)} browser runs, name one: {names}")
        source = found[0]
    try:
        run = json.loads(source.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise CasesError(f"{source} cannot be read: {error}") from error
    if not isinstance(run, dict) or run.get("format") != 1:
        raise CasesError(f"{source} is not a record of a browser run's cases this reads")
    return run


def _ending(case: Mapping) -> str:
    """How a case ended, telling a test never run and one that failed as asked from the rest."""

    statuses = case["statuses"]
    if not statuses:
        return "not run"
    if case["outcome"] == "expected":
        return "passed" if case["expected"] == "passed" else f"{case['expected']} as expected"
    if case["outcome"] == "unexpected":
        return f"{statuses[-1]}, expected {case['expected']}"
    return str(case["outcome"] if case["outcome"] == "flaky" else statuses[-1])


def _endings(run: Mapping) -> dict[Case, str]:
    return {
        (case["project"], case["file"], case["title"], case["repeat"]): _ending(case)
        for case in run["cases"]
    }


def _named(case: Case) -> str:
    project, file, title, repeat = case
    return f"[{project}] {file}: {title}" + (f" (repeat {repeat})" if repeat else "")


def _incomplete(which: str, run: Mapping, endings: Mapping[Case, str]) -> list[str]:
    """Why the run is no whole evidence, when it is not."""

    reasons = []
    if run["status"] not in ("passed", "failed"):
        reasons.append(f"it ended as {run['status']}")
    if run["errors"]:
        reasons.append(f"{run['errors']} errors outside any test")
    if unrun := sum(ending == "not run" for ending in endings.values()):
        reasons.append(f"{unrun} cases did not run")
    return [f"incomplete {which}: {'; '.join(reasons)}"] if reasons else []


def _bundles(old: Mapping | None, new: Mapping | None) -> list[str]:
    if old is None or new is None:
        return [
            "bundle: not known for " + ("both" if old is new else "old" if old is None else "new")
        ]
    if old["digest"] == new["digest"]:
        return []
    before, after = old["files"], new["files"]
    changed = sum(before.get(name) != after.get(name) for name in before.keys() | after.keys())
    return [f"bundle: {changed} files differ, {old['digest'][:12]} -> {new['digest'][:12]}"]


def compare(old: Path, new: Path, say: Callable[[str], None], *, whole_files: bool = True) -> int:
    """Say each difference on a line of its own and return SAME, DIFFERENT or UNREADABLE.

    A file only one run selected is named once, not case by case: a list run selects a part.
    Without `whole_files` it is not named at all, for a run of a list known to be a part.
    """

    try:
        runs = _load(old), _load(new)
    except CasesError as error:
        say(f"not compared: {error}")
        return UNREADABLE
    before, after = (_endings(run) for run in runs)
    lines = [*_incomplete("old", runs[0], before), *_incomplete("new", runs[1], after)]
    lines += _bundles(runs[0]["bundle"], runs[1]["bundle"])
    kept = {file for _, file, _, _ in before} & {file for _, file, _, _ in after}
    for word, here, there in (("gone", before, after), ("new", after, before)):
        only = [case for case in here if case not in there]
        files = sorted({file for _, file, _, _ in only} - kept)
        lines += [f"{word} file: {file}" for file in files if whole_files]
        lines += [
            f"{word}: {_named(case)} — {here[case]}" for case in sorted(only) if case[1] in kept
        ]
    lines += [
        f"changed: {_named(case)} — {before[case]} -> {after[case]}"
        for case in sorted(before)
        if case in after and before[case] != after[case]
    ]
    # A title may hold a character the console's code page has not.
    encoding = sys.stdout.encoding or "utf-8"
    for line in lines:
        say(line.encode(encoding, "backslashreplace").decode(encoding))
    say(
        f"cases: old {len(before)}, new {len(after)}, "
        + (f"{len(lines)} lines above" if lines else "no difference")
    )
    return DIFFERENT if lines else SAME
