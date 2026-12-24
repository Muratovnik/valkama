"""Suggest browser specs for a change, and split a long list so the likeliest to fail run first.

    python -m tests.browser_handoff [RANGE | --staged]
    python -m tests.browser_handoff RANGE --split LIST --out DIR

The output is a list the browser runner accepts with --specs. Review its comments
about changes outside the pilot before using it. Integration still takes its
browser selection from the record chain.

`--split` takes that selection, the LIST `tests/run_record.py check --specs-out` wrote, and
writes it as two: `DIR/first.txt`, the specs nearest the change, and `DIR/rest.txt`, every other
one. Run the first list, and the rest once it passed: a defect then stops a run of minutes, not
one of an hour, and the two together run each spec of LIST once. Playwright runs files in the
order of their names whatever list it is given, so an order takes two runs.

A spec is near when the change edits it, or when it names what a changed file of `web/src`
draws: the file's own name, a class or a `data-` attribute in it, the more the fewer specs name
it. A spec that gives a test five minutes or more stays in the rest unless the change edits it. Over 100 commits
of December 2026 that changed both a source and a spec, the nearest 40 of 545 held 58% of the
specs those commits edited, in a median of 6% of the suite's test time. It is an order, never a
selection: a change of words or of a shared module may leave its specs in the rest.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from server import processes
from tests import affected, record_chain, run_record

DOMAINS = {
    "web/src/pages/analytics/": "production-analytics",
    "web/src/widgets/work-item-graph/": "production-graph",
}
SOURCES = "web/src/"
#: The most specs the first list holds beside those the change edits: a run of some minutes.
FIRST = 40
_WORD = re.compile(r"[A-Za-z][\w-]{3,}")
_CLASSES = re.compile(r'\bclass="([^"]*)"')
_STYLED = re.compile(r"\.([a-z][\w-]{3,})")
_HOOK = re.compile(r"\bdata-[a-z-]+")
_LIMIT = re.compile(r"\bsetTimeout\((\d[\d_]*)\)")
#: A test's own limit, in milliseconds, from which its spec is too long for the first list.
LONG = 300_000


@dataclass(frozen=True)
class Suggestion:
    specs: tuple[str, ...]
    domains: tuple[str, ...]
    unresolved: tuple[str, ...]
    clipboard: tuple[str, ...]
    server: tuple[str, ...]


def suggest(
    changed: Iterable[str],
    available: set[str],
    clipboard: set[str],
    reach: Callable[[str], str | dict[str, str]],
) -> Suggestion:
    """Map pilot areas and surviving test paths to the current suite."""
    domains: set[str] = set()
    unresolved: set[str] = set()
    named: set[str] = set()
    for path in changed:
        if path.startswith(affected.WEB_BUILD):
            continue
        domain = next((name for prefix, name in DOMAINS.items() if path.startswith(prefix)), None)
        if domain:
            domains.add(domain)
            continue
        if path.startswith(record_chain.WEB_TESTS):
            reached = reach(path)
            if isinstance(reached, dict) and (remaining := available.intersection(reached)):
                named.update(remaining)
                continue
        unresolved.add(path)

    for domain in domains:
        named.update(
            name
            for name in available
            if name == f"{domain}{record_chain.SPEC}" or name.startswith(f"{domain}-")
        )
    server = {name for name in named if record_chain.is_server_spec(name)}
    held = named & clipboard
    return Suggestion(
        tuple(sorted(named - server - held)),
        tuple(sorted(domains)),
        tuple(sorted(unresolved)),
        tuple(sorted(held)),
        tuple(sorted(server)),
    )


def hooks(path: str, text: str) -> set[str]:
    """The words a spec finds a source by: its name, its classes and its `data-` attributes."""

    found = {PurePosixPath(path).stem, *_HOOK.findall(text)}
    for classes in _CLASSES.findall(text):
        found.update(_WORD.findall(classes))
    _, style, rules = text.partition("<style")
    if style or path.endswith(".css"):
        found.update(_STYLED.findall(rules or text))
    return found


def nearest(sources: Mapping[str, str], specs: Mapping[str, str]) -> list[str]:
    """The specs, a text by its name each, that name what `sources` draw, the nearest first."""

    words = {
        name: set(_WORD.findall(text))
        for name, text in specs.items()
        if all(int(limit) < LONG for limit in _LIMIT.findall(text))
    }
    score: dict[str, float] = defaultdict(float)
    for path, text in sources.items():
        for hook in hooks(path, text):
            naming = [name for name, said in words.items() if hook in said]
            for name in naming:
                score[name] += math.log(len(specs) / len(naming)) / math.sqrt(len(naming))
    return sorted(
        (name for name in score if score[name] > 0), key=lambda name: (-score[name], name)
    )


def split(
    listed: Iterable[str], edited: Iterable[str], near: Iterable[str]
) -> tuple[list[str], list[str]]:
    """`listed` as the specs to run first, the edited and then the nearest, and all the others."""

    names = set(listed)
    changed = sorted(names.intersection(edited))
    first = [*changed, *[name for name in near if name in names and name not in changed][:FIRST]]
    return first, sorted(names.difference(first))


def listed_specs(text: str, available: set[str], apart: set[str]) -> set[str]:
    """The specs `check --specs-out` asks for: those named, or all but the ones that run apart."""

    if text.startswith(run_record.SPECS_ALL):
        return available - apart
    names = {line.strip() for line in text.splitlines()}
    found = {name for name in names if name and not name.startswith("#")}
    if unknown := found - available:
        raise ValueError(f"no such spec: {', '.join(sorted(unknown))}")
    if not found:
        raise ValueError("the list names no spec, so there is nothing to split")
    return found


def write_split(root: Path, changed: Sequence[str], source: Path, out: Path) -> Iterable[str]:
    suite = root / record_chain.SUITE
    specs = {
        path.name: path.read_text(encoding="utf-8") for path in suite.glob(f"*{record_chain.SPEC}")
    }
    clipboard = clipboard_policy(root)
    apart = {name for name in specs if name in clipboard or record_chain.is_server_spec(name)}
    listed = listed_specs(source.read_text(encoding="utf-8"), set(specs), apart)
    sources = {
        path: (root / path).read_text(encoding="utf-8")
        for path in changed
        if path.startswith(SOURCES)
        and path.endswith((".vue", ".ts", ".css"))
        # A file the change removed has no words left to find its specs by.
        and (root / path).is_file()
    }
    edited = [
        PurePosixPath(path).name for path in changed if path.startswith(record_chain.WEB_TESTS)
    ]
    out.mkdir(parents=True, exist_ok=True)
    for name, part in zip(
        ("first", "rest"), split(listed - apart, edited, nearest(sources, specs)), strict=True
    ):
        target = out / f"{name}.txt"
        target.unlink(missing_ok=True)
        if part:
            target.write_text("".join(f"{spec}\n" for spec in part), "utf-8", newline="\n")
        yield f"{name}: {len(part)} specs" + (f" in {target}" if part else ", no list written")
    if held := sorted(listed & apart):
        yield f"clipboard and server specs, each in a run of its own: {', '.join(held)}"


def clipboard_policy(root: Path) -> set[str]:
    result = processes.run_text(
        [
            "node",
            "--input-type=module",
            "--eval",
            "const { clipboardSpecs } = await import(process.argv[1]); "
            "console.log(JSON.stringify(clipboardSpecs));",
            (root / record_chain.SUITE / "clipboardSpecs.ts").as_uri(),
        ],
        timeout=20,
    )
    if result.returncode:
        raise ValueError(
            f"could not read the browser runner's clipboard policy: {result.stderr.strip()}"
        )
    return set(json.loads(result.stdout))


def lines(suggestion: Suggestion) -> Iterable[str]:
    yield f"# Handoff suggestion: {len(suggestion.specs)} browser specs"
    if suggestion.domains:
        yield f"# Areas: {', '.join(suggestion.domains)}"
    if suggestion.unresolved:
        yield "# Review these changed paths for additional browser coverage:"
        yield from (f"#   {path!r}" for path in suggestion.unresolved)
    if suggestion.clipboard:
        yield f"# Clipboard opt-in: {', '.join(suggestion.clipboard)}"
    if suggestion.server:
        yield f"# Separate server project: {', '.join(suggestion.server)}"
    if not suggestion.specs:
        yield "# Choose browser specs manually for this change."
    yield from suggestion.specs


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("range", nargs="?", help="a range git diff takes, such as HEAD~1..HEAD")
    source.add_argument("--staged", action="store_true", help="the index against HEAD")
    parser.add_argument("--split", type=Path, metavar="LIST", help="a list of specs to split")
    parser.add_argument("--out", type=Path, metavar="DIR", help="where --split writes its two")
    options = parser.parse_args(argv)
    if (options.split is None) != (options.out is None):
        parser.error("--split LIST and --out DIR go together")
    root = affected.ROOT
    try:
        if options.split is not None:
            changed = affected.changed_files(options.range, staged=options.staged)
            for line in write_split(root, sorted(changed), options.split, options.out):
                sys.stdout.write(f"{line}\n")
            return 0
        available = {
            path.name for path in (root / record_chain.SUITE).glob(f"*{record_chain.SPEC}")
        }
        suggestion = suggest(
            affected.changed_files(options.range, staged=options.staged),
            available,
            clipboard_policy(root),
            record_chain.SpecReach(str(root)).reach,
        )
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        parser.exit(2, f"{parser.prog}: {error}\n")
    sys.stdout.writelines(f"{line}\n" for line in lines(suggestion))
    return 0


if __name__ == "__main__":
    sys.exit(main())
