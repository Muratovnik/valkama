"""The process that runs the scripts agents registered as checks, and the only one that does
once they are registered (`check_command` runs one by the same `execute` as it registers it).

`valkama watch-runner` is one process per store, held to that by a lease. The maintenance of
the MCP server and of the listener starts it while a condition waits for a script and no
runner says it is there (`housekeeping`); it ends by itself once none waits, once the owner
turned the scripts off, and once the launcher names another release, which it starts in its
place. The servers never load this module; the import contracts in `pyproject.toml` hold them
to it.

A script runs with the owner's rights and nobody at the keyboard:

- **Only what was registered runs.** Its files are read right before the run and right after
  it (`script_files.changed`): one that is not as it was ends every wait on the script with
  that reason, and what such a run answered counts for nothing.
- It starts as a list of arguments with no shell, with an environment of named variables
  only (`environment`): no token, nothing of Valkama's or a client's, and nothing of the work.
- Its whole tree ends with it (`processes.contained`): at its time limit, once nothing waits
  for it or the owner turned the scripts off, and on Windows when this process dies.
- What it found is settled by the rules of every check (`condition_checks.settle_script`).

The store is opened for each pass and closed after it, so a migration waits for no idle
runner, and a store this build does not open is met by waiting, never by running anything.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from typing import IO

from . import launcher, own_command, processes, script_files, store, store_lock, utc
from .planning import condition_checks, conditions, leases, watch_scripts
from .sqlite_snapshot import immediate_write

#: Between two passes, and between two looks at a script that runs.
PASS_SECONDS = 60.0
_LOOK_SECONDS = 1.0
#: After this many passes in a row that failed the runner ends: the maintenance that started
#: it starts another while one is wanted.
MOST_FAILED = 10
#: What a script gets of this process's environment: where the system, its programs and
#: the user's own folders are. A name not here is not passed, whatever it holds. On Windows a
#: Unix-like shell sets the others for its own programs, so a script would find them when it is
#: registered and miss them when the runner starts it.
_WINDOWS = frozenset(
    {
        "APPDATA",
        "COMMONPROGRAMFILES",
        "COMMONPROGRAMFILES(X86)",
        "COMPUTERNAME",
        "COMSPEC",
        "HOMEDRIVE",
        "HOMEPATH",
        "LOCALAPPDATA",
        "NUMBER_OF_PROCESSORS",
        "OS",
        "PATH",
        "PATHEXT",
        "PROCESSOR_ARCHITECTURE",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "USERDOMAIN",
        "USERNAME",
        "USERPROFILE",
        "WINDIR",
    }
)
_POSIX = frozenset(
    {"HOME", "LANG", "LC_ALL", "LC_CTYPE", "LOGNAME", "PATH", "TMPDIR", "TZ", "USER"}
)
_PASSED = _WINDOWS if sys.platform == "win32" else _POSIX


def account_path() -> str | None:
    """The PATH Windows gives a new process of this account; None off Windows, or where it
    cannot be read. The one of this process is its client's, or that of a shell which put its
    own programs first, and a script must find the same programs whoever starts it."""

    if sys.platform != "win32":
        return None
    import winreg

    machine = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"
    found = []
    for root, name in (
        (winreg.HKEY_LOCAL_MACHINE, machine),
        (winreg.HKEY_CURRENT_USER, "Environment"),
    ):
        with contextlib.suppress(OSError), winreg.OpenKey(root, name) as key:
            value, _kind = winreg.QueryValueEx(key, "Path")
            found.append(winreg.ExpandEnvironmentStrings(str(value)).strip(os.pathsep))
    return os.pathsep.join(one for one in found if one) or None


def environment(*, cache: str, given: Mapping[str, str] | None = None) -> dict[str, str]:
    """The environment of one run. Python writes no compiled files and looks for them in
    `cache`, an empty folder, not beside the script, so a run leaves nothing there; what it
    prints is UTF-8, as it is read."""

    source = os.environ if given is None else given
    passed = {name: value for name, value in source.items() if name.upper() in _PASSED}
    path = account_path()
    if path is not None:
        passed = {name: value for name, value in passed.items() if name.upper() != "PATH"}
        passed["PATH"] = path
    passed["PYTHONDONTWRITEBYTECODE"] = "1"
    passed["PYTHONPYCACHEPREFIX"] = cache
    passed["PYTHONIOENCODING"] = "utf-8"
    return passed


def run(
    argv: Sequence[str], cwd: str, timeout: float, allowed: Callable[[], bool]
) -> watch_scripts.Run | None:
    """`execute` in the environment every script gets, its program found anew (`started`)."""

    try:
        argv = script_files.started(argv, account_path())
    except script_files.UnfitError as error:
        return watch_scripts.Run(None, "start", str(error))
    with tempfile.TemporaryDirectory(prefix="valkama-check-", ignore_cleanup_errors=True) as cache:
        return execute(argv, cwd, environment(cache=cache), timeout, allowed)


def execute(
    argv: Sequence[str],
    cwd: str,
    env: Mapping[str, str],
    timeout: float,
    allowed: Callable[[], bool],
) -> watch_scripts.Run | None:
    """Run one script to its end, its limit or the moment `allowed` says no; how it went, or
    None when it was stopped because it may not run any longer."""

    if not allowed():
        return None
    tail = bytearray()
    code: int | None = None
    failure: str | None = "timeout"
    try:
        with processes.contained(
            list(argv),
            allow_breakaway=False,
            cwd=cwd,
            env=dict(env),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=processes.NO_WINDOW,
        ) as process:
            reader = threading.Thread(target=_keep, args=(process.stdout, tail), daemon=True)
            reader.start()
            deadline = time.monotonic() + timeout
            while (left := deadline - time.monotonic()) > 0:
                try:
                    code = process.wait(timeout=min(_LOOK_SECONDS, left))
                except subprocess.TimeoutExpired:
                    if not allowed():
                        return None
                else:
                    failure = None
                    break
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        return watch_scripts.Run(None, "start", _said(str(error)))
    # The tree is gone, so the pipe has closed; a reader that lags is not waited for.
    reader.join(timeout=5)
    return watch_scripts.Run(code, failure, _said(bytes(tail).decode("utf-8", "replace")))


def _keep(stream: IO[bytes] | None, tail: bytearray) -> None:
    """Read all a script writes and keep its end."""

    if stream is None:
        return
    with contextlib.suppress(OSError, ValueError), stream:
        while chunk := os.read(stream.fileno(), 65_536):
            tail += chunk
            del tail[: -watch_scripts.OUTPUT_LIMIT]


def _said(output: str) -> str:
    lines = output.replace("\r\n", "\n").strip()
    return watch_scripts.visible(lines)[-watch_scripts.OUTPUT_LIMIT :]


def one_pass(conn: sqlite3.Connection, started_at: str) -> bool:
    """Run every script that is due, one after another; whether one is still waited for. The
    pass is noted only then, so an idle runner changes nothing in the store."""

    for check_id, checks in condition_checks.scripts_due(conn, leases.utc_now()).items():
        if not _beat(conn, started_at):
            return False
        script = watch_scripts.registered(conn, check_id)
        if script is None:
            condition_checks.settle_script(conn, checks, watch_scripts.gone(), 0)
            continue
        with immediate_write(conn):
            begins = watch_scripts.begin(conn, script)
        found = _found(conn, script) if begins else None
        if found is not None:
            condition_checks.settle_script(conn, checks, found, script.every_minutes)
    return _beat(conn, started_at)


def _beat(conn: sqlite3.Connection, started_at: str) -> bool:
    if not watch_scripts.runner(conn).wanted:
        return False
    with immediate_write(conn):
        watch_scripts.passed(conn, os.getpid(), started_at)
    return True


def _found(conn: sqlite3.Connection, script: watch_scripts.Registered) -> conditions.Answer | None:
    """What the script says now, or None when it was stopped because it may run no longer."""

    unfit = _unfit(script)
    if unfit is not None:
        return unfit
    ran = run(
        script.argv,
        script.cwd,
        script.timeout_seconds,
        lambda: watch_scripts.allowed(conn) and watch_scripts.named(conn, script.check_id),
    )
    if ran is None:
        return None
    return _unfit(script) or watch_scripts.answer(ran, script.timeout_seconds)


def _unfit(script: watch_scripts.Registered) -> conditions.Answer | None:
    """Why the script as the disk holds it is not to be run, or None."""

    try:
        changed = script_files.changed(script.files)
    except OSError as error:
        return watch_scripts.unstarted(f"its files cannot be read: {error}")
    if not changed and not os.path.isdir(script.cwd):
        changed = [script.cwd]
    return watch_scripts.altered(changed) if changed else None


def _superseded(current: Callable[[], str | None] | None) -> bool:
    """Whether the launcher names another release than the one this process runs."""

    if current is None:
        return False
    named = current()
    return named is not None and os.path.realpath(named) != str(launcher.source_script())


def serve(*, pause: Callable[[float], None] = time.sleep) -> int:
    """Pass over the store while a condition waits for a script; the exit code. A second runner
    of the same store leaves at once, and one another release replaced starts that one's."""

    current = launcher.pinned_source_reader()
    started_at = utc.seconds(utc.now())
    failed = 0
    with store_lock.listener_lease(store.db_path(), role="watch-runner") as held:
        if not held:
            _tell("another process runs the scripts of this store already")
            return 0
        while not (replaced := _superseded(current)):
            try:
                with contextlib.closing(store.connect()) as conn:
                    if not one_pass(conn, started_at):
                        break
                failed = 0
            except (sqlite3.Error, OSError, RuntimeError, ValueError) as error:
                # A busy store, one of another build during an install, a write refused:
                # nothing more runs in this pass, and the next one starts anew.
                _tell(f"this pass stopped: {error}")
                failed += 1
                if failed >= MOST_FAILED:
                    break
            pause(PASS_SECONDS)
        _leave()
    if replaced:
        # The lease is free by now, so the runner of the new release takes it.
        try:
            launcher.start_watch_runner(own_command.directory())
        except (launcher.LauncherError, OSError) as error:
            _tell(f"the runner of the new release did not start: {error}")
    return 1 if failed >= MOST_FAILED else 0


def _leave() -> None:
    """Take the heartbeat away, so whoever wants a runner next does not wait for this one."""

    with (
        contextlib.suppress(sqlite3.Error, OSError, RuntimeError),
        contextlib.closing(store.connect()) as conn,
        immediate_write(conn),
    ):
        watch_scripts.left(conn, os.getpid())


def _tell(line: str) -> None:
    # A runner the maintenance starts has no console, and so no stderr.
    if sys.stderr is not None:
        sys.stderr.write(f"valkama watch-runner: {line}\n")
        sys.stderr.flush()
