"""Install and verify the stable command agent clients use to start Valkama.

The launcher is service-owned user state. Client configuration names the stable
launcher path; only its managed shim records what that command runs.

What it runs is a pinned release: a copy of one commit of the checkout, written
once under the releases directory and never edited. Every client session spawns
its own server, and each new one opens the live store, so a shim that ran the
working tree directly made every unfinished edit -- an import error, a raised
schema ratchet -- the next session's problem and, for a ratchet, a migration of
the live store nobody chose. Pinning moves that moment to one explicit
`launcher install`, which is also how the checkout's newer commits reach clients
and how a relocated checkout is picked up.
"""

from __future__ import annotations

import contextlib
import hashlib
import importlib
import io
import itertools
import json
import ntpath
import os
import shlex
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import NamedTuple, Protocol

from . import atomic_files, git_worktrees, listener_owners, processes, source_archive, store_lock
from .ops import configuration, desktop_app

SCHEMA_VERSION = 1
MANIFEST_NAME = "valkama-launcher.json"
SHIM_NAME = "valkama-launcher.py"
RELEASE_RECORD = "valkama-release.json"
RELEASE_SCHEMA_VERSION = 1
#: Set by the shim for the process it starts, so that process can tell when the
#: launcher has since been pinned to another release.
LAUNCHER_ENV = "VALKAMA_LAUNCHER_DIR"
#: The command-line word that makes a `serve` an on-demand listener (`on_demand.py`).
ON_DEMAND_FLAG = "--on-demand"
#: The word beside it that loads the server at once, so usage and quota are collected all day.
COLLECT_FLAG = "--collect"
#: The interpreter beside `python.exe` that opens no console window.
WINDOWED_PYTHON = "pythonw.exe"
#: The name autostart keeps its command under, in the current user's Run key.
AUTOSTART_VALUE = "Valkama"
#: The same for the process that runs the scripts of watches.
WATCH_RUNNER_VALUE = "ValkamaWatchRunner"
#: The command that is that process, and the word that says login started it: such a runner
#: ends once its value is gone.
WATCH_RUNNER_COMMAND = "watch-runner"
AT_LOGIN_FLAG = "--at-login"
_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"

_PROCESS_TERMINATE = 0x0001
_SYNCHRONIZE = 0x00100000
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


class LauncherError(RuntimeError):
    """The launcher cannot be changed without risking an unmanaged file."""


def source_script() -> Path:
    return (Path(__file__).resolve().parents[1] / "valkama.py").resolve()


def default_checkout() -> Path:
    """The checkout an install pins from when none is named.

    A pinned release has no `.git`, so a release that runs `launcher install`
    -- which is what the stable command does -- pins from the checkout it was
    itself copied from. Moving a checkout and repinning the same commit
    reuses its immutable release. Only this release's verified launcher knows
    the new location in that case.
    """

    script = source_script()
    root = script.parent
    record = _read_release_record(root)
    if record is not None and isinstance(record.get("checkout"), str):
        directory = os.environ.get(LAUNCHER_ENV)
        if directory:
            current = status(directory)
            checkout = current.get("checkout")
            if (
                current["state"] == "installed"
                and current["source_script"] == str(script)
                and current["revision"] == record.get("revision") == root.name
                and isinstance(checkout, str)
                and Path(checkout).is_absolute()
            ):
                return Path(checkout)
        return Path(record["checkout"])
    return root


def default_releases(platform_name: str | None = None) -> Path:
    platform = platform_name or os.name
    if platform == "nt":
        local = os.environ.get("LOCALAPPDATA")
        if not local:
            raise LauncherError("LOCALAPPDATA is required to install the Windows launcher")
        return (Path(local) / "Valkama" / "releases").resolve()
    configured = os.environ.get("XDG_DATA_HOME")
    base = Path(configured).expanduser() if configured else Path.home() / ".local" / "share"
    return (base / "valkama" / "releases").resolve()


def default_directory(platform_name: str | None = None) -> Path:
    platform = platform_name or os.name
    if platform == "nt":
        local = os.environ.get("LOCALAPPDATA")
        if not local:
            raise LauncherError("LOCALAPPDATA is required to install the Windows launcher")
        return (Path(local) / "Valkama" / "bin").resolve()
    configured = os.environ.get("XDG_BIN_HOME")
    target = Path(configured).expanduser() if configured else Path.home() / ".local" / "bin"
    return target.resolve()


def command_name(platform_name: str | None = None) -> str:
    return "valkama.cmd" if (platform_name or os.name) == "nt" else "valkama"


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _paths(directory: Path, platform_name: str) -> dict[str, Path]:
    return {
        "command": directory / command_name(platform_name),
        "shim": directory / SHIM_NAME,
        "manifest": directory / MANIFEST_NAME,
    }


#: The module a release answers each early command with: `valkama hook`,
#: `valkama statusline`, which Claude Code runs on every refresh of its status line,
#: and `valkama git-hook`, which Git runs after every commit of an agent's shell.
#: A release pinned from a commit before one of them existed lacks its module.
EARLY_ENTRIES = {
    "hook": ("server", "hooks", "entry.py"),
    "statusline": ("server", "hooks", "statusline.py"),
    "git-hook": ("server", "hooks", "git_hook.py"),
}


def _shim_bytes(script: Path) -> bytes:
    """The shim both commands run: it starts the pinned release with the caller's arguments.

    One exception is written into it, because it is the only code that runs
    no matter which release is pinned. A client hook calls `valkama hook` on
    every prompt and tool call, and a release from before hooks hands `hook`
    to its argument parser, which exits 2 -- which Claude Code reads from a
    prompt or tool hook as "block". So rolling the pin back while the hooks
    are still registered would block every prompt. For such a release the shim
    answers a hook itself: nothing on stdout, exit status 0, the release not
    started. A release that has the hook entry receives the call unchanged.
    `valkama statusline` is answered the same way, with a blank status line,
    by a release from before it.

    A hook is also started without `runpy` and `pathlib`. A client runs
    `PostToolUse` on every tool call, and those two imports alone cost about
    as much as the rest of the hook, so the hook path runs the release's entry
    point the way `runpy.run_path` would, with `os` alone. The status line
    command takes that path too, and so does `git-hook`, which Git runs after
    an agent's commit: a release from before it answers with nothing and exit 0,
    as Git's `post-*` hooks need.
    """

    encoded = json.dumps(str(script), ensure_ascii=False)
    entries = json.dumps({command: list(parts) for command, parts in EARLY_ENTRIES.items()})
    text = (
        '"""Generated by `valkama.py launcher install`; do not edit."""\n\n'
        "from __future__ import annotations\n\n"
        "import os\n"
        "import sys\n\n"
        f"SOURCE_TEXT = {encoded}\n"
        f"EARLY_ENTRIES = {entries}\n"
        "if len(sys.argv) > 1 and sys.argv[1] in EARLY_ENTRIES:\n"
        "    # A release from before `valkama hook` would refuse it with exit 2, which\n"
        "    # a client reads as blocking the prompt or the tool call; one from before\n"
        "    # `valkama statusline` would exit 2 and print its usage on every refresh.\n"
        "    root = os.path.dirname(SOURCE_TEXT)\n"
        "    if not os.path.isfile(os.path.join(root, *EARLY_ENTRIES[sys.argv[1]])):\n"
        "        raise SystemExit(0)\n"
        "    sys.path.insert(0, root)\n"
        "    sys.argv[0] = SOURCE_TEXT\n"
        '    with open(SOURCE_TEXT, "rb") as handle:\n'
        '        code = compile(handle.read(), SOURCE_TEXT, "exec")\n'
        '    exec(code, {"__name__": "__main__", "__file__": SOURCE_TEXT})\n'
        "    raise SystemExit(0)\n\n"
        "import runpy\n"
        "from pathlib import Path\n\n"
        "SOURCE = Path(SOURCE_TEXT)\n"
        "if not SOURCE.is_file():\n"
        '    raise SystemExit(f"Valkama source entry point is missing: {SOURCE}")\n'
        f'os.environ["{LAUNCHER_ENV}"] = str(Path(__file__).resolve().parent)\n'
        "sys.path.insert(0, str(SOURCE.parent))\n"
        'runpy.run_path(str(SOURCE), run_name="__main__")\n'
    )
    return text.encode("utf-8")


def _git(checkout: Path, *arguments: str) -> str:
    try:
        result = git_worktrees.git_text(str(checkout), *arguments, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise LauncherError(f"git could not read {checkout}: {error}") from error
    if result.returncode != 0:
        detail = result.stderr.strip() or f"git exited {result.returncode}"
        raise LauncherError(f"git could not read {checkout}: {detail}")
    return result.stdout.strip()


def checkout_revision(checkout: str | os.PathLike[str], revision: str = "HEAD") -> str:
    """The full commit a revision names in a checkout, refusing anything else."""

    root = Path(checkout).expanduser().resolve()
    if not (root / "valkama.py").is_file():
        raise LauncherError(f"not a Valkama checkout: {root}")
    top = Path(_git(root, "rev-parse", "--show-toplevel")).resolve()
    if top != root:
        raise LauncherError(f"{root} is inside the Git work tree {top}, not its root")
    return _git(root, "rev-parse", "--verify", "--end-of-options", f"{revision}^{{commit}}")


def _pinned_source(
    origin: Path, revision: str = "HEAD"
) -> tuple[str, source_archive.SourceArchive | None]:
    """The commit an install pins from `origin`, and the archive to copy it from.

    A Git clone answers through Git, as it always has. A directory with no `.git`
    that holds the record a release build writes is an unpacked source archive:
    it holds one commit, the recorded one, and every file it lists is checked
    before anything is pinned.
    """

    if not (origin / ".git").exists() and (origin / source_archive.RECORD).is_file():
        try:
            archive = source_archive.verify(origin)
        except source_archive.SourceArchiveError as error:
            raise LauncherError(str(error)) from error
        if revision not in {"HEAD", archive.commit}:
            raise LauncherError(
                f"{origin} is the source archive of commit {archive.commit} and holds no"
                f" other: install it without --revision, or pin {revision} from a Git clone"
            )
        return archive.commit, archive
    try:
        return checkout_revision(origin, revision), None
    except LauncherError as error:
        if (origin / ".git").exists():
            raise
        raise LauncherError(
            f"{error}. launcher install pins from the root of a Git clone of Valkama, or from"
            " a directory a release's valkama-<version>-source.zip was unpacked into whole,"
            f" which holds {source_archive.RECORD}; {origin} is neither"
        ) from error


def _read_release_record(root: Path) -> dict | None:
    try:
        document = json.loads((root / RELEASE_RECORD).read_text(encoding="utf-8"))
    except OSError, ValueError, RecursionError:
        return None
    if not isinstance(document, dict):
        return None
    version = document.get("schema_version")
    return document if type(version) is int and version == RELEASE_SCHEMA_VERSION else None


def _tree_hashes(root: Path) -> dict[str, str]:
    # Bytecode is what running a release writes into it, so it is not an edit.
    return {
        path.relative_to(root).as_posix(): _sha256(path.read_bytes())
        for path in sorted(root.rglob("*"))
        if path.is_file()
        and path.name != RELEASE_RECORD
        and "__pycache__" not in path.relative_to(root).parts
    }


def _release_problem(root: Path, revision: str) -> str | None:
    record = _read_release_record(root)
    if record is None:
        return "it has no readable release record"
    if record.get("revision") != revision:
        return "its release record names another revision"
    if _tree_hashes(root) != record.get("files"):
        return "its files differ from the ones it was written with"
    return None


def _git_tree(checkout: Path, revision: str) -> Callable[[Path], None]:
    """Archive the commit now, and return what unpacks it into a staging directory."""

    try:
        archive = subprocess.run(
            ["git", "-C", str(checkout), "archive", "--format=tar", revision],
            capture_output=True,
            check=False,
            timeout=120,
            creationflags=processes.NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise LauncherError(f"git could not archive {revision}: {error}") from error
    if archive.returncode != 0:
        detail = archive.stderr.decode("utf-8", "replace").strip()
        raise LauncherError(f"git could not archive {revision}: {detail}")

    def unpack(staging: Path) -> None:
        try:
            with tarfile.open(fileobj=io.BytesIO(archive.stdout)) as bundle:
                bundle.extractall(staging, filter="data")
        except tarfile.TarError as error:
            raise LauncherError(f"commit {revision} could not be unpacked: {error}") from error

    return unpack


def _archive_tree(archive: source_archive.SourceArchive) -> Callable[[Path], None]:
    def copy(staging: Path) -> None:
        try:
            archive.copy(staging)
        except source_archive.SourceArchiveError as error:
            raise LauncherError(str(error)) from error

    return copy


def pin_release(
    checkout: Path,
    revision: str,
    releases: Path,
    archive: source_archive.SourceArchive | None = None,
) -> Path:
    """Write one commit of the checkout as an immutable release, or reuse it.

    The copy comes from `git archive`, so it holds exactly what the commit
    holds: uncommitted edits cannot reach it, and neither can ignored files. From
    an unpacked source archive it holds the files the archive's record lists,
    each checked against its digest as it is copied, and nothing else. It is
    staged beside its final name and renamed into place whole, so a release
    directory either exists complete or not at all. An existing one is reused
    only after every file is checked against the hashes it was written with;
    one that has been edited is refused rather than repaired, because a process
    may be running from it.
    """

    target = releases / revision
    if target.exists():
        problem = _release_problem(target, revision)
        if problem is not None:
            raise LauncherError(
                f"refusing to reuse the release at {target}: {problem}. Remove that"
                " directory once no Valkama process runs from it, then install again."
            )
        return target
    releases.mkdir(parents=True, exist_ok=True)
    unpack = _git_tree(checkout, revision) if archive is None else _archive_tree(archive)
    staging = Path(tempfile.mkdtemp(prefix=f".{revision[:12]}.", dir=releases))
    try:
        unpack(staging)
        if not (staging / "valkama.py").is_file():
            raise LauncherError(f"commit {revision} has no valkama.py at its root")
        record = {
            "schema_version": RELEASE_SCHEMA_VERSION,
            "revision": revision,
            "checkout": str(checkout),
            "files": _tree_hashes(staging),
        }
        (staging / RELEASE_RECORD).write_bytes(
            (json.dumps(record, ensure_ascii=False, indent=1, sort_keys=True) + "\n").encode(
                "utf-8"
            )
        )
        atomic_files.rename_when_free(str(staging), str(target))
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    return target


def _compile_release(release: Path, python: Path) -> None:
    """Write the release's bytecode now, while nobody waits for it.

    Every release is a new directory, so without this its first load compiled the
    whole server while a window waited for the answer: most of that load's time, and
    several seconds on a busy machine. The release's own interpreter does it, since
    another version's bytecode would not be read. A failure costs only that time.
    """

    with contextlib.suppress(OSError, subprocess.SubprocessError):
        subprocess.run(
            [str(python), "-I", "-m", "compileall", "-q", str(release / "server")],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
            timeout=60,
            creationflags=processes.NO_WINDOW,
        )


def pinned_source_reader() -> Callable[[], str | None] | None:
    """How a process the shim started notices that the shim has moved on.

    The release a pinned process runs never changes on disk, so watching its own
    files would never report drift. What changes is the manifest: after the next
    `launcher install` it names another release, and a session opened from then
    on gets that one. A process that is not the release the launcher currently
    names -- a test, a development run of the checkout -- gets no reader.
    """

    directory = os.environ.get(LAUNCHER_ENV)
    if not directory:
        return None
    manifest = Path(directory) / MANIFEST_NAME

    def current() -> str | None:
        document, _ = _read_manifest(manifest)
        value = document.get("source_script") if document else None
        return value if isinstance(value, str) else None

    started = current()
    if started is None or Path(started).resolve() != source_script():
        return None
    return current


def _command_bytes(platform_name: str, python: Path) -> tuple[bytes, int]:
    if platform_name == "nt":
        interpreter = subprocess.list2cmdline([str(python)])
        text = f'@echo off\r\n{interpreter} "%~dp0{SHIM_NAME}" %*\r\n'
        return text.encode("utf-8"), stat.S_IREAD | stat.S_IWRITE
    interpreter = shlex.quote(str(python))
    text = (
        '#!/bin/sh\nSCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\n'
        f'exec {interpreter} "$SCRIPT_DIR/{SHIM_NAME}" "$@"\n'
    )
    return text.encode("utf-8"), 0o755


def _read_manifest(path: Path) -> tuple[dict[str, object] | None, str | None]:
    if not path.is_file():
        return None, None
    try:
        document = json.loads(path.read_text(encoding="utf-8", errors="strict"))
    except (OSError, ValueError, RecursionError) as error:
        return None, str(error)
    if not isinstance(document, dict):
        return None, "manifest must be a JSON object"
    version = document.get("schema_version")
    if type(version) is not int or version != SCHEMA_VERSION:
        return None, "unsupported launcher manifest schema"
    source = document.get("source_script")
    if not isinstance(source, str) or not source or "\0" in source:
        return None, "manifest has no valid source_script"
    return document, None


def _file_problem(path: Path, expected: object, targets: tuple[bytes, ...]) -> str | None:
    if not isinstance(expected, str):
        return f"manifest does not own {path.name}"
    if not path.is_file():
        return f"managed file is missing: {path.name}"
    try:
        data = path.read_bytes()
    except OSError as error:
        return f"managed file is unreadable: {path.name}: {error}"
    if _sha256(data) != expected:
        return f"managed file was modified: {path.name}"
    if not any(line in targets for line in data.splitlines()):
        return f"manifest and {path.name} name different paths"
    return None


def _is_present(path: Path) -> bool:
    """Whether `path` is a file; raises `OSError` when this process may not see.

    `Path.is_file` answers False there too, and a launcher a sandbox hid read as none.
    """

    try:
        return stat.S_ISREG(path.stat().st_mode)
    except FileNotFoundError, NotADirectoryError:
        return False


def _where_looked(root: Path, named: object, platform: str) -> str:
    if named:
        return f"the launcher is not installed: none is in {root}"
    variable = "LOCALAPPDATA" if platform == "nt" else "XDG_BIN_HOME or the home directory"
    return (
        f"the launcher is not installed: none is in {root}, where this process's {variable}"
        " leads; a process with another profile, such as one in a client's sandbox, looks in"
        " another place, and --directory names one"
    )


def status(
    directory: str | os.PathLike[str] | None = None,
    *,
    platform_name: str | None = None,
) -> dict[str, object]:
    """What the launcher in `directory` is, read only: `installed` with its pin, `missing`,
    `unmanaged`, `drifted`, or `unreadable` where this process may not see its files."""

    platform = platform_name or os.name
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    paths = _paths(root, platform)
    base = {
        "schema_version": SCHEMA_VERSION,
        "directory": str(root),
        "command": str(paths["command"]),
        "shim": str(paths["shim"]),
        "manifest": str(paths["manifest"]),
        "args": ["mcp"],
    }
    try:
        present = [_is_present(path) for path in paths.values()]
    except OSError as denied:
        return {**base, "state": "unreadable", "detail": f"no access to the launcher: {denied}"}
    if not any(present):
        return {**base, "state": "missing", "detail": _where_looked(root, directory, platform)}

    manifest, error = _read_manifest(paths["manifest"])
    if manifest is None:
        state = "unmanaged" if error is None else "drifted"
        return {**base, "state": state, "detail": error or "managed manifest is missing"}
    if manifest.get("platform") != platform:
        return {**base, "state": "drifted", "detail": "launcher platform does not match"}
    files = manifest.get("files")
    if not isinstance(files, dict):
        return {**base, "state": "drifted", "detail": "launcher manifest has no file hashes"}

    source = Path(str(manifest["source_script"]))
    python = manifest.get("python")
    if not isinstance(python, str) or not python or "\0" in python:
        return {**base, "state": "drifted", "detail": "launcher manifest has no valid Python path"}
    # Hashes prove what was written. Also check that the paths the manifest
    # now names are the ones those files run. Earlier shims assigned SOURCE
    # directly, before hooks needed the path without importing pathlib.
    try:
        command, _ = _command_bytes(platform, Path(python))
        encoded = json.dumps(str(source), ensure_ascii=False).encode()
    except UnicodeEncodeError:
        return {**base, "state": "drifted", "detail": "launcher paths must be valid UTF-8"}
    targets = {
        "command": (command.splitlines()[-1],),
        "shim": (b"SOURCE_TEXT = " + encoded, b"SOURCE = Path(" + encoded + b")"),
    }
    problems = [
        problem
        for name, lines in targets.items()
        if (problem := _file_problem(paths[name], files.get(paths[name].name), lines)) is not None
    ]
    source_available = source.is_file()
    source_detail = None if source_available else f"source entry point is missing: {source}"

    return {
        **base,
        "state": "installed" if not problems else "drifted",
        "source_script": str(source),
        "source_available": source_available,
        "revision": manifest.get("revision"),
        "checkout": manifest.get("checkout"),
        "python": python,
        "detail": "; ".join([*problems, *([source_detail] if source_detail else [])]) or None,
    }


def report(directory: str | os.PathLike[str] | None = None) -> dict[str, object]:
    """What `launcher status` prints: `status`, and whether the desktop app is current.

    The desktop app is installed apart from the launcher, so a new pin leaves it as it
    was; `desktop_app` says whether it still packs the `desktop/` sources of the release
    this launcher pins. It is kept out of `status`, which every request of a stdio front
    and every install asks, and none of them needs the app read.
    """

    current = status(directory)
    source = current.get("source_script")
    pinned = (
        Path(source).parent
        if current["state"] == "installed"
        and current.get("source_available")
        and isinstance(source, str)
        else None
    )
    return {**current, "desktop_app": desktop_app.packed_sources(pinned)}


def _managed_status(
    directory: str | os.PathLike[str] | None,
    platform_name: str,
) -> dict[str, object]:
    current = status(directory, platform_name=platform_name)
    if current["state"] != "installed":
        detail = current.get("detail") or "the launcher is not installed"
        raise LauncherError(f"managed launcher ownership is unavailable: {detail}")
    return current


def managed_status(
    directory: str | os.PathLike[str] | None = None,
    *,
    platform_name: str | None = None,
) -> dict[str, object]:
    """The installed launcher whose release can run, or the reason it cannot."""

    current = _managed_status(directory, platform_name or os.name)
    if not current.get("source_available"):
        raise LauncherError(
            "the source recorded by the managed launcher is missing; "
            "reinstall the launcher from the current checkout"
        )
    return current


def _windows_listener_processes(port: int, *, query=None) -> list[dict[str, object]]:
    """The processes listening on `port`, as `listener_owners` reads them from Windows."""

    read = query or listener_owners.listener_processes
    try:
        rows = read(port)
    except listener_owners.ListenerQueryError as error:
        raise LauncherError(f"could not inspect the process listening on port {port}") from error
    owners: list[dict[str, object]] = []
    for row in rows:
        pid = row.get("pid") if isinstance(row, dict) else None
        if (
            not isinstance(row, dict)
            or not isinstance(pid, int)
            or isinstance(pid, bool)
            or pid <= 0
        ):
            raise LauncherError("Windows returned malformed listener ownership data")
        command_line = row.get("command_line")
        executable_path = row.get("executable_path")
        identity_token = row.get("identity_token")
        if (
            not isinstance(command_line, str)
            or not isinstance(executable_path, str)
            or not isinstance(identity_token, str)
        ):
            raise LauncherError("Windows returned malformed listener ownership data")
        owners.append(
            {
                "pid": pid,
                "command_line": command_line,
                "executable_path": executable_path,
                "identity_token": identity_token,
            }
        )
    return owners


def _normalized_windows_path(value: str | os.PathLike[str]) -> str:
    """Normalize with Windows' non-expanding case semantics."""

    return ntpath.normcase(ntpath.normpath(os.fspath(value)))


def _same_windows_path(
    left: str | os.PathLike[str],
    right: str | os.PathLike[str],
) -> bool:
    return bool(left and right) and _normalized_windows_path(left) == _normalized_windows_path(
        right
    )


def _command_line_names_shim(command_line: str, shim: str | os.PathLike[str]) -> bool:
    """Whether the managed shim is the script argument of one Python process."""

    try:
        arguments = shlex.split(command_line, posix=False)
    except ValueError:
        return False
    if len(arguments) < 2:
        return False
    script = arguments[1]
    if len(script) >= 2 and script.startswith('"') and script.endswith('"'):
        script = script[1:-1]
    return _same_windows_path(script, shim)


def _names_on_demand(command_line: str) -> bool:
    """Whether this listener was started to hold the port until someone connects."""

    try:
        return ON_DEMAND_FLAG in shlex.split(command_line, posix=False)[2:]
    except ValueError:
        return False


def _environment_base(python: Path) -> tuple[bool, Path | None]:
    """Whether `python` belongs to a virtual environment, and the interpreter it starts.

    A virtual environment's python.exe on Windows is a redirector: it starts the
    interpreter its `pyvenv.cfg` names as `home` as a child, and that child is the
    process that holds a port. The server runs on the system Python with no
    third-party imports, so that interpreter is the one to record, and the one a
    listener of this launcher is known by. The base is None when the environment
    names none that exists.
    """

    if not python.is_absolute():
        return False, None
    for folder in (python.parent, python.parent.parent):
        config = folder / "pyvenv.cfg"
        if not config.is_file():
            continue
        try:
            lines = config.read_text(encoding="utf-8").splitlines()
        except OSError, ValueError:
            return True, None
        for line in lines:
            key, separator, value = line.partition("=")
            if separator and key.strip().lower() == "home":
                base = Path(value.strip()) / python.name
                return True, base.resolve() if base.is_absolute() and base.is_file() else None
        return True, None
    return False, None


def _classify_listener_processes(
    port: int,
    python: str | os.PathLike[str],
    shim: str | os.PathLike[str],
    owners: list[dict[str, object]],
) -> dict[str, object]:
    unique: dict[int, dict[str, object]] = {}
    uncertain = False
    for owner in owners:
        pid = owner.get("pid")
        command_line = owner.get("command_line")
        executable_path = owner.get("executable_path")
        identity_token = owner.get("identity_token")
        if (
            isinstance(pid, int)
            and not isinstance(pid, bool)
            and pid > 0
            and isinstance(command_line, str)
            and bool(command_line)
            and isinstance(executable_path, str)
            and bool(executable_path)
            and isinstance(identity_token, str)
            and bool(identity_token)
        ):
            normalized = {
                "pid": pid,
                "command_line": command_line,
                "executable_path": executable_path,
                "identity_token": identity_token,
            }
            if pid in unique and unique[pid] != normalized:
                uncertain = True
            unique[pid] = normalized
        else:
            uncertain = True
    if uncertain:
        return {
            "state": "foreign",
            "port": port,
            "pid": None,
            "unreadable": True,
            "detail": (
                f"port {port} has listener ownership Windows could not verify; "
                "Valkama left it untouched. Stop that process or choose another port, "
                "then try again."
            ),
        }
    if not unique:
        return {
            "state": "free",
            "port": port,
            "pid": None,
            "executable_path": None,
            "process_identity": None,
            "detail": None,
        }
    # Autostart runs the windowed interpreter that sits beside the recorded one, so
    # a listener started at login has no console window. That is the same Python.
    # An install from before `_environment_base` may have recorded a virtual
    # environment's redirector, whose listener runs as the base interpreter: known
    # by that, it is the one the next install stops and starts again as the base.
    recorded = (
        os.fspath(python),
        ntpath.join(ntpath.dirname(os.fspath(python)), WINDOWED_PYTHON),
    )
    bases = (_environment_base(Path(path))[1] for path in recorded)
    interpreters = (*recorded, *(str(base) for base in bases if base is not None))
    managed = [
        pid
        for pid, owner in unique.items()
        if any(_same_windows_path(str(owner["executable_path"]), path) for path in interpreters)
        and _command_line_names_shim(str(owner["command_line"]), shim)
    ]
    if len(unique) == 1 and len(managed) == 1:
        pid = managed[0]
        owner = unique[pid]
        return {
            "state": "managed",
            "port": port,
            "pid": pid,
            "executable_path": owner["executable_path"],
            "process_identity": owner["identity_token"],
            "detail": f"port {port} is owned by managed launcher process {pid}",
            **({"on_demand": True} if _names_on_demand(str(owner["command_line"])) else {}),
        }
    # Named by program and process, so the person deciding what to stop can tell
    # which application holds the port without looking the number up.
    listed = ", ".join(
        f"{ntpath.basename(str(unique[pid]['executable_path']))} (process {pid})"
        for pid in sorted(unique)
    )
    return {
        "state": "foreign",
        "port": port,
        "pid": next(iter(unique)) if len(unique) == 1 else None,
        "detail": (
            f"port {port} is held by {listed} that was not started by the managed "
            "Valkama launcher; Valkama left it untouched. Stop that process or choose "
            "another port, then try again."
        ),
    }


def listener_status(
    directory: str | os.PathLike[str] | None = None,
    *,
    port: int = 8642,
    platform_name: str | None = None,
    process_reader=None,
) -> dict[str, object]:
    """Classify a listener from its process identity, never its HTTP payload."""

    if not 1 <= port <= 65535:
        raise LauncherError(f"invalid listener port {port}")
    platform = platform_name or os.name
    if platform != "nt" and process_reader is None:
        raise LauncherError("managed listener inspection is currently available only on Windows")
    current = _managed_status(directory, platform)
    python = current.get("python")
    if not isinstance(python, str) or not ntpath.isabs(python):
        raise LauncherError("managed launcher manifest has no absolute Python identity")
    read = process_reader or _windows_listener_processes
    owners = read(port)
    return _classify_listener_processes(port, python, str(current["shim"]), owners)


@contextlib.contextmanager
def windows_process_handle(pid: int) -> Iterator[int]:
    """Hold the Windows process object so its PID cannot be substituted."""

    winapi = importlib.import_module("_winapi")
    access = _PROCESS_TERMINATE | _SYNCHRONIZE | _PROCESS_QUERY_LIMITED_INFORMATION
    try:
        handle = winapi.OpenProcess(access, False, pid)
    except OSError as error:
        if getattr(error, "winerror", None) in {87, 1168}:
            raise ProcessLookupError(pid) from error
        raise
    try:
        yield handle
    finally:
        winapi.CloseHandle(handle)


def terminate_windows_process_handle(handle: int) -> None:
    winapi = importlib.import_module("_winapi")
    winapi.TerminateProcess(handle, 1)


def _same_listener_process(first: dict[str, object], second: dict[str, object]) -> bool:
    first_executable = first.get("executable_path")
    second_executable = second.get("executable_path")
    return bool(
        isinstance(first.get("pid"), int)
        and first["pid"] == second.get("pid")
        and isinstance(first_executable, str)
        and isinstance(second_executable, str)
        and _same_windows_path(first_executable, second_executable)
        and isinstance(first.get("process_identity"), str)
        and first["process_identity"] == second.get("process_identity")
        and first.get("on_demand") == second.get("on_demand")
    )


def after_stop(stopped: dict[str, object], reading: dict[str, object]) -> str:
    """What a reading taken after a stop says: `free`, `releasing` or `taken`.

    Windows drops a terminated process's image and command line before it drops its
    socket, so for some milliseconds the port has an owner nobody can read. That is
    `releasing`, as the stopped process itself still is: the caller reads again, for a
    bounded time, and never counts the port as free. A readable other owner is `taken`.
    """

    if reading["state"] == "free":
        return "free"
    if reading.get("unreadable") or (
        reading["state"] == "managed" and _same_listener_process(stopped, reading)
    ):
        return "releasing"
    return "taken"


def _refused_stop(port: int, detail: str, *, pid: object = None) -> dict[str, object]:
    message = detail.strip()
    if "left it untouched" not in message.lower():
        message = f"{message} Valkama left it untouched."
    return {
        "state": "refused",
        "port": port,
        "pid": pid if isinstance(pid, int) and not isinstance(pid, bool) else None,
        "detail": message,
    }


def stop_listener(
    directory: str | os.PathLike[str] | None = None,
    *,
    port: int = 8642,
    platform_name: str | None = None,
    process_reader=None,
    process_guard=None,
    stopper=None,
    expected: dict[str, object] | None = None,
) -> dict[str, object]:
    """Stop one listener only while holding and re-verifying its process object."""

    if not 1 <= port <= 65535:
        raise LauncherError(f"invalid listener port {port}")
    try:
        current = listener_status(
            directory,
            port=port,
            platform_name=platform_name,
            process_reader=process_reader,
        )
    except LauncherError as error:
        return _refused_stop(port, str(error))
    if current["state"] == "free":
        return {**current, "detail": f"port {port} is already free"}
    if current["state"] != "managed":
        return {**current, "state": "refused"}
    if expected is not None and not _same_listener_process(expected, current):
        return _refused_stop(port, "listener process or mode changed before stop")
    pid = current["pid"]
    if not isinstance(pid, int):
        return _refused_stop(port, "managed listener status had no process id")
    manager = (
        process_guard(pid)
        if process_guard is not None
        else windows_process_handle(pid)
        if stopper is None
        else contextlib.nullcontext(pid)
    )
    try:
        with manager as handle:
            try:
                confirmed = listener_status(
                    directory,
                    port=port,
                    platform_name=platform_name,
                    process_reader=process_reader,
                )
            except LauncherError as error:
                return _refused_stop(port, f"listener identity could not be re-verified: {error}")
            if confirmed["state"] == "free":
                return {
                    **confirmed,
                    "detail": "listener exited before it could be stopped",
                }
            if confirmed["state"] != "managed":
                return _refused_stop(
                    port,
                    str(confirmed.get("detail") or "listener ownership changed before stop"),
                    pid=confirmed.get("pid"),
                )
            if not _same_listener_process(current, confirmed):
                return _refused_stop(
                    port,
                    "listener process identity changed before stop",
                    pid=confirmed.get("pid"),
                )
            terminate = stopper or terminate_windows_process_handle
            terminate(handle)
    except ProcessLookupError:
        return {"state": "free", "port": port, "pid": None, "detail": "listener exited"}
    except OSError as error:
        return _refused_stop(port, f"could not safely stop managed listener process {pid}: {error}")
    return {
        "state": "stopped",
        "port": port,
        "pid": pid,
        "detail": f"stopped managed launcher process {pid}",
    }


class AutostartStore(Protocol):
    """Where the login command is kept; the suite stands a double in its place."""

    def read(self) -> str | None: ...

    def write(self, command: str) -> None: ...

    def delete(self) -> None: ...


class WindowsRunKey:
    """One value this launcher keeps under the current user's Run key.

    Real machine state, and no redirected home directory isolates it, so the test
    suite replaces `AUTOSTART_STORE` and `WATCH_RUNNER_STORE` as it imports
    (`tests/__init__.py`).
    """

    def __init__(self, value: str = AUTOSTART_VALUE) -> None:
        self._value = value

    @staticmethod
    def _winreg():
        return importlib.import_module("winreg")

    def read(self) -> str | None:
        winreg = self._winreg()
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY) as key:
                value, _kind = winreg.QueryValueEx(key, self._value)
        except FileNotFoundError:
            return None
        return str(value)

    def write(self, command: str) -> None:
        winreg = self._winreg()
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, self._value, 0, winreg.REG_SZ, command)

    def delete(self) -> None:
        winreg = self._winreg()
        with (
            contextlib.suppress(FileNotFoundError),
            winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as key,
        ):
            winreg.DeleteValue(key, self._value)


#: Where autostart is recorded. Read through this module: the tests swap it.
AUTOSTART_STORE: AutostartStore = WindowsRunKey()
WATCH_RUNNER_STORE: AutostartStore = WindowsRunKey(WATCH_RUNNER_VALUE)

#: Between two readings of a port that is changing hands.
_CHECK_SECONDS = 0.2


class ListenerEffects(NamedTuple):
    """What touching the machine means to the listener steps; a test passes its own."""

    process_reader: Callable[[int], list[dict[str, object]]] | None = None
    process_guard: Callable[[int], contextlib.AbstractContextManager] | None = None
    stopper: Callable[[int], None] | None = None
    spawner: Callable[[list[str], Path], int] | None = None
    #: How long a stopped listener gets to release the port, and a started one to take
    #: it, in checks `_CHECK_SECONDS` apart.
    release_checks: int = 25


def _spawn_detached(arguments: list[str], directory: Path) -> int:
    return processes.start_detached(arguments, cwd=directory)


def _windowed_shim(current: dict[str, object]) -> list[str]:
    """How a process of the managed shim starts with no console: the interpreter, the shim."""

    python = current.get("python")
    if not isinstance(python, str) or not ntpath.isabs(python):
        raise LauncherError("managed launcher manifest has no absolute Python identity")
    windowed = ntpath.join(ntpath.dirname(python), WINDOWED_PYTHON)
    if not Path(windowed).is_file():
        raise LauncherError(f"{WINDOWED_PYTHON} is missing beside {python}")
    return [windowed, str(current["shim"])]


def _on_demand_arguments(
    current: dict[str, object], port: int, *, collect: bool = False
) -> list[str]:
    mode = [ON_DEMAND_FLAG, *([COLLECT_FLAG] if collect else [])]
    return [*_windowed_shim(current), "serve", *mode, "--port", str(port)]


def start_on_demand_listener(
    directory: str | os.PathLike[str] | None,
    port: int,
    *,
    platform_name: str | None = None,
    effects: ListenerEffects | None = None,
) -> int:
    """Start the listener that holds `port` through the managed shim; its process id.

    It collects when the autostart entry for the same port says so: a listener that
    replaces another between two logins must not fall back to waiting for a connection.
    """

    platform = platform_name or os.name
    current = _managed_status(directory, platform)
    autostart = autostart_status(directory, platform_name=platform)
    collect = autostart["collect"] is True and autostart["port"] == port
    spawn = (effects or ListenerEffects()).spawner or _spawn_detached
    return spawn(
        _on_demand_arguments(current, port, collect=collect), Path(str(current["directory"]))
    )


def _value_collects(command: str) -> bool:
    """Whether an autostart command loads the server at once."""

    try:
        return COLLECT_FLAG in shlex.split(command, posix=False)[2:]
    except ValueError:
        return False


def _value_port(command: str) -> int | None:
    """The port an autostart command names, when it names one."""

    try:
        arguments = shlex.split(command, posix=False)
    except ValueError:
        return None
    for name, value in itertools.pairwise(arguments):
        if (
            name == "--port"
            and value.isascii()
            and value.isdecimal()
            and len(value) <= 5
            and 1 <= int(value) <= 65535
        ):
            return int(value)
    return None


def autostart_status(
    directory: str | os.PathLike[str] | None = None,
    *,
    platform_name: str | None = None,
) -> dict[str, object]:
    """Whether login starts the listener: `disabled` unless the owner turned it on.

    `enabled` is the exact command this launcher would write, `stale` a command of
    this launcher that differs from it, `foreign` a value under this name that
    names another command, which is not this launcher's to change. `collect` says
    whether this launcher's command loads the server at login.
    """

    platform = platform_name or os.name
    base: dict[str, object] = {
        "value": AUTOSTART_VALUE,
        "command": None,
        "port": None,
        "collect": False,
    }
    if platform != "nt":
        return {**base, "state": "unsupported"}
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    command = AUTOSTART_STORE.read()
    if command is None:
        return {**base, "state": "disabled"}
    base = {**base, "command": command, "port": _value_port(command)}
    if not _command_line_names_shim(command, _paths(root, platform)["shim"]):
        return {**base, "state": "foreign"}
    base["collect"] = collect = _value_collects(command)
    current = status(root, platform_name=platform)
    if current["state"] != "installed" or not isinstance(base["port"], int):
        return {**base, "state": "stale"}
    try:
        expected = subprocess.list2cmdline(
            _on_demand_arguments(current, base["port"], collect=collect)
        )
    except LauncherError:
        return {**base, "state": "stale"}
    return {**base, "state": "enabled" if command == expected else "stale"}


def _refuse_foreign_autostart(found: dict[str, object], force: bool) -> None:
    if found["state"] == "foreign" and not force:
        raise LauncherError(
            f"refusing to replace the {AUTOSTART_VALUE} autostart value, which runs"
            f" another command: {found['command']}"
        )


def enable_autostart(
    directory: str | os.PathLike[str] | None = None,
    *,
    port: int | None = None,
    force: bool = False,
    collect: bool | None = None,
    platform_name: str | None = None,
    effects: ListenerEffects | None = None,
) -> dict[str, object]:
    """Start the listener at every login, and now, so a link works before the next one.

    With `collect` the listener loads the server at login instead of on the first
    connection; None leaves that as the entry has it.
    """

    platform = platform_name or os.name
    if platform != "nt":
        raise LauncherError("autostart is currently available only on Windows")
    chosen = configuration.listener_port() if port is None else port
    if not 1 <= chosen <= 65535:
        raise LauncherError(f"invalid listener port {chosen}")
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    with _changing_launcher(root, platform):
        current = _managed_status(root, platform)
        found = autostart_status(root, platform_name=platform)
        _refuse_foreign_autostart(found, force)
        loads = found["collect"] is True if collect is None else collect
        AUTOSTART_STORE.write(
            subprocess.list2cmdline(_on_demand_arguments(current, chosen, collect=loads))
        )
        used = effects or ListenerEffects()
        reading = listener_status(
            root, port=chosen, platform_name=platform, process_reader=used.process_reader
        )
        listener: dict[str, object] = {"state": str(reading["state"]), "pid": reading.get("pid")}
        if reading["state"] == "free":
            listener = {
                "state": "started",
                "pid": start_on_demand_listener(root, chosen, platform_name=platform, effects=used),
            }
        return {**autostart_status(root, platform_name=platform), "listener": listener}


def disable_autostart(
    directory: str | os.PathLike[str] | None = None,
    *,
    force: bool = False,
    platform_name: str | None = None,
) -> dict[str, object]:
    """Stop starting the listener at login. One already running ends with the session."""

    platform = platform_name or os.name
    if platform != "nt":
        raise LauncherError("autostart is currently available only on Windows")
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    with _changing_launcher(root, platform):
        found = autostart_status(root, platform_name=platform)
        _refuse_foreign_autostart(found, force)
        if found["state"] != "disabled":
            AUTOSTART_STORE.delete()
        return autostart_status(root, platform_name=platform)


def watch_runner_status(
    directory: str | os.PathLike[str] | None = None, *, platform_name: str | None = None
) -> dict[str, object]:
    """Whether login starts the runner of watch scripts; the states are `autostart_status`'s."""

    platform = platform_name or os.name
    base: dict[str, object] = {"value": WATCH_RUNNER_VALUE, "command": None}
    if platform != "nt":
        return {**base, "state": "unsupported"}
    command = WATCH_RUNNER_STORE.read()
    if command is None:
        return {**base, "state": "disabled"}
    base["command"] = command
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    if not _command_line_names_shim(command, _paths(root, platform)["shim"]):
        return {**base, "state": "foreign"}
    try:
        expected = _watch_runner_command(_managed_status(root, platform))
    except LauncherError:
        return {**base, "state": "stale"}
    current = command == subprocess.list2cmdline(expected)
    return {**base, "state": "enabled" if current else "stale"}


def _watch_runner_command(current: dict[str, object]) -> list[str]:
    return [*_windowed_shim(current), WATCH_RUNNER_COMMAND, AT_LOGIN_FLAG]


def start_watch_runner(
    directory: str | os.PathLike[str] | None = None,
    *,
    platform_name: str | None = None,
    spawner: Callable[[list[str], Path], int] | None = None,
) -> int:
    """Start the runner of the release the launcher names now; its process id. One already
    running keeps the store's lease, and the new one leaves."""

    current = _managed_status(directory, platform_name or os.name)
    spawn = spawner or _spawn_detached
    return spawn(_watch_runner_command(current), Path(str(current["directory"])))


def set_watch_runner(
    enabled: bool,
    directory: str | os.PathLike[str] | None = None,
    *,
    force: bool = False,
    platform_name: str | None = None,
    spawner: Callable[[list[str], Path], int] | None = None,
) -> dict[str, object]:
    """Start the runner of watch scripts at every login and now, or stop doing so: the one
    login started ends by itself within a minute of the value going."""

    platform = platform_name or os.name
    if platform != "nt":
        raise LauncherError("autostart is currently available only on Windows")
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    with _changing_launcher(root, platform):
        found = watch_runner_status(root, platform_name=platform)
        if found["state"] == "foreign" and not force:
            raise LauncherError(
                f"refusing to replace the {WATCH_RUNNER_VALUE} autostart value, which runs"
                f" another command: {found['command']}"
            )
        if not enabled:
            if found["state"] != "disabled":
                WATCH_RUNNER_STORE.delete()
            return watch_runner_status(root, platform_name=platform)
        current = _managed_status(root, platform)
        WATCH_RUNNER_STORE.write(subprocess.list2cmdline(_watch_runner_command(current)))
        started = start_watch_runner(root, platform_name=platform, spawner=spawner)
        return {**watch_runner_status(root, platform_name=platform), "pid": started}


def _autostart_port(autostart: dict[str, object]) -> int:
    port = autostart["port"]
    if autostart["state"] in {"enabled", "stale"} and isinstance(port, int):
        return port
    return configuration.listener_port()


def _stop_on_demand(
    root: Path, platform: str, port: int, used: ListenerEffects
) -> dict[str, object] | None:
    """Stop only a proven holder. An uncertain inventory is a refusal, never a free port.

    None when the port is free or cannot be inspected here; `none` when what holds it is
    not this step's to stop.
    """

    if platform != "nt" or (used.process_reader is None and os.name != "nt"):
        return None

    def inspect() -> dict[str, object]:
        return listener_status(
            root, port=port, platform_name=platform, process_reader=used.process_reader
        )

    try:
        holding = inspect()
        if holding["state"] == "foreign" and holding["pid"] is None:
            return _refused_stop(port, str(holding["detail"]))
        if holding["state"] == "free":
            return None
        if holding["state"] != "managed":
            return {"state": "none", "port": port, "detail": holding["detail"]}
        if not holding.get("on_demand"):
            return {
                "state": "none",
                "port": port,
                "pid": holding["pid"],
                "detail": (
                    f"{holding['detail']}, a plain `serve` that keeps running the release it "
                    "started from; `launcher ensure-listener --restart stale`, run through "
                    "the installed command, replaces it"
                ),
            }

        stopped = stop_listener(
            root,
            port=port,
            platform_name=platform,
            process_reader=used.process_reader,
            process_guard=used.process_guard,
            stopper=used.stopper,
            expected=holding,
        )
        if stopped["state"] == "refused":
            return stopped
        # A PID that disappeared before termination does not prove a free port.
        reading = holding
        for check in range(used.release_checks):
            if check:
                time.sleep(_CHECK_SECONDS)
            reading = inspect()
            now = after_stop(holding, reading)
            if now == "free":
                return stopped
            if now == "taken":
                return _refused_stop(
                    port,
                    f"listener changed while waiting for the port: {reading['detail']}",
                    pid=reading["pid"],
                )
        return {
            "state": "refused",
            "port": port,
            "pid": reading["pid"],
            "detail": f"timed out waiting for a free port: {reading['detail']}",
        }
    except (OSError, LauncherError) as error:
        return {"state": "failed", "port": port, "detail": str(error)}


@contextlib.contextmanager
def _changing_launcher(root: Path, platform: str) -> Iterator[None]:
    """Keep the locks outside the install directory, even while removing it."""

    identities = [root.parent / f".{root.name}.valkama-launcher"]
    if platform == "nt":
        # All --directory choices share one HKCU Run value. Hold it from the
        # first read through the last listener action, including callbacks.
        identities.insert(0, default_directory(platform).parent / ".valkama-autostart")
    try:
        with contextlib.ExitStack() as locks:
            for identity in identities:
                identity.parent.mkdir(parents=True, exist_ok=True)
                locks.enter_context(store_lock.migration_lock(str(identity), timeout=0))
            yield
    except store_lock.LockTimeoutError as error:
        raise LauncherError(f"another writer is changing the launcher at {root}") from error


class _LauncherFile(NamedTuple):
    data: bytes
    mode: int


def _snapshot(path: Path) -> _LauncherFile | None:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    except PermissionError as error:
        raise LauncherError(f"no access to the launcher: {error}") from error
    if not stat.S_ISREG(info.st_mode):
        raise LauncherError(f"not a regular launcher file: {path}")
    mode = stat.S_IMODE(info.st_mode)
    if os.name == "nt":
        # Windows chmod can change only the read-only attribute.
        mode &= stat.S_IREAD | stat.S_IWRITE
    return _LauncherFile(path.read_bytes(), mode)


def _put(path: Path, value: _LauncherFile | None) -> None:
    if value is None:
        path.unlink(missing_ok=True)
    else:
        atomic_files.write(path, value.data, mode=value.mode)


@contextlib.contextmanager
def _change_files(
    before: dict[Path, _LauncherFile | None], after: dict[Path, _LauncherFile | None]
) -> Iterator[None]:
    """Roll back our own replacements on a failed write or failed verification.

    Each rename is atomic. The set as a whole is recoverable on an exception,
    without claiming crash atomicity or overwriting another writer's changes.
    """

    attempted: list[Path] = []
    try:
        for path, replacement in after.items():
            if _snapshot(path) != before[path]:
                raise LauncherError(f"launcher file changed before replacement: {path}")
            attempted.append(path)
            _put(path, replacement)
        yield
        for path, replacement in after.items():
            if _snapshot(path) != replacement:
                raise LauncherError(f"launcher file changed during verification: {path}")
    except BaseException as error:
        failures: list[str] = []
        for path in reversed(attempted):
            try:
                now = _snapshot(path)
                if now == before[path]:
                    continue
                if now != after[path]:
                    raise LauncherError("changed by another writer")
                _put(path, before[path])
                if _snapshot(path) != before[path]:
                    raise LauncherError("restore failed verification")
            except (OSError, LauncherError) as failure:
                failures.append(f"{path}: {failure}")
        if failures:
            raise LauncherError(f"{error}. Could not restore {', '.join(failures)}") from error
        raise


def install(
    directory: str | os.PathLike[str] | None = None,
    *,
    force: bool = False,
    platform_name: str | None = None,
    python: str | os.PathLike[str] | None = None,
    checkout: str | os.PathLike[str] | None = None,
    revision: str = "HEAD",
    releases: str | os.PathLike[str] | None = None,
    effects: ListenerEffects | None = None,
) -> dict[str, object]:
    """Pin one commit of a checkout and point the stable command at it.

    The checkout is a Git clone, or a directory a release's source archive was
    unpacked into, which holds the one commit its record names.

    A listener holding the port on demand has code of the release it started from,
    and would load it on the next connection. So it stops before the pin moves and
    starts again after, proved by `stop_listener` as any stop is. A plain `serve` and
    a foreign listener are left alone, and nothing starts where nothing was running,
    unless the owner turned autostart on.
    """

    platform = platform_name or os.name
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    with _changing_launcher(root, platform):
        paths = _paths(root, platform)
        before = {path: _snapshot(path) for path in paths.values()}
        current = status(root, platform_name=platform)
        if current["state"] in {"unmanaged", "drifted", "unreadable"} and not force:
            raise LauncherError(
                f"refusing to replace {current['state']} launcher at {root}: {current.get('detail')}"
            )
        used = effects or ListenerEffects()
        autostart = autostart_status(root, platform_name=platform)
        port = _autostart_port(autostart)
        files = _prepare_pin(paths, platform, python, checkout, revision, releases)
        root.mkdir(parents=True, exist_ok=True)
        if any(_snapshot(path) != original for path, original in before.items()):
            raise LauncherError("launcher changed while preparing the release")

        # The old manifest is the only authority for stopping its listener.
        stopped = (
            _stop_on_demand(root, platform, port, used) if current["state"] == "installed" else None
        )
        with _restore_listener_on_failure(root, platform, port, stopped, used, before):
            with _change_files(before, files):
                result = status(root, platform_name=platform)
                if result["state"] != "installed" or not result.get("source_available"):
                    raise LauncherError(
                        f"installed launcher failed verification: {result.get('detail')}"
                    )
        return {
            **result,
            "on_demand_listener": _settle_on_demand(root, platform, port, stopped, autostart, used),
        }


def _prepare_pin(
    paths: dict[str, Path],
    platform: str,
    python: str | os.PathLike[str] | None,
    checkout: str | os.PathLike[str] | None,
    revision: str,
    releases: str | os.PathLike[str] | None,
) -> dict[Path, _LauncherFile | None]:
    origin = Path(checkout).expanduser().resolve() if checkout else default_checkout()
    commit, archive = _pinned_source(origin, revision)
    chosen = Path(python).expanduser().resolve() if python else Path(sys.executable).resolve()
    in_environment, base = _environment_base(chosen)
    if in_environment and base is None:
        # Recording the redirector would make every listener it starts unprovable.
        raise LauncherError(
            f"{chosen} belongs to a virtual environment whose pyvenv.cfg names no base "
            "interpreter that exists; run launcher install with the Python it was made from"
        )
    interpreter = base or chosen
    if not interpreter.is_file():
        raise LauncherError(f"Python interpreter is missing: {interpreter}")
    release_root = Path(releases).expanduser().resolve() if releases else default_releases(platform)
    release = pin_release(origin, commit, release_root, archive)
    _compile_release(release, interpreter)
    source = release / "valkama.py"

    shim = _shim_bytes(source)
    command, command_mode = _command_bytes(platform, interpreter)
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "platform": platform,
        "source_script": str(source),
        "revision": commit,
        "checkout": str(origin),
        "python": str(interpreter),
        "files": {
            paths["command"].name: _sha256(command),
            paths["shim"].name: _sha256(shim),
        },
    }
    manifest_bytes = (
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")

    private = stat.S_IREAD | stat.S_IWRITE
    return {
        paths["shim"]: _LauncherFile(shim, private),
        paths["command"]: _LauncherFile(command, private if os.name == "nt" else command_mode),
        paths["manifest"]: _LauncherFile(manifest_bytes, private),
    }


@contextlib.contextmanager
def _restore_listener_on_failure(
    root: Path,
    platform: str,
    port: int,
    stopped: dict[str, object] | None,
    used: ListenerEffects,
    before: dict[Path, _LauncherFile | None],
) -> Iterator[None]:
    try:
        yield
    except BaseException as error:
        if stopped and stopped["state"] == "stopped":
            if any(_snapshot(path) != original for path, original in before.items()):
                raise LauncherError(f"{error}. Cannot restart a changed launcher") from error
            recovery = _settle_on_demand(root, platform, port, stopped, None, used)
            if recovery["state"] != "restarted":
                raise LauncherError(
                    f"{error}. Could not restart the prior listener: {recovery.get('detail')}"
                ) from error
        raise


def _settle_on_demand(
    root: Path,
    platform: str,
    port: int,
    stopped: dict[str, object] | None,
    autostart: dict[str, object] | None,
    used: ListenerEffects,
) -> dict[str, object]:
    """What the new pin means for the listener: never a reason to fail the install.

    A stop that ended without a free port is read once more here: the port may have
    come free since, and then nothing else would bring the address back.
    """

    was_running = stopped is not None and stopped["state"] != "none"
    kept = stopped if stopped is not None and stopped["state"] not in {"stopped", "free"} else None
    enabled = autostart is not None and autostart["state"] in {"enabled", "stale"}
    try:
        if enabled and autostart is not None:
            # Nothing about replacing this launcher grants ownership of a new Run command.
            command = subprocess.list2cmdline(
                _on_demand_arguments(
                    status(root, platform_name=platform),
                    port,
                    collect=autostart["collect"] is True,
                )
            )
            if AUTOSTART_STORE.read() == autostart["command"]:
                AUTOSTART_STORE.write(command)
            else:
                enabled = False
        if not was_running and not enabled:
            return kept or {"state": "none", "port": port}
        reading = listener_status(
            root, port=port, platform_name=platform, process_reader=used.process_reader
        )
        if reading["state"] != "free":
            return kept or {"state": "none", "port": port, "detail": reading.get("detail")}
        pid = start_on_demand_listener(root, port, platform_name=platform, effects=used)
    except (OSError, LauncherError) as error:
        return {"state": "failed", "port": port, "detail": str(error)}
    return {
        "state": "restarted" if was_running else "started",
        "port": port,
        "pid": pid,
        **_port_taken_by(root, platform, port, pid, used),
    }


def _port_taken_by(
    root: Path, platform: str, port: int, pid: int, used: ListenerEffects
) -> dict[str, object]:
    """Whether the listener just started holds the port, and what stands there if not.

    A start answers as soon as the process exists. Reported alone it would call an
    address restored that still refuses every connection.
    """

    detail: object = None
    for check in range(used.release_checks):
        if check:
            time.sleep(_CHECK_SECONDS)
        try:
            reading = listener_status(
                root, port=port, platform_name=platform, process_reader=used.process_reader
            )
        except (OSError, LauncherError) as error:
            detail = str(error)
            continue
        if reading["state"] == "managed" and reading["pid"] == pid:
            return {"holds_port": True}
        detail = reading["detail"]
        if reading["state"] != "free" and not reading.get("unreadable"):
            break
    return {
        "holds_port": False,
        "detail": detail or f"process {pid} has not taken port {port} yet; on-demand.log says why",
    }


def check_uninstall(
    directory: str | os.PathLike[str] | None = None,
    *,
    force: bool = False,
    platform_name: str | None = None,
) -> dict[str, object]:
    """The launcher's status when `uninstall` may remove it; raises `LauncherError` on its refusal."""

    current = status(directory, platform_name=platform_name)
    if current["state"] in {"unmanaged", "drifted", "unreadable"} and not force:
        raise LauncherError(
            f"refusing to remove {current['state']} launcher at {current['directory']}:"
            f" {current.get('detail')}"
        )
    return current


def uninstall(
    directory: str | os.PathLike[str] | None = None,
    *,
    force: bool = False,
    platform_name: str | None = None,
    effects: ListenerEffects | None = None,
    before_removal: Callable[[], object] | None = None,
) -> dict[str, object]:
    """Remove the launcher, refusing an unmanaged or drifted one unless `force`.

    Check ownership first and stop any listener the launcher holds on demand.
    `before_removal` runs after these checks and
    before anything is removed: what the caller takes out first, such as the Git hook
    that runs the shim. If another writer changes the launcher during the callback,
    preserve the new files and report the conflict. The callback may already have run.
    """

    platform = platform_name or os.name
    root = Path(directory).expanduser().resolve() if directory else default_directory(platform)
    with _changing_launcher(root, platform):
        paths = _paths(root, platform).values()
        original = {path: _snapshot(path) for path in paths}

        def verify_unchanged() -> None:
            if any(_snapshot(path) != saved for path, saved in original.items()):
                raise LauncherError("launcher changed before removal")

        current = check_uninstall(root, force=force, platform_name=platform)
        if current["state"] == "missing":
            verify_unchanged()
            if before_removal is not None:
                before_removal()
                verify_unchanged()
            return current
        used = effects or ListenerEffects()
        autostart = autostart_status(root, platform_name=platform)
        port = _autostart_port(autostart)
        runner = watch_runner_status(root, platform_name=platform)
        verify_unchanged()
        stopped = (
            _stop_on_demand(root, platform, port, used) if current["state"] == "installed" else None
        )
        if stopped is not None and stopped["state"] in {"refused", "failed"}:
            raise LauncherError(
                f"refusing to remove the launcher: the listener on port {port} could not be"
                f" stopped: {stopped.get('detail')}"
            )
        with _restore_listener_on_failure(root, platform, port, stopped, used, original):
            verify_unchanged()
            if before_removal is not None:
                before_removal()
                verify_unchanged()
            with _change_files(original, dict.fromkeys(paths)):
                result = status(root, platform_name=platform)
                if result["state"] != "missing":
                    raise LauncherError("launcher removal failed verification")
                if (
                    autostart["state"] in {"enabled", "stale"}
                    and AUTOSTART_STORE.read() == autostart["command"]
                ):
                    AUTOSTART_STORE.delete()
                if (
                    runner["state"] in {"enabled", "stale"}
                    and WATCH_RUNNER_STORE.read() == runner["command"]
                ):
                    WATCH_RUNNER_STORE.delete()
        with contextlib.suppress(OSError):
            root.rmdir()
        return result
