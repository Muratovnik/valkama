"""`valkama hook claude launch-check`: refuse a launch whose worker could not take its task.

A worker reads its whole brief before its claim is refused, so a launch on work that waits
for the owner, is closed or is held by another session costs all of that for nothing. This
`PreToolUse` hook on the Agent tool asks, before the launch, whether the session may take
the tasks the packet hands over (`planning.launchable`, which is the claim itself), and
denies the launch with the claim's reason. It writes nothing and changes no call. Whatever
it cannot read or decide lets the launch go.

Which tasks a packet hands over. A packet names numbers for reference far more often than
to hand them over, so not every number counts:

1. A line `Valkama: MAIN-1, MAIN-2`, or `Valkama: none`, in the prompt or else in a
   packet file the prompt names, says it outright, and nothing else is read.
2. Without one, a number counts where packets hand tasks over: in the launch's
   description, in a sentence of the prompt that says to take or claim, at the start of a
   numbered point of the prompt or of a packet file, and in a packet file's title.
   A goal or stage found this way is the context of the work, not its task.

The second way asks no new habit of whoever launches, and it can be wrong: the refusal says
how the line settles it.
"""

from __future__ import annotations

import os
import re

TYPE_CHECKING = False
if TYPE_CHECKING:
    import sqlite3
    from collections.abc import Iterable, Iterator

#: The hook event the command line names; Claude Code's own is `PreToolUse`.
EVENT = "launch-check"
HOOK_EVENT = "PreToolUse"
#: The most packet files read, and the most of each: a packet, not a document it cites.
MOST_FILES = 6
MOST_FILE_BYTES = 128 * 1024
#: The most tasks asked about, and the most refusals named.
MOST_TASKS = 20
MOST_NAMED = 4
MOST_REASON = 300

#: `planning.model.HUMAN_ID_SHAPE` between fences, held equal by a test: the planning
#: modules load only for a packet that names a task. Backticks fence nothing here, unlike
#: in `planning.mentions`: a packet often writes its task as code.
_NUMBER = r"[A-Z][A-Z0-9]{1,7}-[1-9][0-9]{0,8}"
_REFERENCE = re.compile(rf"(?<![\w\\/@.-]){_NUMBER}(?![\w@-]|[.\\/][^\W_])")
_LINE = re.compile(r"(?im)^[ \t]*(?:[-*>][ \t]+)?[*_`]*valkama[*_`]*[ \t]*:[*_` \t]*(.*)$")
_LISTED = re.compile(rf"{_NUMBER}(?:[*_`]*(?:[ \t]*,[ \t]*|[ \t]+)[*_`]*{_NUMBER})*(?![\w-])")
_NONE = re.compile(r"(?i)(?:none|нет)\b")
_SENTENCE = re.compile(r"(?<=[.!?])\s|\n")
#: To take, in the languages packets are written in; `_LEAVE` is to leave alone.
_TAKE = re.compile(r"(?i)\bclaim|\bвозьми|\bвзять|\bбер[иё]")  # noqa: RUF001
_LEAVE = re.compile(r"(?i)\b(?:not|never|don't) claim|\bне (?:бер|брать|возьми|взять)")  # noqa: RUF001
_POINT = re.compile(rf"(?m)^[ \t]*\d{{1,3}}[.)][ \t]+[*_`]*({_NUMBER})(?![\w-])")
#: An absolute path of this machine: a network path could hold the launch up.
_FILE = re.compile(r"(?<![\w/\\:.])(?:[A-Za-z]:[\\/]|/(?!/))[^\s`\"'<>|*?,;()\[\]]+?\.md(?!\w)")


def answer(payload: dict) -> bytes | None:
    """The denial of this launch, or None to let it go."""

    arguments = payload.get("tool_input")
    session = payload.get("session_id")
    if not isinstance(arguments, dict) or not isinstance(session, str) or not session:
        return None
    prompt, label = arguments.get("prompt"), arguments.get("description")
    if not isinstance(prompt, str):
        return None
    tasks, said = handed_over(prompt, label if isinstance(label, str) else "")
    if not tasks:
        return None
    refused = _refused(tasks[:MOST_TASKS], session, said=said)
    if not refused:
        return None
    from . import light_json

    return light_json.dumps(
        {
            "hookSpecificOutput": {
                "hookEventName": HOOK_EVENT,
                "permissionDecision": "deny",
                "permissionDecisionReason": _reason(refused, said=said),
            }
        }
    ).encode("ascii")


def handed_over(prompt: str, label: str) -> tuple[list[str], bool]:
    """The tasks a packet hands over, in order, and whether a line of it says so outright."""

    listed = _listed(prompt)
    if listed is not None:
        return listed, True
    files = list(_files(prompt))
    for text in files:
        listed = _listed(text)
        if listed is not None:
            return listed, True
    found = [*_REFERENCE.findall(label), *_asked_for(prompt), *_POINT.findall(prompt)]
    for text in files:
        title = text.lstrip("\ufeff \t\r\n").split("\n", 1)[0]
        if title.startswith("#"):
            found += _REFERENCE.findall(title)
        found += _POINT.findall(text)
    return list(dict.fromkeys(found)), False


def _listed(text: str) -> list[str] | None:
    """The tasks of the packet's own line, none for one that says so; None without a line.

    `Valkama:` also opens lines of prose, such as a checkout's path or a rule. Only one
    that goes on with a number or with `none` is the line.
    """

    for found in _LINE.finditer(text):
        listed = _LISTED.match(found[1])
        if listed is not None:
            return list(dict.fromkeys(re.findall(_NUMBER, listed[0])))
        if _NONE.match(found[1]):
            return []
    return None


def _asked_for(prompt: str) -> Iterator[str]:
    for sentence in _SENTENCE.split(prompt):
        if _TAKE.search(sentence) and not _LEAVE.search(sentence):
            yield from _REFERENCE.findall(sentence)


def _files(prompt: str) -> Iterator[str]:
    """The texts of the packet files the prompt names, each cut to `MOST_FILE_BYTES`."""

    for path in list(dict.fromkeys(_FILE.findall(prompt)))[:MOST_FILES]:
        try:
            if os.path.isfile(path):
                with open(path, "rb") as handle:
                    yield handle.read(MOST_FILE_BYTES).decode("utf-8", "replace")
        except OSError:
            continue


def _refused(tasks: Iterable[str], session: str, *, said: bool) -> list[str]:
    """What the claim says of each task the session could not take."""

    from . import notify

    path = notify.settings()[0]
    conn = notify.connect(path) if path is not None else None
    if conn is None:
        return []  # no store to ask, or not this build's: the launch goes
    import _sqlite3

    from ..planning import launchable

    conn.row_factory = _sqlite3.Row  # the planning reads take rows by name
    try:
        found = []
        for task in tasks:
            if not _askable(conn, task, said=said):
                continue
            reason = launchable.refusal(conn, task, session)
            if reason is not None:
                found.append(reason)
        return found
    finally:
        conn.close()


def _askable(conn: sqlite3.Connection, task: str, *, said: bool) -> bool:
    """Whether the number is one to ask about: `UTF-8` has the shape and names no item.

    A goal or stage counts only where the packet's line names it as the task.
    """

    key, number = task.split("-")
    row = conn.execute(
        "SELECT i.kind FROM work_items i JOIN planning_spaces p"
        " ON p.planning_space_id = i.planning_space_id WHERE p.key = ? AND i.number = ?",
        (key, int(number)),
    ).fetchone()
    return row is not None and (said or row["kind"] != "container")


def _reason(refused: list[str], *, said: bool) -> str:
    lines = ["Valkama did not start this worker: it could not take the task it is handed."]
    for reason in refused[:MOST_NAMED]:
        # A worker is not launched to take over what another session holds.
        text = reason.partition("; pass force")[0]
        lines.append(f"- {text if len(text) <= MOST_REASON else text[: MOST_REASON - 1] + '…'}")
    if len(refused) > MOST_NAMED:
        lines.append(f"- and {len(refused) - MOST_NAMED} more")
    lines.append("Ask the owner, wait, or take the task out of the packet, then launch again.")
    if not said:
        lines.append(
            "If a number is only a reference, add a line to the prompt with the tasks the"
            " worker takes, `Valkama: MAIN-1, MAIN-2` or `Valkama: none`: only it is checked."
        )
    return "\n".join(lines)
