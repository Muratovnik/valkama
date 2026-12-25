"""Read one attached revision, never a range or a path in the working tree."""

from __future__ import annotations

import re
import sqlite3
import subprocess
import threading
from hashlib import sha256

from . import git_worktrees, processes
from .documents import REF_RESOLVE_TIMEOUT
from .planning import commits

#: Stop the child at the byte limit, before decoding or serializing its output.
_MAX_OUTPUT = 192 * 1024
_MAX_FILES = 250


class GitTooSlowError(ValueError):
    """Git did not answer in time: the same read may succeed when asked again."""


# Keep common credential files out of the picker too. This is a guard against
# accidental disclosure, not a detector for every kind of confidential text.
_PRIVATE_FILES = frozenset(
    {
        ".env",
        ".netrc",
        "_netrc",
        ".npmrc",
        ".pypirc",
        "id_rsa",
        "id_ed25519",
        "credentials",
        "credentials.json",
        "auth.json",
        ".git-credentials",
    }
)
_PRIVATE_LINE = re.compile(
    rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----"
    rb"|(?:^|[^a-z0-9])(?:api[_-]?key|access[_-]?token|password|client[_-]?secret)"
    rb"""["']?\s*[:=]\s*["']?[^\s"']{6}"""
    rb"|authorization\s*:\s*(?:basic|bearer)\s+\S+"
    rb"|(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[a-z0-9_-]{20}",
    re.IGNORECASE,
)


def _private_file(name: str) -> bool:
    leaf = name.rsplit("/", 1)[-1].casefold().rstrip(" .")
    return (
        leaf in _PRIVATE_FILES
        or leaf.startswith(".env.")
        or leaf.endswith((".key", ".pem", ".p12", ".pfx"))
    )


def _show(root: str, revision: str, *options: str, path: str | None = None) -> tuple[bytes, bool]:
    args = [
        "git",
        "-C",
        root,
        "--no-replace-objects",
        "--literal-pathspecs",
        "-c",
        "core.quotePath=false",
        "show",
        "--no-color",
        "--root",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--diff-merges=first-parent",
        "--submodule=short",
        "--ignore-submodules=none",
        *options,
        "--end-of-options",
        f"{revision}^{{commit}}",
        "--",
    ]
    if path is not None:
        args.append(path)
    env = git_worktrees.read_environment()
    env["LC_ALL"] = "C"
    # Bound the patch while reading it, before a full capture could fill memory.
    with subprocess.Popen(
        args,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=processes.NO_WINDOW,
    ) as child:
        late = threading.Event()

        def end() -> None:
            late.set()
            child.kill()

        timer = threading.Timer(REF_RESOLVE_TIMEOUT, end)
        try:
            timer.start()
            if child.stdout is None:
                raise ValueError("git output unavailable")
            data = child.stdout.read(_MAX_OUTPUT + 1)
            if len(data) > _MAX_OUTPUT:
                return data[:_MAX_OUTPUT], True
            code = child.wait()
            if late.is_set() and code != 0:
                raise GitTooSlowError(
                    f"git did not answer in {REF_RESOLVE_TIMEOUT} seconds; ask again"
                )
            if code != 0:
                raise ValueError("git could not read the attached commit")
            return data, False
        finally:
            timer.cancel()
            if child.poll() is None:
                child.kill()
            child.wait()


def read_changes(
    conn: sqlite3.Connection, repository: str, hash_text: str, path: str | None, item_id: str
) -> dict:
    """A file name is eligible only when Git listed it for this exact attachment."""

    project = commits.registered(repository)
    revision = commits.stored_hash(hash_text, repository)
    linked = conn.execute(
        "SELECT 1 FROM commits c JOIN work_item_commits a ON c.commit_id = a.commit_id"
        " WHERE c.project_id = ? AND c.hash = ? AND a.work_item_id = ? LIMIT 1",
        (repository, revision, item_id),
    ).fetchone()
    if not linked or not commits.rooted(project):
        raise ValueError("no local attachment for that project and commit")
    root = project["root"]
    try:
        raw, clipped = _show(root, revision, "--format=%H%x00%P%x00", "--name-only", "-z")
        actual, parents, names = raw.split(b"\0", 2)
        if actual.decode("ascii") != revision:
            raise ValueError("the exact attached commit is required")
        # The format terminator and newline precede the first file. A newline in
        # the filename itself must survive. Only complete NUL records are paths.
        entries = names.removeprefix(b"\0").removeprefix(b"\n").split(b"\0")[:-1]
        files = []
        for entry in entries[:_MAX_FILES]:
            try:
                name = entry.decode("utf-8")
                if _private_file(name):
                    clipped = True
                    continue
                files.append(name)
            except UnicodeDecodeError:
                # A replacement character could select a different, valid name.
                # Keep the other paths available and mark the list as partial.
                clipped = True
        if path is None:
            return {
                "files": files,
                # A commit fixes both blobs and their modes. Rewriting its
                # history changes this identity even if the path is reused.
                "file_ids": [
                    sha256(f"{repository}\0{revision}\0{name}".encode()).hexdigest()
                    for name in files
                ],
                "base": parents.decode("ascii").partition(" ")[0],
                "truncated": clipped or len(entries) > _MAX_FILES,
            }
        if path not in files:
            raise ValueError("file not in this commit")
        # A literal path can select a file in one tree and all descendants
        # of the same directory in the other. Verify the raw path records of
        # this very patch, even if the listing above was clipped or filtered.
        raw, clipped = _show(root, revision, "--format=", "--raw", "-z", "--patch", path=path)
        records, separator, data = raw.partition(b"\0\0")
        if not separator or records.split(b"\0")[1:] != [path.encode("utf-8")]:
            raise ValueError("file selection is ambiguous")
    except (OSError, subprocess.SubprocessError, UnicodeError) as error:
        raise ValueError("commit changes unavailable") from error
    if clipped:
        # An incomplete final line could cut through a credential.
        data = data.rpartition(b"\n")[0]
    binary = b"\nBinary files " in data or b"\0" in data
    if binary:
        return {"patch": "", "binary": True, "truncated": clipped}
    if _PRIVATE_LINE.search(data):
        raise ValueError("commit changes unavailable")
    # The patch is only displayed. Never use replacement characters to select a file.
    return {
        "patch": data.decode("utf-8", errors="replace"),
        "binary": False,
        "truncated": clipped,
    }
