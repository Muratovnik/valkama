"""What a session and an attached commit point at, as the web opens them over a card.

`tests/test_web_contract_fixtures.py` keeps these with its other answers, and asks for them last:
they turn the project's folder into a repository and bind one session to two spaces.
"""

from __future__ import annotations

import os
import subprocess
from collections.abc import Callable
from pathlib import Path
from unittest import mock
from urllib.parse import urlencode

from server import commit_diff, refs, store
from server.planning import service
from server.store_identity.refs import planning_space_entity, planning_space_ref

_NOTE = "docs/note.md"
#: What a Git beside other heavy runs may need, where a reader is given a few seconds.
_GIT_SECONDS = 60
#: One author and one moment, so the commit has the same hash in every run.
_SIGNED = {
    f"GIT_{role}_{field}": value
    for role in ("AUTHOR", "COMMITTER")
    for field, value in (
        ("NAME", "Example"),
        ("EMAIL", "example@example.com"),
        ("DATE", "2026-01-02T03:04:05+0000"),
    )
}


def _committed(root: Path) -> str:
    """The hash of the one commit of a repository made of the project's folder."""

    def git(*arguments: str) -> str:
        done = subprocess.run(
            ["git", "-C", str(root), "-c", "core.autocrlf=false", *arguments],
            env={**os.environ, **_SIGNED},
            capture_output=True,
            text=True,
            check=True,
        )
        return done.stdout.strip()

    (root / _NOTE).parent.mkdir(exist_ok=True)
    (root / _NOTE).write_bytes(b"One line.\n")
    git("init", "--quiet")
    git("add", _NOTE)
    git("commit", "--quiet", "--message", "docs: add a note")
    return git("rev-parse", "HEAD")


def reference_reads(
    http: Callable[..., dict], root: Path, project: str, reference: str, session: str
) -> dict[str, dict]:
    """Each answer by its fixture's name: `reference` is a card of `project`, whose folder is
    `root`, and `session` one the store knows and no card names yet."""

    missing = {"repository": project, "hash": "d" * 40}
    answers = {
        "commit-context-missing": http(f"/api/commit?{urlencode(missing)}"),
        "session-context-missing": http("/api/session?id=absent"),
    }
    commit = {"repository": project, "hash": _committed(root)}
    http("/api/planning/work-item/commit", {"reference": reference, **commit})
    conn = store.connect()
    try:
        item = service.get_work_item(conn, reference)["work_item_id"]
        changes = {**commit, "item": item, "view": "changes"}
        # What the answers hold is kept, not how fast Git is beside other heavy runs.
        with (
            mock.patch.object(commit_diff, "REF_RESOLVE_TIMEOUT", _GIT_SECONDS),
            mock.patch.object(refs, "REF_RESOLVE_TIMEOUT", _GIT_SECONDS),
        ):
            answers |= {
                "commit-context": http(f"/api/commit?{urlencode(commit)}"),
                "commit-files": http(f"/api/commit?{urlencode(changes)}"),
                "commit-patch": http(f"/api/commit?{urlencode({**changes, 'file': _NOTE})}"),
            }
        asked = f"/api/session?{urlencode({'id': session})}"
        named = {"kind": "session", "value": session}
        http("/api/planning/work-item/ref", {"id": reference, **named})
        answers["session-context"] = found = http(asked)
        # The space's id carries the store's own inside its encoding, where the fixtures' rewrite
        # of what changes between runs does not reach.
        space = planning_space_ref(found["space_root"]["resource_ref"])
        found["space_root"]["resource_ref"] = planning_space_entity(
            {**space, "data_scope_id": "00000000-0000-4000-8000-000000000001"}
        )
        service.create_planning_space(conn, name="Second", key="SECOND")
        other = service.create_work_item(conn, space="SECOND", title="Second card")["reference"]
        conn.commit()
    finally:
        conn.close()
    http("/api/planning/work-item/ref", {"id": other, **named})
    return {**answers, "session-context-ambiguous": http(asked)}
