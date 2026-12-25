"""Run a child process, then decode what it wrote — in that order.

`subprocess.run(..., text=True)` cannot honour clause 3 of the workspace
Unicode contract on Windows, which requires a decode failure to propagate. The
read happens in a reader thread, so a `UnicodeDecodeError` kills that thread
instead of reaching the caller: `communicate()` hands back the stream as `None`
and the exit code arrives intact, so nothing raises and nothing is noticed.
Decoding here, in the caller's own thread, is what makes the failure travel.

The codec is named rather than inherited for the same reason. `text=True`
follows the locale unless `PYTHONUTF8` is set, so one line of code decodes two
different ways depending on how the process was started — strict UTF-8 under
the gate, CP1251 under a plain shell on a Russian Windows.

`errors` is a parameter and not a constant because clause 4 allows a legacy or
lossy boundary when its owner declares it. Strict is the default; a caller that
relaxes it says which peer and why at the call site.
"""

from __future__ import annotations

import contextlib
import functools
import os
import signal
import subprocess
import sys
import threading
import time
import weakref
from collections.abc import Iterator, Mapping, Sequence
from typing import Any, NamedTuple

#: What every child of the server is started with. A listener started at login runs
#: under `pythonw.exe`, which has no console for a child to share, so Windows would open
#: one on the owner's screen for each `git` this module runs. Elsewhere it changes nothing.
NO_WINDOW: int = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class TextResult(NamedTuple):
    """A finished child process whose streams were decoded, not guessed.

    The three field names match `subprocess.CompletedProcess` so a call site
    reads the same after moving here. A named tuple rather than a dataclass:
    `dataclasses` costs the Git commit hook, which runs Git through here after
    every commit an agent makes, a tenth of its time.
    """

    returncode: int
    stdout: str
    stderr: str


def run_text(
    argv: list[str],
    *,
    encoding: str = "utf-8",
    errors: str = "strict",
    timeout: float | None = None,
    stdin: bytes | None = None,
    cwd: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
    check: bool = False,
) -> TextResult:
    """Capture both streams as bytes and decode them with a named codec.

    `stdin`, when given, is written to the child as bytes and then closed.
    """
    completed = subprocess.run(
        argv,
        input=stdin,
        cwd=cwd,
        env=env,
        capture_output=True,
        shell=False,
        check=check,
        timeout=timeout,
        creationflags=NO_WINDOW,
    )
    return TextResult(
        returncode=completed.returncode,
        stdout=completed.stdout.decode(encoding, errors),
        stderr=completed.stderr.decode(encoding, errors),
    )


def pipe_text(
    source: list[str],
    sink: list[str],
    *,
    stdin: bytes = b"",
    timeout: float | None = None,
) -> tuple[TextResult, TextResult]:
    """Run `source | sink` and return how each ended, the source's stdout left empty.

    What passes between them never enters this process: a repository's patches run to a
    gigabyte, and reading them here held them whole and kept every other thread waiting
    while they were decoded. `timeout` bounds each of the two, and a source its sink
    leaves unread is ended.
    """
    import tempfile

    # Files rather than pipes for the ends nobody drains: a full pipe would stop the source.
    with tempfile.TemporaryFile() as question, tempfile.TemporaryFile() as complaint:
        question.write(stdin)
        question.seek(0)
        with subprocess.Popen(
            source,
            stdin=question,
            stdout=subprocess.PIPE,
            stderr=complaint,
            creationflags=NO_WINDOW,
        ) as first:
            try:
                second = subprocess.run(
                    sink,
                    stdin=first.stdout,
                    capture_output=True,
                    check=False,
                    timeout=timeout,
                    creationflags=NO_WINDOW,
                )
                if first.stdout is not None:
                    first.stdout.close()
                first.wait(timeout)
            except BaseException:
                first.kill()
                raise
        complaint.seek(0)
        return (
            TextResult(first.returncode, "", complaint.read().decode("utf-8", "replace")),
            TextResult(
                second.returncode,
                second.stdout.decode("utf-8", "replace"),
                second.stderr.decode("utf-8", "replace"),
            ),
        )


def start_detached(
    argv: list[str],
    *,
    cwd: str | os.PathLike[str],
    env: Mapping[str, str] | None = None,
) -> int:
    """Start a process that outlives this one, with no window and no inherited pipes.

    A thread stays with the handle until the child ends, so a long-lived caller keeps
    no finished child behind and nothing here ever makes that caller wait.
    """

    process = start_detached_process(argv, cwd=cwd, env=env)
    threading.Thread(target=process.wait, daemon=True).start()
    return process.pid


def start_detached_process(
    argv: list[str],
    *,
    cwd: str | os.PathLike[str],
    env: Mapping[str, str] | None = None,
) -> subprocess.Popen[bytes]:
    """`start_detached`, for a caller that watches whether the child is still alive."""

    return start_outside_job(
        argv,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
        shell=False,
        cwd=cwd,
        env=env,
        creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
    )


def start_outside_job(
    argv: list[str], *, creationflags: int, **options: Any
) -> subprocess.Popen[bytes]:
    """Start a process that does not end with the job this one runs in.

    An agent client may hold its children in a Job Object that the system ends with
    the client, and whatever those children start is in that job too, the desktop app
    opened from the tray included. A job that does not allow breakaway refuses the
    start; the process then starts inside it, as everything else there does. Outside
    a job, and off Windows, this is `subprocess.Popen`.
    """

    if sys.platform == "win32":
        with contextlib.suppress(PermissionError):
            return subprocess.Popen(
                argv, creationflags=creationflags | _CREATE_BREAKAWAY_FROM_JOB, **options
            )
    return subprocess.Popen(argv, creationflags=creationflags, **options)


_CREATE_SUSPENDED = 0x00000004
_CREATE_BREAKAWAY_FROM_JOB = 0x01000000
_PROCESS_TERMINATE = 0x0001
_PROCESS_SET_QUOTA = 0x0100
_PROCESS_SUSPEND_RESUME = 0x0800
_JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x00000800
_JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
_JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION = 1
_JOB_OBJECT_BASIC_PROCESS_ID_LIST = 3
_JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
_SNAPSHOT_PROCESSES = 0x00000002
_SYNCHRONIZE = 0x00100000
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
_ERROR_INVALID_PARAMETER = 87
_ERROR_MORE_DATA = 234
#: How often a stop reads whether its job has emptied.
_JOB_POLL_SECONDS = 0.02


@functools.cache
def _kernel32() -> Any:
    """kernel32 with the signatures this module calls it by, bound once. Windows only."""

    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle, dword, boolean, pointer = (
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.BOOL,
        ctypes.c_void_p,
    )
    signatures: dict[str, tuple[tuple[Any, ...], Any]] = {
        "CreateJobObjectW": ((pointer, wintypes.LPCWSTR), handle),
        "SetInformationJobObject": ((handle, ctypes.c_int, pointer, dword), boolean),
        "QueryInformationJobObject": ((handle, ctypes.c_int, pointer, dword, pointer), boolean),
        "AssignProcessToJobObject": ((handle, handle), boolean),
        "TerminateJobObject": ((handle, wintypes.UINT), boolean),
        "IsProcessInJob": ((handle, handle, pointer), boolean),
        "WaitForSingleObject": ((handle, dword), dword),
        "OpenProcess": ((dword, boolean, dword), handle),
        "TerminateProcess": ((handle, wintypes.UINT), boolean),
        "CloseHandle": ((handle,), boolean),
        "CreateToolhelp32Snapshot": ((dword, dword), handle),
        "Process32FirstW": ((handle, pointer), boolean),
        "Process32NextW": ((handle, pointer), boolean),
    }
    for name, (arguments, result) in signatures.items():
        function = getattr(kernel32, name)
        function.argtypes, function.restype = arguments, result
    return kernel32


def _windows_error(call: str) -> OSError:
    import ctypes

    code = ctypes.get_last_error()
    return OSError(code, f"{call} failed: {ctypes.FormatError(code).strip()}")


def machine_started() -> float | None:
    """When this machine last started, in seconds since the epoch, its sleep counted as time it
    ran; None where the system is not asked, and nothing may be taken for ended by it."""

    if sys.platform == "win32":
        import ctypes

        ticks = ctypes.WinDLL("kernel32").GetTickCount64
        ticks.restype = ctypes.c_ulonglong
        return time.time() - ticks() / 1000
    if sys.platform == "linux":
        return time.time() - time.clock_gettime(time.CLOCK_BOOTTIME)
    return None


def process_table() -> dict[int, tuple[int, str]]:
    """Every process as `{pid: (parent pid, executable name)}`, from one Toolhelp snapshot.

    Windows only. A parent number outlives its process and may since name another.
    No stop reads it: a tree this module stops is the Job Object it was started in.
    It stays for the readers that ask which program started theirs.
    """

    import ctypes
    from ctypes import wintypes

    class ProcessEntry(ctypes.Structure):
        # PROCESSENTRY32W, field for field.
        _fields_ = (
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", wintypes.LONG),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        )

    kernel32 = _kernel32()
    handle = kernel32.CreateToolhelp32Snapshot(_SNAPSHOT_PROCESSES, 0)
    if handle is None or handle == wintypes.HANDLE(-1).value:
        raise OSError(ctypes.get_last_error(), "process snapshot refused")
    table: dict[int, tuple[int, str]] = {}
    try:
        entry = ProcessEntry(dwSize=ctypes.sizeof(ProcessEntry))
        more = kernel32.Process32FirstW(handle, ctypes.addressof(entry))
        while more:
            table[int(entry.th32ProcessID)] = (int(entry.th32ParentProcessID), entry.szExeFile)
            more = kernel32.Process32NextW(handle, ctypes.addressof(entry))
    finally:
        kernel32.CloseHandle(handle)
    return table


class _Job:
    """A Windows Job Object: a tree of processes the system keeps, whatever their numbers.

    A process started in the job takes its descendants into it, and a member holds
    the job by its process, never by a number, so nothing that takes a number over
    is a member. Since Windows 8 a job nests inside the one its process already runs
    in, as the server does inside its client's.

    With `kill_on_close` the members end when the one handle here closes, which the
    system does however this process ends. Without it they outlive the handle, and
    the job with them, until `end` ends them. By default the job allows
    breakaway: without that a program that starts a child with
    `CREATE_BREAKAWAY_FROM_JOB` fails with access denied, and such a child is
    outside the job at its own request. The handle is not inheritable, so no child
    can keep the job open.
    """

    def __init__(self, *, kill_on_close: bool, allow_breakaway: bool) -> None:
        import ctypes
        from ctypes import wintypes

        class BasicLimit(ctypes.Structure):
            # JOBOBJECT_BASIC_LIMIT_INFORMATION, field for field.
            _fields_ = (
                ("PerProcessUserTimeLimit", ctypes.c_longlong),
                ("PerJobUserTimeLimit", ctypes.c_longlong),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            )

        class ExtendedLimit(ctypes.Structure):
            # JOBOBJECT_EXTENDED_LIMIT_INFORMATION, with IO_COUNTERS as six counters.
            _fields_ = (
                ("BasicLimitInformation", BasicLimit),
                ("IoInfo", ctypes.c_ulonglong * 6),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            )

        class Accounting(ctypes.Structure):
            # JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, field for field.
            _fields_ = (
                ("TotalUserTime", ctypes.c_longlong),
                ("TotalKernelTime", ctypes.c_longlong),
                ("ThisPeriodTotalUserTime", ctypes.c_longlong),
                ("ThisPeriodTotalKernelTime", ctypes.c_longlong),
                ("TotalPageFaultCount", wintypes.DWORD),
                ("TotalProcesses", wintypes.DWORD),
                ("ActiveProcesses", wintypes.DWORD),
                ("TotalTerminatedProcesses", wintypes.DWORD),
            )

        self._accounting = Accounting
        self._kernel32 = kernel32 = _kernel32()
        self._ntdll = ctypes.WinDLL("ntdll")
        self._ntdll.NtResumeProcess.argtypes = (wintypes.HANDLE,)
        self._ntdll.NtResumeProcess.restype = ctypes.c_long
        self._handle = kernel32.CreateJobObjectW(None, None)
        if not self._handle:
            raise _windows_error("CreateJobObjectW")
        flags = _JOB_OBJECT_LIMIT_BREAKAWAY_OK if allow_breakaway else 0
        if kill_on_close:
            flags |= _JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        limits = ExtendedLimit(BasicLimitInformation=BasicLimit(LimitFlags=flags))
        if not kernel32.SetInformationJobObject(
            self._handle,
            _JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
            ctypes.byref(limits),
            ctypes.sizeof(limits),
        ):
            error = _windows_error("SetInformationJobObject")
            self.close()
            raise error

    def take(self, pid: int) -> None:
        """Put a process started suspended into the job, then let it run.

        On a failure the process is ended, still suspended, before the error is
        raised: it has run nothing, so nothing it would start is left behind.
        """

        kernel32 = self._kernel32
        rights = _PROCESS_SET_QUOTA | _PROCESS_TERMINATE | _PROCESS_SUSPEND_RESUME
        process = kernel32.OpenProcess(rights, False, pid)
        if not process:
            raise _windows_error(f"OpenProcess({pid})")
        try:
            if not kernel32.AssignProcessToJobObject(self._handle, process):
                error = _windows_error(f"AssignProcessToJobObject({pid})")
                kernel32.TerminateProcess(process, 1)
                raise error
            status = self._ntdll.NtResumeProcess(process)
            if status != 0:
                kernel32.TerminateProcess(process, 1)
                raise OSError(status, f"NtResumeProcess({pid}) failed: 0x{status & 0xFFFFFFFF:08X}")
        finally:
            kernel32.CloseHandle(process)

    def end(self, seconds: float) -> bool:
        """End every member, those of a job nested in this one included; whether all ended.

        True when each member held before the stop is seen to end within `seconds`
        and the job then counts no active process. Each is held by a handle that
        `IsProcessInJob` confirms is a member, so a number another process took over
        is never waited on. The job's count alone falls before a member's end can be
        waited on, while its handles and files may still be open. A member that
        joins between the hold and the stop is ended with the rest and waited on
        by the count only. Raises `OSError` when the job refuses the stop.
        """

        kernel32 = self._kernel32
        if not self._handle:
            raise OSError("the job is closed")
        held, seen = self._members()
        try:
            if not kernel32.TerminateJobObject(self._handle, 1):
                raise _windows_error("TerminateJobObject")
            deadline = time.monotonic() + seconds
            for process in held:
                remaining = max(0, int((deadline - time.monotonic()) * 1000))
                if kernel32.WaitForSingleObject(process, remaining) != 0:
                    return False
            return seen and self._emptied(deadline)
        finally:
            for process in held:
                kernel32.CloseHandle(process)

    def _members(self) -> tuple[list[int], bool]:
        """A handle to each member now, and whether every one listed could be held."""

        import ctypes
        from ctypes import wintypes

        kernel32 = self._kernel32
        size = 64
        while True:

            class ProcessList(ctypes.Structure):
                # JOBOBJECT_BASIC_PROCESS_ID_LIST with room for `size` numbers.
                _fields_ = (
                    ("NumberOfAssignedProcesses", wintypes.DWORD),
                    ("NumberOfProcessIdsInList", wintypes.DWORD),
                    ("ProcessIdList", ctypes.c_size_t * size),
                )

            listed = ProcessList()
            read = kernel32.QueryInformationJobObject(
                self._handle,
                _JOB_OBJECT_BASIC_PROCESS_ID_LIST,
                ctypes.byref(listed),
                ctypes.sizeof(listed),
                None,
            )
            if read and listed.NumberOfProcessIdsInList >= listed.NumberOfAssignedProcesses:
                break
            if not read and ctypes.get_last_error() != _ERROR_MORE_DATA:
                return [], False
            size = max(size * 2, int(listed.NumberOfAssignedProcesses) + 16)
        held: list[int] = []
        seen = True
        rights = _SYNCHRONIZE | _PROCESS_QUERY_LIMITED_INFORMATION
        for pid in listed.ProcessIdList[: listed.NumberOfProcessIdsInList]:
            process = kernel32.OpenProcess(rights, False, pid)
            if not process:
                # Gone is the one refusal that says the member has ended.
                seen &= ctypes.get_last_error() == _ERROR_INVALID_PARAMETER
                continue
            member = wintypes.BOOL()
            if (
                kernel32.IsProcessInJob(process, self._handle, ctypes.byref(member))
                and member.value
            ):
                held.append(process)
            else:
                # It ended and its number was taken over since the list was read.
                kernel32.CloseHandle(process)
        return held, seen

    def _emptied(self, deadline: float) -> bool:
        """Whether the job counts no active process by `deadline`."""

        import ctypes

        reading = self._accounting()
        while True:
            if not self._kernel32.QueryInformationJobObject(
                self._handle,
                _JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION,
                ctypes.byref(reading),
                ctypes.sizeof(reading),
                None,
            ):
                return False
            if reading.ActiveProcesses == 0:
                return True
            if time.monotonic() >= deadline:
                return False
            time.sleep(_JOB_POLL_SECONDS)

    def close(self) -> None:
        """Close the handle: with `kill_on_close` that ends every member still in the job."""

        if self._handle:
            self._kernel32.CloseHandle(self._handle)
            self._handle = None


class TreeProcess(subprocess.Popen[bytes]):
    """`subprocess.Popen` whose whole tree `stop_process_tree` can end. On Windows only.

    On Windows the child starts suspended and runs only once it is in a Job Object
    of its own, so nothing it starts can leave the tree unseen, and it is ended
    before the error is raised when the job cannot take it. Without
    `kill_on_close` the tree outlives this process as a plain child does: only a
    stop ends it. Elsewhere it is `Popen` as given; a POSIX caller that wants its
    tree stopped starts it in a session of its own (`start_new_session=True`).
    """

    def __init__(
        self,
        argv: Sequence[str],
        *,
        kill_on_close: bool = False,
        allow_breakaway: bool = True,
        **options: Any,
    ) -> None:
        self.job: _Job | None = None
        if sys.platform != "win32":
            super().__init__(argv, **options)
            return
        job = _Job(kill_on_close=kill_on_close, allow_breakaway=allow_breakaway)
        flags = int(options.pop("creationflags", 0)) | _CREATE_SUSPENDED
        try:
            super().__init__(argv, creationflags=flags, **options)
        except BaseException:
            job.close()
            raise
        try:
            job.take(self.pid)
        except BaseException:
            # Still suspended and outside the job: nothing will end it but this.
            with contextlib.suppress(OSError):
                self.kill()
            for stream in (self.stdin, self.stdout, self.stderr):
                if stream is not None:
                    with contextlib.suppress(OSError):
                        stream.close()
            with contextlib.suppress(OSError, subprocess.SubprocessError):
                self.wait(timeout=5)
            job.close()
            raise
        self.job = job
        # The handle goes with this object; with `kill_on_close` its close ends the tree.
        weakref.finalize(self, job.close)


@contextlib.contextmanager
def contained(
    argv: list[str], *, allow_breakaway: bool = True, **options: Any
) -> Iterator[subprocess.Popen[bytes]]:
    """Start `argv` as `subprocess.Popen` does, in a tree that ends with this block.

    Whatever the child started and left running is stopped when the block ends,
    and on Windows also when this process dies however it dies, killed from Task
    Manager or by its client included. A child that outlived its caller once kept
    writing into a result directory the next run in it read.

    Windows: the child is a `TreeProcess` whose job kills on close, and only this
    process holds that job's handle. Pass `allow_breakaway=False` to prevent a
    descendant from leaving that job. POSIX: the child gets a session of its own
    and its process group is killed at the block's end; a caller killed with
    `SIGKILL` runs no code, so there the tree outlives it.
    """

    if sys.platform == "win32":
        started = TreeProcess(argv, kill_on_close=True, allow_breakaway=allow_breakaway, **options)
        try:
            yield started
        finally:
            # Closed before the wait: the wait is for a tree the close ends.
            if started.job is not None:
                started.job.close()
            with contextlib.suppress(OSError, subprocess.SubprocessError):
                started.wait(timeout=5)
        return
    # NO_WINDOW is 0 on POSIX; passing it keeps every server child told the same way.
    # A caller's own flags are taken out first, so the keyword is given once.
    flags = int(options.pop("creationflags", NO_WINDOW))
    process = subprocess.Popen(argv, start_new_session=True, creationflags=flags, **options)
    try:
        yield process
    finally:
        # The group outlives its leader while a member runs; its number is the leader's.
        # Once the leader is reaped (the block may have waited for it), that number can
        # be taken by a new process leading a group of its own, and this kill would reach
        # it. The window is the time from that reap to this line, and it is accepted: it
        # needs a reused number inside it, and closing it means holding the number past
        # the reap, which `Popen` does not do.
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGKILL)
        with contextlib.suppress(OSError, subprocess.SubprocessError):
            process.wait(timeout=5)


def stop_process_tree(process: Any, *, wait_timeout: float = 2.0) -> bool:
    """Stop a child and everything it started; say whether the tree was seen to end.

    An agent client spawns its own children, so `terminate()` leaves them
    running with the pipe still open. On Windows the tree is the job of a
    `TreeProcess`: the stop ends every member and True means each was seen to end
    within `wait_timeout` (`_Job.end`). A member is a process, never a number, so a number the
    tree no longer holds is never reached, and what a member left behind when it
    ended is still in the job. A child that broke away at its own request is not.
    On POSIX the tree is the child's process group, which is its own only when the
    child was started in a session of its own (`start_new_session=True`); a child
    left in the caller's group is stopped alone, because killing that group kills
    the caller too, and True means the group is empty.

    A child whose tree is not known here -- a Windows process not started as a
    `TreeProcess`, or a job that refuses the stop -- is terminated alone, and the
    answer is False.

    This lived in three places — the launch runner, the evaluation sandbox and
    the job supervisor — and the copies had already drifted apart. That is the
    cost of a copy, on the path that stops a runaway agent.
    """
    pid = getattr(process, "pid", None)
    if sys.platform == "win32" and pid:
        job = process.job if isinstance(process, TreeProcess) else None
        if job is not None:
            try:
                gone = job.end(wait_timeout)
            except OSError:
                pass  # the child alone, below
            else:
                with contextlib.suppress(OSError, subprocess.SubprocessError):
                    process.wait(timeout=wait_timeout)
                return gone
    elif sys.platform != "win32" and pid:
        # Named rather than implied by the branch above: the process-group API
        # does not exist on Windows, and the platform check is what tells a
        # type checker this line is unreachable there.
        group: int | None = None
        with contextlib.suppress(OSError):
            group = os.getpgid(pid)
        if group is not None and group != os.getpgrp():
            with contextlib.suppress(OSError):
                os.killpg(group, signal.SIGKILL)
            with contextlib.suppress(OSError, subprocess.SubprocessError):
                process.wait(timeout=wait_timeout)
            return _group_ended(group, wait_timeout)
    try:
        process.terminate()
        process.wait(timeout=wait_timeout)
    except Exception:
        with contextlib.suppress(Exception):
            process.kill()
        with contextlib.suppress(Exception):
            process.wait(timeout=wait_timeout)
    return False


def windows_handle(pid: int, *, query: bool = True, synchronize: bool = False) -> int:
    """Open a process for observation. The caller owns the handle and handles access denial."""
    if sys.platform != "win32":
        raise OSError("requires Windows")
    import _winapi

    rights = (_PROCESS_QUERY_LIMITED_INFORMATION if query else 0) | (
        _SYNCHRONIZE if synchronize else 0
    )
    return _winapi.OpenProcess(rights, False, pid)


def posix_running(pid: int) -> bool:
    """Whether this process may still run, without collecting a child's exit status.

    Signal zero still succeeds for an exited child until its parent waits. A Linux
    pid descriptor becomes readable on exit, including for a child of another process.
    On older kernels keep an inaccessible process alive for the purposes of a wait.
    """

    if sys.platform == "linux" and hasattr(os, "pidfd_open"):
        try:
            fd = os.pidfd_open(pid)
        except ProcessLookupError:
            return False
        except OSError:
            pass
        else:
            try:
                import select

                poller = select.poll()
                poller.register(fd, select.POLLIN)
                return not poller.poll(0)
            finally:
                os.close(fd)
    if sys.platform == "linux":
        # An older kernel or sandbox may deny pidfd_open. The command name
        # in /proc can itself contain spaces and closing parentheses.
        with contextlib.suppress(OSError), open(f"/proc/{pid}/stat", "rb") as stat:
            if stat.read().rpartition(b") ")[2].startswith(b"Z "):
                return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    return True


def _group_ended(group: int, seconds: float) -> bool:
    """Whether POSIX process group `group` has no member left within `seconds`."""

    if sys.platform == "win32":  # no process groups there; said for the type checker
        return False
    deadline = time.monotonic() + seconds
    while True:
        try:
            os.killpg(group, 0)  # signal 0 asks; it delivers nothing
        except ProcessLookupError:
            return True
        except OSError:
            pass  # a member this user may not signal still counts
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.02)


__all__ = [
    "TextResult",
    "TreeProcess",
    "contained",
    "posix_running",
    "process_table",
    "run_text",
    "start_detached",
    "start_outside_job",
    "stop_process_tree",
]
