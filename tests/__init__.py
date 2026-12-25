"""Tests for server, mirroring its packages.

Importing this package points `VALKAMA_DB` at a throwaway file. It is not a
convenience: with it absent, a test that forgets to set its own reached the
owner's real store, and once the Planning cutover ran inside `connect()` that
reach became a one-way conversion of 350 real cards — performed again by every
MCP session the client respawned afterwards. The store now refuses to convert
without explicit permission, and this is the other half of that answer: a suite
run must not be able to touch the canonical path at all.

A module that sets `VALKAMA_DB` itself still wins, which is what nineteen of
them already do. This only covers the ones that do not.

`LOCALAPPDATA` moves into the suite's directory for the same reason, and
unconditionally, because every Windows process has one. The project registry is
read from there, and with it the Git directory of every registered project: a
test that raised an MCP loop or `serve` ran the start-up pass, whose `commits`
step takes the commit records waiting there for an hour into its store and
deletes them on the next pass. `tests/isolated.py gates` moved it for the gates
only, and a fixture that set its own covered its own tests only; a targeted run
of any other module reached the owner's registry. A module that sets
`LOCALAPPDATA` itself still wins, since it does so after this has run.

`HOME` and `USERPROFILE` move into an empty home of the suite's own, as
`tests/isolated.py gates` moves them. The owner's settings are read from
`~/.valkama/config.json`: a targeted run on a machine where that file existed took
the owner's switches for its own, so a step the owner had turned on ran beside the
one under test. The Git identity a commit needs comes from the file below.

`GIT_CONFIG_GLOBAL` moves too, to a file of the suite's own that holds only the
caller's identity and the directories it marked safe. `valkama git-hook install`
and `launcher install` write the global Git configuration, and Git commits run the
hooks it names: a targeted run of a module whose test forgot its own file would
write Valkama's hooks into the caller's, and a test's commit made inside an agent's
shell would run the hooks installed there. `tests/isolated.py gates` gives its
children a file of the throwaway profile; this covers every other test process.

`TEMP` moves into that directory too, though only while tests run: whatever a test
leaves there is removed after the last one, and what cannot be removed fails the run
(`tests/temporary_roots.py`).

The global Git file also turns `core.autocrlf` off, which outranks the host's system file.
A hosted Windows runner turns it on there, and then `git archive` and a checkout of
a test's own repository hand back CRLF for the LF the test committed.
"""

from __future__ import annotations

import atexit
import os
import subprocess
import unittest

# It imports nothing that reads a variable moved below.
from tests import temporary_roots

#: The suite's own directory, removed when the interpreter exits. One per run,
#: so a leftover file from a previous run cannot be read as state. One whose process
#: was killed goes at the next run, which `tests/temporary_roots.py` says.
_SUITE = temporary_roots.TemporaryRoot(temporary_roots.SUITE)
_SUITE_ROOT = str(_SUITE.path)
atexit.register(_SUITE.remove_at_exit)

#: The store a test falls back to. Exported because a test that points
#: `VALKAMA_DB` at its own temporary file must hand this back afterwards rather
#: than clearing the variable: a cleared variable resolves to the owner's real
#: path, which the guard below then has to refuse, and a suite whose later
#: modules all refuse proves nothing.
SUITE_STORE = os.path.join(_SUITE_ROOT, "suite.sqlite3")

os.environ["VALKAMA_DB"] = SUITE_STORE
# The half `SUITE_STORE` cannot cover. A cleanup can still be written to clear
# the variable, a module can set it from elsewhere, and the adoption tests
# deliberately go through the default; this is what makes the one path that must
# never be opened refuse rather than convert. Recorded here, before any test can
# redirect the home directory. The isolated runner already moved HOME, so
# preserve the path it recorded in the original profile.
#: The store of the home the process was started with, read before the move below.
PROFILE_STORE = os.path.join(os.path.expanduser("~"), ".valkama", "valkama.sqlite3")
if not os.environ.get("VALKAMA_PROTECTED_STORE"):
    os.environ["VALKAMA_PROTECTED_STORE"] = PROFILE_STORE
#: The home of a test process: empty, as in a new profile.
SUITE_HOME = os.path.join(_SUITE_ROOT, "home")
os.makedirs(SUITE_HOME)
# The default store of that home refuses too: a test that cleared `VALKAMA_DB` would
# otherwise share it, unnoticed, with every other test that did.
os.environ["VALKAMA_TEST_PROFILE_STORE"] = os.path.join(SUITE_HOME, ".valkama", "valkama.sqlite3")

#: The `LOCALAPPDATA` the process was started with, read before the move below,
#: and `None` where there was none. Only for what must find the machine's real
#: places, each of which names it where it is used: the heavy-test lock
#: (`tests/legacy_lock.py`), the clients the live commit check starts and the
#: Release Kit builds the gates hand their wrapper (`tests/isolated.py`).
CALLER_LOCAL_APP_DATA = os.environ.get("LOCALAPPDATA")
#: Where the project registry, and everything else kept under `LOCALAPPDATA`, is
#: read and written in a test process: empty, as in a new profile.
SUITE_LOCAL_APP_DATA = os.path.join(_SUITE_ROOT, "local")
os.makedirs(SUITE_LOCAL_APP_DATA)
os.environ["LOCALAPPDATA"] = SUITE_LOCAL_APP_DATA
#: What of the caller's global Git configuration a test process keeps: who commits,
#: and the repositories it marked safe to work in.
CARRIED_GIT_SETTINGS = ("user.name", "user.email", "safe.directory")
#: What the suite's file sets whatever the host sets: a repository a test makes holds
#: the bytes the test wrote.
SUITE_GIT_SETTINGS = "[core]\n\tautocrlf = false\n"
#: The global Git file every test process reads and writes in place of the caller's.
SUITE_GIT_CONFIG = os.path.join(_SUITE_ROOT, "gitconfig")


def _quoted(value: str) -> str:
    """A value as the Git configuration file format spells it, quoted whole."""

    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _carried_git_settings() -> str:
    """The caller's settings of `CARRIED_GIT_SETTINGS`, as the text of a configuration file.

    Read with one Git call before the move, includes followed, as a commit reads
    them; nothing, when there is no Git or no such setting.
    """

    pattern = "^(" + "|".join(name.replace(".", r"\.") for name in CARRIED_GIT_SETTINGS) + ")$"
    try:
        found = subprocess.run(
            ["git", "config", "--global", "--includes", "-z", "--get-regexp", pattern],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=30,
            check=False,
        )
    except OSError, subprocess.TimeoutExpired:
        return ""
    sections: dict[str, list[str]] = {}
    for item in found.stdout.decode("utf-8", "replace").split("\0"):
        key, separator, value = item.partition("\n")
        if separator:
            section, _, name = key.rpartition(".")
            sections.setdefault(section, []).append(f"\t{name} = {_quoted(value)}\n")
    return "".join(f"[{section}]\n" + "".join(lines) for section, lines in sections.items())


with open(SUITE_GIT_CONFIG, "w", encoding="utf-8", newline="\n") as _file:
    _file.write(_carried_git_settings() + SUITE_GIT_SETTINGS)
os.environ["GIT_CONFIG_GLOBAL"] = SUITE_GIT_CONFIG

#: The variables that name the home directory, as the process was started with them,
#: and `None` for one that was not set. Only for a client the live commit check starts,
#: which must find the logins of whoever runs it.
CALLER_HOME = {name: os.environ.get(name) for name in ("HOME", "USERPROFILE")}
# Moved after the Git settings above are read, since Git finds the caller's file through
# the caller's home.
os.environ.update(dict.fromkeys(CALLER_HOME, SUITE_HOME))
# A test must never put an icon in the tray or reach a real user runtime root.
os.environ["VALKAMA_NO_TRAY"] = "1"
# Nor a toast on the desktop of whoever runs the suite: every process a test starts
# inherits this, and the tests of the executor take it off with the process start
# replaced.
os.environ["VALKAMA_NO_ALERTS"] = "1"


class RunKeyDouble:
    """Stands where the owner's Run key would, for the whole suite.

    No redirected home directory isolates a registry value, and `launcher install`
    and `uninstall` read and rewrite this one. A test that means to exercise the real
    key's calls gives `WindowsRunKey` a stand-in `winreg` instead.
    """

    def __init__(self) -> None:
        self.command: str | None = None

    def read(self) -> str | None:
        return self.command

    def write(self, command: str) -> None:
        self.command = command

    def delete(self) -> None:
        self.command = None


# Imported here, after the variables above, so nothing can reach the real key first.
from server import launcher

launcher.AUTOSTART_STORE = RunKeyDouble()
launcher.WATCH_RUNNER_STORE = RunKeyDouble()

# A test that leaves an SQLite connection, a child process or a file open fails, here
# for every way the suite is run: `tests/parallel.py`, `unittest discover`,
# `tests/affected.py` and one module alone.
from tests import git_environment, resource_leaks

# Before the guard of open resources, whose end-of-run collection then closes what a test
# dropped before the directory is cleared.
temporary_roots.install(_SUITE)
resource_leaks.install()
git_environment.install()


class LoadNoting(unittest.TextTestResult):
    """The result of every unittest run: one that fails says which heavy runs were going.

    A targeted run takes no lease at the heavy-process gate, so it may fail beside
    another checkout's heavy run for that load alone; the line after the failures
    names those runs, or is absent when none goes or the run is under a lease itself.
    """

    def printErrors(self) -> None:  # noqa: N802 -- the name unittest's runner calls
        super().printErrors()
        if not self.wasSuccessful():
            from tests import heavy_gate

            note = heavy_gate.load_note()
            if note is not None:
                self.stream.writeln(note)


# typeshed types the stream of a subclass as the decorator the runner wraps every stream in,
# which is what the runner passes, but declares the attribute to take any stream.
unittest.TextTestRunner.resultclass = LoadNoting  # type: ignore[assignment]

#: The patterns that select every test module: unittest's own default and the one the
#: gates and CI name. A narrower one makes a targeted run.
_WHOLE_SUITE_PATTERNS = (None, "test*.py", "test_*.py")

#: The kind of run the whole suite is at the heavy-process gate, as `.heavy-gate.toml`
#: declares it; `tests/isolated.py` runs its step under the same kind.
WHOLE_SUITE_KIND = "unittest-suite"


def load_tests(
    loader: unittest.TestLoader, standard_tests: unittest.TestSuite, pattern: str | None
) -> unittest.TestSuite:
    """A run of the whole suite holds a lease at the heavy-process gate until it ends.

    unittest calls this for each run that reaches the package itself, such as
    `discover -s . -p "test_*.py"` as the gates and CI spell it, `discover -s tests -t .`
    and `-m unittest tests`, and never for a module or a subpackage named on its own,
    so those targeted runs take no lease; nor does one narrowed by `-p` or `-k`. The
    lease is taken while the suite loads, so a run that waited starts its clock once it
    is in. `tests/heavy_gate.py` says why the gate exists and why a run under a holder
    takes no lease of its own.

    Discovery does not walk a package that has this hook, so the hook walks it, from
    the directory that holds the package, so that its modules keep their `tests.` names.
    """

    from tests import heavy_gate

    if pattern in _WHOLE_SUITE_PATTERNS and not loader.testNamePatterns:
        heavy_gate.hold_until_exit(WHOLE_SUITE_KIND)
    here = os.path.dirname(os.path.abspath(__file__))
    standard_tests.addTests(
        loader.discover(here, pattern or "test_*.py", top_level_dir=os.path.dirname(here))
    )
    return standard_tests
