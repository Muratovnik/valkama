"""Suggest browser specs for changes to Analytics, the task graph or their tests.

    python -m tests.browser_handoff [RANGE | --staged]

The output is a list the browser runner accepts with --specs. Review its comments
about changes outside the pilot before using it. Integration still takes its
browser selection from the record chain.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

from server import processes
from tests import affected, record_chain

DOMAINS = {
    "web/src/pages/analytics/": "production-analytics",
    "web/src/widgets/work-item-graph/": "production-graph",
}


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
    options = parser.parse_args(argv)
    root = affected.ROOT
    try:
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
