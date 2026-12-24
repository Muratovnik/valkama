"""What Git last said of each commit of the open work: whether the main branch has it.

Asking Git takes seconds, so nothing that answers a person or an agent asks it. The
listener asks in the background (`unlanded.ahead`), and what it heard is kept in the file
beside the store that keeps the other facts read from Git (`landed_known`), where every
process finds it. A commit nobody asked about yet is not here, and a reader says nothing
of it: not known is never "not merged", and never "nothing to merge" either. One that
cannot be compared now, its repository or its main branch gone from this machine, keeps
the answer it had, or none.

`known` gives one of three answers of a commit. `missing`: the main branch lacks it, with
the branches that hold it. `landed`: the main branch has it, with `at`, when it came there,
for one that was missing before, and `seen`, when it was first seen there. `no_change`: it
changes nothing itself, so there is nothing of it to merge.
"""

from __future__ import annotations

import json
import os
import sqlite3
from collections.abc import Iterable, Mapping
from typing import Any

from .. import landed_known
from ..store_identity import metadata

MISSING = "missing"
LANDED = "landed"
NO_CHANGE = "no_change"

#: What the file keeps these answers under in place of a repository's path: they are read
#: together, by the project and the hash a commit is recorded with.
_PLACE = "planning: the commits of open work"
_KIND = "landing"

#: A commit as the store records it: its project, or None, and its hash.
Commit = tuple[str | None, str]
#: One answer: its `state`, and what that state carries.
Landing = dict[str, Any]

#: The last read of each file, with the file's time and size it was read at.
_READ: dict[str, tuple[tuple[int, int], dict[str, Landing]]] = {}


def known(conn: sqlite3.Connection) -> Mapping[str, Landing]:
    """Every answer kept beside this store, by `key`; read again only once the file changed."""

    store = metadata.database_file(conn)
    if not store:
        return {}
    path = landed_known.path_for(store)
    try:
        status = os.stat(path)
    except OSError:
        return {}
    stamp = (status.st_mtime_ns, status.st_size)
    held = _READ.get(path)
    if held is None or held[0] != stamp:
        facts = landed_known.read(path, _PLACE)
        held = (stamp, {name: json.loads(value) for kind, name, value in facts if kind == _KIND})
        _READ[path] = held
    return held[1]


def settled(answer: Landing | None) -> bool:
    """Whether an answer says all a decision needs: what became of the commit and, for one on
    the main branch, since when that is known. An earlier build kept `none` for whatever it
    could not compare, and no `seen`."""

    if answer is None:
        return False
    return answer["state"] in (MISSING, NO_CHANGE) or bool(answer.get("seen"))


def key(commit: Commit) -> str:
    project, recorded = commit
    return f"{project or ''}:{recorded}"


def keep(conn: sqlite3.Connection, answers: Iterable[tuple[Commit, Landing]], at: str) -> None:
    """Keep what Git said now, `at` being when; an answer that says the same is not written."""

    store = metadata.database_file(conn)
    if not store:
        return
    before = known(conn)
    changed = []
    for commit, answer in answers:
        name = key(commit)
        old = before.get(name)
        said = dict(answer)
        if said["state"] == LANDED:
            if old is not None and old["state"] == LANDED:
                # One an earlier build kept says only `at`, or nothing.
                said = {**old, "seen": old.get("seen") or old.get("at") or at}
            else:
                # The first time it is seen there, the merge may be a year old.
                said["at"] = at if old is not None and old["state"] == MISSING else None
                said["seen"] = at
        if said != old:
            changed.append((_KIND, name, json.dumps(said).encode("utf-8")))
    if changed:
        landed_known.keep(landed_known.path_for(store), _PLACE, changed)
