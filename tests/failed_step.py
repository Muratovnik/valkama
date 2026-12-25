"""What a failed step of a run record says, and the two ways it stops failing a worker's check.

    python tests/run_record.py on-base DIR STEP --base BASE
    python tests/run_record.py withdraw DIR STEP --reason TEXT

`check --handoff BASE` asks a worker for exit 0, and a step can fail for a reason the change has
no part in. Both ways leave the step, its exit code and its log in the record, and `check` names
it each time; neither takes the worker's word, since `check` reads the logs again.

- `on-base` runs the failed part again in a worktree of BASE, made and removed here, and keeps
  that log beside the step's. The step stops failing the check for that BASE when all that fails
  in it fails there with the same words. The names of the tests alone would not do: a new defect
  can stand behind the name of a test that was failing already. Only a run that reports every
  finding it has can say this, so a script that stops at its first failing part, such as
  `npm test`, has no such comparison; nor has `npm run lint`, whose stages word what they find
  each in its own way, `typecheck`, whose output is not read here, or a browser run.
- `withdraw` sets a mistyped command aside with the reason. It takes only a step whose log shows
  that nothing was checked: a program, script, module, option or range that is not there.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Collection, Mapping, Sequence
from pathlib import Path

from tests.step_command import after_interpreter_options, base_name, program_stem, unwrapped

_FAILURE_SUMMARY = re.compile(
    r"^Ran [1-9]\d* tests? in \d+(?:\.\d+)?s"
    r"(?: \(([1-9]\d*) modules, \d+ at a time(?:, \d+ of them passed in an interrupted run)?\))?\n\n"
    r"FAILED \(([^()\n]+)\)\s*\Z",
    re.MULTILINE,
)
_FAILED_LINES = ("FAIL: ", "ERROR: ")
#: What ends a traceback in the log of the suite: a rule, or a line the runners add.
_BLOCK_END = re.compile(r"[=-]{70}$|skipped: |heavy runs were going as this run ended")
_TAG = re.compile(r"  \[(tests(?:\.\w+)+)\]$")
_TEST = re.compile(r"\((tests(?:\.\w+)+)\)(?: \(.*\))?$")
_MISSING_MODULE = re.compile(r"^ModuleNotFoundError: No module named '([^']+)'", re.MULTILINE)

#: The first line a command says when it stopped at its own words, by its exit code. The first,
#: since a check that ran can print any of these about something else.
_NOTHING_RAN = {
    1: re.compile(
        r"npm error Missing script: .+"
        r"|git diff [^\n]*: fatal: (?:ambiguous argument|bad revision|Invalid revision range).+"
        r"|\S.*: No module named \S+$"
    ),
    2: re.compile(
        r"\S.*: can't open file .+\[Errno 2\].*"
        r"|error: (?:unexpected argument|unrecognized subcommand|the following required) .+"
    ),
    64: re.compile(r"heavy-gate: expected a COMMAND after --$"),
    127: re.compile(r"could not start .+|heavy-gate: cannot find the program .+"),
}
_USAGE_ERROR = re.compile(r"\S.*: error: .+")

#: The tools that report all they find in one pass, by the exit code that says they found something.
_ONE_PASS = {"mypy": 1, "ruff": 1, "vulture": 3, "lint-imports": 1, "typos": 2}
_ONE_PASS_SCRIPTS = {"lint:dead": 1, "check:ui-system": 1}
#: What the gate adds to a log before the command, and what a tool counts besides its findings.
_WAITED = re.compile(
    r"heavy-gate: (?:waiting for room|admitted) |took the earlier branches' heavy-test lock "
)
_COUNTED = re.compile(r"Analyzed \d+ files")


def module_of(unit: str) -> str | None:
    """The test module a test id is in: `tests.test_x` of `tests.test_x.Case.test_y`."""

    parts = unit.split(".")
    for index, part in enumerate(parts):
        if index and part.startswith("test_"):
            return ".".join(parts[: index + 1])
    return None


def failed_modules(log: str, argv: Sequence[str], selected: int | None) -> set[str]:
    """The modules of every failure and error a finished unittest or parallel run counted, none
    when its log does not account for each. `selected` is how many modules it was to run."""

    summary = _FAILURE_SUMMARY.search(log)
    if not summary:
        return set()
    if summary[1]:
        if selected is not None and summary[1] != str(selected):
            return set()
    elif any(base_name(arg) == "parallel.py" for arg in argv) or re.search(
        r"^--- .+: its output ---$", log, re.MULTILINE
    ):
        # A worker's own final summary can survive a truncated parallel run.
        return set()
    counts: dict[str, int] = {}
    for item in summary[2].split(", "):
        key, _, value = item.partition("=")
        if key not in {"failures", "errors", "skipped", "expected failures"} or key in counts:
            return set()
        if not re.fullmatch(r"[1-9]\d{0,8}", value):
            return set()
        counts[key] = int(value)
    modules: set[str] = set()
    for line in log.splitlines():
        if not line.startswith(_FAILED_LINES):
            continue
        if summary[1]:
            # parallel.py repeats each worker's output before its own tagged headings.
            match = _TAG.search(line)
            if not match:
                continue
            if "(its process)" in line:
                return set()
        else:
            match = _TEST.search(line)
        if not match or not (module := module_of(match[1])):
            return set()
        modules.add(module)
        key = "failures" if line.startswith("FAIL: ") else "errors"
        counts[key] = counts.get(key, 0) - 1
    return set() if counts.get("failures") or counts.get("errors") else modules


def _blocks(log: str) -> dict[str, set[str]]:
    """What each failed test of a finished run said, by its heading; one test may fail twice."""

    summary = _FAILURE_SUMMARY.search(log)
    tagged = bool(summary and summary[1])
    found: dict[str, set[str]] = {}
    lines = log.splitlines()
    for index, line in enumerate(lines):
        if not line.startswith(_FAILED_LINES) or (tagged and not _TAG.search(line)):
            continue
        body = []
        for said in lines[index + 2 :]:
            if _BLOCK_END.match(said):
                break
            body.append(said)
        found.setdefault(_TAG.sub("", line), set()).add("\n".join(body).strip())
    return found


def nothing_checked(argv: Sequence[str], code: object, log: str) -> str | None:
    """The line that shows a command stopped at its own words, None once it checked anything."""

    lines = [line for line in log.splitlines() if line.strip() and not _WAITED.match(line)]
    if not lines or not isinstance(code, int):
        return None
    pattern = _NOTHING_RAN.get(code)
    if pattern is not None and pattern.match(lines[0]):
        # An interpreter that finds no module says that and nothing more.
        return lines[0] if len(lines) == 1 or ": No module named " not in lines[0] else None
    # A tool of Python's own parser exits 2 on words it does not know, and the gate 64.
    if code in (2, 64) and lines[0].startswith("usage: ") and _USAGE_ERROR.match(lines[-1]):
        return lines[-1]
    # unittest makes a failed test of a module it was given and cannot find.
    named = {word.replace("\\", "/").removesuffix(".py").replace("/", ".") for word in argv}
    summary = _FAILURE_SUMMARY.search(log)
    if code != 1 or not summary or not re.fullmatch(r"errors=[1-9]\d*", summary[2].split(", ")[0]):
        return None
    blocks = _blocks(log)
    count = sum(len(texts) for texts in blocks.values())
    missing = [
        match[1].replace("\\", "/").replace("/", ".")
        for heading, texts in blocks.items()
        for text in texts
        if "(unittest.loader._FailedTest." in heading and (match := _MISSING_MODULE.search(text))
    ]
    if count != len(missing) or summary[2].split(", ")[0] != f"errors={count}":
        return None
    if all(any(word == name or word.startswith(name + ".") for word in named) for name in missing):
        return f"no module named {', '.join(sorted(missing))}"
    return None


def withdrawn(entry: Mapping[str, object], logs: Path) -> str | None:
    """Why a step is set aside, None for one that stands, a marked one that did check among them."""

    mark = entry.get("withdrawn")
    if not isinstance(mark, dict) or not str(mark.get("reason") or "").strip():
        return None
    why = nothing_checked(_argv(entry), entry.get("exit"), _text(logs, entry.get("log")))
    return None if why is None else f"{str(mark['reason']).strip()}; nothing was checked: {why}"


def _argv(entry: Mapping[str, object]) -> list[str]:
    found = entry.get("argv")
    return unwrapped([str(word) for word in found]).argv if isinstance(found, list) else []


def _text(logs: Path, name: object) -> str:
    try:
        found = (logs / str(name or "")).read_bytes()
    except OSError:
        return ""
    return found.decode("utf-8", errors="replace").replace("\r\n", "\n")


def _plain(text: str, tree: str) -> str:
    """`text` without what differs between two runs of one failure: where the checkout and the
    temporary directories are, addresses, and the numbers of lines a change moved."""

    text = re.sub(r"[\\/]+", "/", text)
    root = re.sub(r"[\\/]+", "/", tree).rstrip("/")
    text = re.sub(re.escape(root) + r"(?=[/'\":\s]|$)", "<tree>", text, flags=re.IGNORECASE)
    text = re.sub(r"valkama-parallel-\w{8}/module-temp/", "", text)
    text = re.sub(r"vk-suite-\w{8}/t/", "", text)
    text = re.sub(r"(/(?:Temp|tmp)/(?:[\w.]+-)*(?:tmp)?)[a-z0-9_]{8}(?=[/'\"\s]|$)", r"\1*", text)
    text = re.sub(r"\b0x[0-9A-Fa-f]{6,}\b", "0x*", text)
    text = re.sub(r"(File \"[^\"\n]+\"), line \d+", r"\1", text)
    return "\n".join(
        line.rstrip() for line in text.split("\n") if not re.fullmatch(r"[\s~^]+", line)
    )


def _findings(log: str, tree: str) -> str:
    log = re.sub(r" \(checked \d+ source files\)", "", log)
    lines = [line for line in log.splitlines() if line.strip()]
    lines = [line for line in lines if not _WAITED.match(line) and not _COUNTED.match(line)]
    return _plain("\n".join(lines), tree)


def _one_pass(argv: Sequence[str]) -> int | None:
    """The exit code of a tool that found something, for one that reports all of it at once."""

    program = program_stem(argv[0]) if argv else ""
    if program.startswith("python"):
        words = after_interpreter_options(argv[1:])
        return _ONE_PASS.get(words[1]) if words[:1] == ["-m"] and len(words) > 1 else None
    if program == "npm":
        return _ONE_PASS_SCRIPTS.get(argv[2]) if argv[1:2] == ["run"] and len(argv) == 3 else None
    return _ONE_PASS.get(program)


def differs_from_base(
    entry: Mapping[str, object], logs: Path, tree: str, tested: bool
) -> tuple[str | None, str]:
    """Why a failure of a step is not known to be the base's, None when it is, and what fails.

    `tested` says the step is a unittest run, compared test by test, and not a tool's.
    """

    base = entry.get("on_base")
    if not isinstance(base, dict):
        return "it was not run on the base", ""
    then, now = _text(logs, base.get("log")), _text(logs, entry.get("log"))
    before = str(base.get("worktree") or "")
    if not before:
        return "the run on the base does not say where it ran", ""
    if not tested:
        found = _one_pass(_argv(entry))
        if found is None or entry.get("exit") != found or base.get("exit") != found:
            return "one of the two runs did not end with findings", ""
        mine = _findings(now, tree)
        if not mine or mine != _findings(then, before):
            return "it does not say the same on the base", ""
        return None, "with the same findings"
    argv = [str(word) for word in base.get("argv") or []]
    if not failed_modules(now, _argv(entry), None) or not failed_modules(then, argv, None):
        return "one of the two logs does not account for every failure", ""
    here, there = _blocks(now), _blocks(then)
    if other := sorted(
        heading for heading in here if not re.match(r"(?:FAIL|ERROR): test", heading)
    ):
        return f"{other[0]} stopped tests that no run says anything of", ""
    for heading, texts in sorted(here.items()):
        if heading not in there:
            return f"{heading} does not fail on the base", ""
        known = {_plain(text, before) for text in there[heading]}
        if any(not text or _plain(text, tree) not in known for text in texts):
            return f"{heading} fails on the base with other words", ""
    return None, ", ".join(sorted(heading.partition(" (")[0] for heading in here))


def _step(path: Path, name: str, tree: Path) -> tuple[dict | None, str]:
    """The failed step of that name in a record of `tree` as it is now, or None and why not."""

    from tests import run_record

    record, why = run_record._describing(path, tree, copies=True)
    if record is None:
        return None, why
    entry = next((entry for entry in record["steps"] if entry["name"] == name), None)
    if entry is None:
        return None, f"{path} has no step {name}"
    if entry["exit"] in (0, None):
        return None, f"step {name} did not fail: exit={entry['exit']}"
    return {**entry, "worktree": run_record.worktree_of(record, entry)}, ""


def _mark(path: Path, name: str, key: str, value: Mapping[str, object]) -> None:
    """Add `key` to one step of the record at `path`, as it is once no run is writing it."""

    from tests import run_record

    with run_record._locked(path.parent / run_record.LOCK):
        record = json.loads(path.read_text(encoding="utf-8"))
        next(entry for entry in record["steps"] if entry["name"] == name)[key] = dict(value)
        text = json.dumps(record, indent=2) + "\n"
        path.write_text(text, encoding="utf-8", newline="\n")


def withdraw(path: Path, name: str, reason: str, tree: Path) -> tuple[int, str]:
    """Set a mistyped command of the record at `path` aside, or say why it stands."""

    from tests import run_record

    entry, why = _step(path, name, tree)
    if entry is None:
        return run_record.REFUSED, f"refused: {why}"
    if not reason.strip():
        return run_record.REFUSED, "refused: give the reason, which stays in the record"
    mark = {"reason": reason.strip(), "at": run_record.now()}
    said = withdrawn({**entry, "withdrawn": mark}, path.parent / "logs")
    if said is None:
        return run_record.REFUSED, (
            f"refused: nothing in the log of {name} shows that it stopped at its own words, so"
            " its failure stands; compare it with on-base, or fix it and run it again"
        )
    _mark(path, name, "withdrawn", mark)
    return run_record.PASSED, f"withdrawn: {name} exit={entry['exit']} ({said})"


def _base_command(entry: Mapping[str, object], modules: Collection[str]) -> list[str]:
    """What to run on the base: the failed test modules, or the tool's command as it was."""

    argv = _argv(entry)
    if not modules:
        return argv
    words = after_interpreter_options(argv[1:])
    options = argv[1 : len(argv) - len(words)] if words[:1] == ["-m"] else []
    return [argv[0], *options, "-m", "unittest", *sorted(modules)]


def on_base(
    path: Path, name: str, base: str, tree: Path, environment: Mapping[str, str]
) -> tuple[int, str]:
    """Run what failed in a step on `base` and keep both outcomes in the record at `path`."""

    from server import git_worktrees
    from tests import isolated, record_chain, run_record, unit_environment, worktree

    def refused(why: str) -> tuple[int, str]:
        return run_record.REFUSED, f"refused: {why}"

    entry, why = _step(path, name, tree)
    if entry is None:
        return refused(why)
    logs = path.parent / "logs"
    argv = _argv(entry)
    if typed := nothing_checked(argv, entry["exit"], _text(logs, entry["log"])):
        return refused(f"step {name} checked nothing ({typed}): withdraw it")
    try:
        commit = record_chain.base_commit(str(tree), base)
    except record_chain.ReachRefusedError as error:
        return refused(str(error))
    # A step of a snapshot ran elsewhere, and its log names files there.
    ran_in = str(entry["worktree"])
    placement = record_chain.place(entry, ran_in, logs)
    tested = placement.kind == record_chain.UNITS
    modules: set[str] = set()
    if tested:
        selected = None if placement.units is None else len(placement.units)
        modules = failed_modules(_text(logs, entry["log"]), argv, selected)
        if not modules:
            return refused(f"the log of {name} does not account for every failure in it")
        if entry.get("unit_mode") != unit_environment.mode(environment):
            return refused(f"{name} ran under other Python settings than this command")
        for module in sorted(modules):
            source = f"{commit}:{module.replace('.', '/')}.py"
            if git_worktrees.git_text(str(tree), "cat-file", "-e", source).returncode:
                return refused(f"{module} is not on {base}, so its failure is the change's")
    elif _one_pass(argv) is None:
        return refused(
            f"{name} may stop before it reports all it has, so a failure of it on the base"
            " would not say that nothing else fails here"
        )
    root = git_worktrees.canonical(ran_in)
    where = os.path.relpath(git_worktrees.canonical(str(entry["cwd"])), root)
    main = worktree.main_checkout(tree)
    place = main / "tmp" / "worktrees" / f"on-base-{commit[:9]}-{os.getpid()}"
    command = _base_command(entry, modules)
    log = logs / f"{name}.on-base.log"
    try:
        worktree.add(main, place, branch=None, detach=True, commit=commit)
    except worktree.RefusalError as error:
        return refused(str(error))
    try:
        started = run_record.now("microseconds")
        code = isolated._run_step(isolated.Run(name, command, place / where), log, environment)
        proof = {
            "commit": commit,
            "worktree": str(place),
            "argv": command,
            "log": log.name,
            "exit": code,
            "started": started,
            "finished": run_record.now("microseconds"),
        }
    finally:
        try:
            worktree.remove(main, place, discard_tmp=True)
        except worktree.RefusalError as error:
            run_record._say(f"left in place: {error}")
    _mark(path, name, "on_base", proof)
    why_not, what = differs_from_base({**entry, "on_base": proof}, logs, ran_in, tested)
    if why_not is not None:
        return run_record.FAILED, f"{name} exit={entry['exit']} stands: {why_not} ({log})"
    return run_record.PASSED, f"{name} fails the same way on {commit}: {what} ({log})"
