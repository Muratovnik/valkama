"""Observed checks, their working trees, and the conditions they support."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import stat
import subprocess
import time
from pathlib import Path

from .. import processes
from ..git_worktrees import canonical, read_environment
from . import model

TABLE = "work_item_check_receipts"
SCHEMA = """
CREATE TABLE IF NOT EXISTS work_item_check_receipts(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    client TEXT NOT NULL,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    tool_use_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    worktree TEXT NOT NULL,
    command TEXT NOT NULL,
    exit_code INTEGER,
    failed INTEGER NOT NULL CHECK(failed IN (0,1)),
    revision INTEGER NOT NULL,
    head TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    dirty_paths TEXT NOT NULL,
    conditions TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(client,session_id,agent_id,tool_use_id)
);
CREATE INDEX IF NOT EXISTS work_item_check_receipts_item ON work_item_check_receipts(work_item_id,id);
"""
MAX_FILES = 128
MAX_BYTES = 8 * 1024 * 1024


def git(root: str, *args: str) -> bytes:
    """Read Git without refreshing the index or consulting external diff drivers."""
    # Receipts inspect raw bytes without ambient Git overrides. Commits and hooks
    # must keep the caller's Git environment, including its selected index.
    return subprocess.run(
        ["git", "--no-replace-objects", "-c", "core.fsmonitor=false", "-C", root, *args],
        env=read_environment(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=2,
        creationflags=processes.NO_WINDOW,
    ).stdout


def repository(cwd: str) -> str:
    return os.path.realpath(os.fsdecode(git(cwd, "rev-parse", "--show-toplevel")).rstrip("\n"))


def registered_tree(repo: str, root: str) -> bool:
    """Only inspect a checkout still registered to this item's current project."""
    try:
        target = canonical(root)
        if canonical(repo) == target:
            return True
        listed = git(repo, "worktree", "list", "--porcelain", "-z")
        if not any(
            field.startswith(b"worktree ") and canonical(os.fsdecode(field[9:])) == target
            for field in listed.split(b"\0")
        ):
            return False

        # A stale registration can outlive the checkout at that path.
        def common(tree: str) -> str:
            path = git(tree, "rev-parse", "--path-format=absolute", "--git-common-dir")
            return canonical(os.fsdecode(path).removesuffix("\n"))

        return common(repo) == common(root)
    except OSError, ValueError, subprocess.SubprocessError:
        return False


def snapshot(root: str) -> tuple[str, str, list[str]]:
    """Identify HEAD, index and dirty file contents; unknown is never a matching tree."""
    head = ""
    paths: list[str] = []
    digest = hashlib.sha256()
    size = 0
    try:
        if repository(root) != root:
            return head, "", paths
        head = git(root, "rev-parse", "--verify", "HEAD").decode("ascii").strip()
        status = git(
            root,
            "status",
            "--porcelain=v1",
            "--no-renames",
            "-z",
            "-uall",
            "--ignore-submodules=none",
        )
        records = status.rstrip(b"\0").split(b"\0") if status else []
        if len(records) > MAX_FILES:
            return head, "", paths
        digest.update(status)
        digest.update(git(root, "diff", "--cached", "--raw", "--no-abbrev", "--no-renames", "-z"))
        for raw in records:
            name = raw[3:].decode("utf-8")
            paths.append(name)
            file = Path(root, name)
            if raw[1:2] == b"D" or not os.path.lexists(file):
                continue
            info = file.lstat()
            if stat.S_ISLNK(info.st_mode):
                content = os.fsencode(os.readlink(file))
            elif stat.S_ISREG(info.st_mode) and size + info.st_size <= MAX_BYTES:
                with file.open("rb") as stream:
                    content = stream.read(MAX_BYTES - size + 1)
            else:
                return head, "", paths
            size += len(content)
            if size > MAX_BYTES:
                return head, "", paths
            digest.update(str(info.st_mode).encode() + b":" + hashlib.sha256(content).digest())
        return head, digest.hexdigest(), paths
    except OSError, ValueError, subprocess.SubprocessError:
        return head, "", paths


def binding(conn: sqlite3.Connection, item: str, step: dict, evidence: object) -> dict:
    if isinstance(evidence, dict) and set(evidence) == {"skip"}:
        reason = model.text_field(evidence["skip"], "evidence.skip", limit=400)
        return {"skip": reason, "condition": step["text"]}
    if isinstance(evidence, dict) and set(evidence) == {"receipt"}:
        receipt = evidence["receipt"]
        if type(receipt) is int and 0 < receipt < 2**63:
            row = conn.execute(
                "SELECT conditions FROM work_item_check_receipts WHERE work_item_id=? AND id=?",
                (item, receipt),
            ).fetchone()
            if row and json.loads(row[0]).get(step["id"]) == step["text"]:
                return {"receipt": receipt, "condition": step["text"]}
    raise model.PlanningError("evidence needs this item's receipt ID or a reason to skip")


def review(conn: sqlite3.Connection, row: sqlite3.Row, steps: list[dict]) -> dict | None:
    item = row["work_item_id"]
    readable = True
    try:
        latest = conn.execute(
            "SELECT * FROM work_item_check_receipts WHERE work_item_id=? ORDER BY id DESC LIMIT 12",
            (item,),
        ).fetchall()
    except sqlite3.OperationalError as error:
        if str(error) != f"no such table: {TABLE}":
            raise
        # Older attached stores can lack the table. An existing proof still
        # needs a verdict or it would silently pass the transition guard.
        if not any("proof" in step for step in steps):
            return None
        readable = False
        latest = []
    attached = conn.execute(
        "SELECT c.project_id, c.hash FROM work_item_commits a JOIN commits c USING(commit_id)"
        " WHERE a.work_item_id=? AND c.rewritten_to IS NULL ORDER BY a.created_at DESC LIMIT 17",
        (item,),
    ).fetchall()
    if not latest and not attached and not any("proof" in step for step in steps):
        return None
    known = {run["id"]: run for run in latest}
    from . import item_projects

    roots = {
        p["project_id"]: p["root"]
        for p in item_projects.project_roots(conn, item)
        if p["status"] == "mapped"
    }
    trees: dict[tuple[str, str], tuple[str, str, list[str]]] = {}
    conditions = {}
    paths = set()
    incomplete = False
    deadline = time.monotonic() + 3

    def describe(run: sqlite3.Row) -> dict:
        nonlocal incomplete
        root = str(run["worktree"])
        tree = (run["project_id"], root)
        if tree not in trees:
            repo = roots.get(run["project_id"])
            valid = repo and time.monotonic() < deadline and registered_tree(repo, root)
            trees[tree] = snapshot(root) if valid else ("", "", [])
        head, digest, dirty = trees[tree]
        paths.update(dirty)
        if head:
            paths.update(json.loads(run["dirty_paths"]))
        incomplete |= not bool(digest)
        if run["failed"] or run["exit_code"] not in (0, None):
            state = "failed"
        elif run["exit_code"] is None or not digest or not run["fingerprint"]:
            state = "unknown"
        elif (head, digest) != (run["head"], run["fingerprint"]) or conn.execute(
            "SELECT 1 FROM work_item_check_receipts WHERE work_item_id=? AND worktree=? AND command=? AND id>?"
            " AND (failed OR exit_code IS NULL OR exit_code<>0) LIMIT 1",
            (item, root, run["command"], run["id"]),
        ).fetchone():
            state = "stale"
        else:
            state = "current"
        return {
            key: run[key]
            for key in (
                "id",
                "command",
                "exit_code",
                "recorded_at",
                "revision",
                "head",
                "project_id",
            )
        } | {"state": state}

    runs = [describe(run) for run in latest]
    for step in steps:
        proof = step.get("proof")
        if not proof:
            continue
        if proof.get("skip"):
            result = {"state": "skipped", "reason": proof["skip"]}
        else:
            key = proof["receipt"]
            run = known.get(key)
            if run is None and readable:
                run = conn.execute(
                    "SELECT * FROM work_item_check_receipts WHERE id=? AND work_item_id=?",
                    (key, item),
                ).fetchone()
            result = describe(run) if run is not None else {"state": "unknown"}
        if proof["condition"] != step["text"]:
            result["state"] = "stale"
        conditions[step["id"]] = result
    if attached:
        incomplete |= len(attached) > 16
        for project, commit in attached[:16]:
            if (
                project not in roots
                or time.monotonic() >= deadline
                or not re.fullmatch(r"[a-fA-F0-9]{7,64}", commit)
            ):
                incomplete = True
                continue
            try:
                raw = git(
                    roots[project],
                    "diff-tree",
                    "-m",
                    "--root",
                    "-r",
                    "--no-commit-id",
                    "--name-only",
                    "--no-renames",
                    "-z",
                    commit,
                    "--",
                )
                names = raw.decode("utf-8").removesuffix("\0").split("\0") if raw else []
                paths.update(names[:MAX_FILES])
                incomplete |= len(names) > MAX_FILES
            except OSError, ValueError, subprocess.SubprocessError:
                incomplete = True
    summary = model.summary(row["summary"], required=False) or {}
    text = summary.get("done", "")
    return {
        "runs": runs,
        "conditions": conditions,
        "unmentioned_paths": sorted(
            p for p in paths if not re.search(r"(?<![\w./-])" + re.escape(p) + r"(?![\w./-])", text)
        ),
        "incomplete": incomplete,
    }
