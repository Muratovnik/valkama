"""From one transcript record to what the clock reads: a step, with no text in it.

Claude Code and Codex write different records, and the clock (`usage_clock`) reads only
these steps, so a client's format ends here. A step carries ids, times and counters, each id
as `usage_sources.kept_id` keeps it: whatever holds a step's ids, the run's state included,
holds a short plain token or a stand-in, never a record's text.
The one exception is `packet`, a first message's text for the collector to read a number
from; it goes no further than that.

A Claude transcript, as measured:

- `timestamp` is when the record was written, UTC with milliseconds. A resume writes
  earlier records again under their old time and uuid, so time alone does not move
  forward. Record types without a `timestamp` (`last-prompt`, `mode`, `custom-title` and
  the like) are bookkeeping and say nothing about time.
- A file a session was forked into starts with records of the session it came from,
  each naming that session in `sessionId`. They belong to that session and are skipped.
  A fork's folder may also hold copies of that session's subagent files, every record
  naming the session it came from, while its own folder still holds the originals: a
  subagent file's records of another session are skipped the same way. A subagent's
  own records name the session that ran it, which is the folder it is found in and the
  session its hooks report, the one its archived copy is filed under.
- `user` is a person's prompt, an input of another kind (`origin.kind`:
  `task-notification`, `peer`, `coordinator`), or the result of a tool call.
- A tool call's result names a background command it started in `toolUseResult`
  (`backgroundTaskId`, or a monitor's `taskId`). A subagent's transcript writes no
  `toolUseResult` for such a result, and the command's id is only in the result's text,
  as `with ID: <id>` near its start, or, for a command moved to the background while it
  ran, as `(ID: <id>)` in a line starting `Command` that follows whatever the command
  printed.
- A `TaskStop` call's result names the task it stopped as `task_id`, beside `task_type`:
  in `toolUseResult`, or, where there is none, in the result's text, a JSON object.
- `queue-operation` with `enqueue` says a notice arrived, which is when a background
  command ended, and the `user` record with its text may come later. Its `<tool-use-id>`
  or `<task-id>` says which command, a `<status>` that it is the last notice about it, and
  `<status>stopped</status>` that the command was stopped rather than finished, as a
  resume reports one its client's exit ended. A subagent's transcript has no
  `queue-operation`: the notice arrives as an `attachment` of type `queued_command` whose
  `prompt` is the notice's text. A main transcript writes that attachment too, beside
  the enqueue and with its timestamp.
- `system` with `subtype: api_error` is a failed request about to be retried. Other
  subtypes (`stop_hook_summary`, `compact_boundary`) are bookkeeping inside a turn.
- `api-request*` and `attachment` records take a third of the bytes and carry nothing the
  clock needs, so `worth_parsing` skips them without parsing, all but two kinds of
  attachment: `queued_command` (above), and `credential_org`, whose `organizationUuid`
  names the organization the requests after it are made for. The client writes one
  before a request whenever the organization differs from the last one written, so the
  latest one is the organization from there on, and before the first one it is unknown.
- Every record names the client it was written by in `entrypoint`, and an `assistant`
  record the effort its request ran with: `perTurnEffort` when the turn overrode the
  session's, else `effort` (an override that is no effort word counts as none). It names
  the adviser the request had configured in `advisorModel`, and only when there was one.

A Codex rollout: every record has `timestamp` and `payload`. `task_started` and
`task_complete` bound a turn, `token_usage_record` holds one response's usage under its
`response_id`, and an older rollout has only `token_count` events, repeated when nothing
changed. Input there includes the cache, so it is made non-overlapping here. Its first
record, `session_meta`, names the account that created the thread (`creator_account_id`)
and the client (`originator`); a `turn_context` opens each turn with its `effort`.
A thread forked from another (`forked_from_id`) may start with that thread's history,
written at once as the fork was made: its `token_count` events are the other thread's
requests, counted there, and are skipped. The copy ends at the first turn started after
the thread was made, which the time in both ids tells. `subagent_history_start_ordinal`
does not part them: Codex moves it past the thread's own turns when it rewrites the file.

Codex has rewritten whole rollouts, forked or not, under one time, so the records of turns
that ran for minutes carry the same `timestamp`. What a turn's records say in their
`payload` is still true: its id, of version 7, begins with when it was made, and its end has
its `duration_ms`. Where the two put a turn's start or end more than `REWRITTEN_SECONDS`
after the stamp, their time is taken (`_codex_time`), and the records between them stand at
the last time known. Such an end is `told`: how the turn's time was divided is lost.

What a record puts into the model's context is a step's `sources` (`usage_sources`): its class,
subject, part and characters. A record that is no step, such as an attachment the clock skips
unparsed, hands its sources to the next step, so a step carries those of the records before
it, then its own. They change nothing the clock reads. So does a reply's `edits`, what the
request it answers asked the API to drop from its context, which the `api-request` record
before it names.

What a record says about the conditions work runs under is a step's `settings`: only the
names it speaks of, each a column of `usage_segments`, a value of None saying that the
record knows there is none. A record that says nothing of a name leaves it as it was.

What a step says for the timeline (`usage_timeline`), and nothing of it is text (K4):

- each call it opens is a `Call` (`tools`, in the order of `calls`): the tool as
  `usage_sources` names it, and for a Claude `Bash` or `PowerShell` call or a Codex shell
  call the command's class and program (`usage_commands`);
- its `marks` are what it and the records before it report with a time of their own.
  A `Hook` is a hook record. A Claude hook that ran writes an attachment when
  it ends (`hook_success`, `hook_cancelled`, `hook_non_blocking_error`): its event, the part
  of its name after `:` (the matcher, usually a tool), the `toolUseID` of the call it ran
  for, `durationMs`, `timedOut` and its `command`, of which only the program is kept. Its
  output (`content`, `stdout`, `stderr`) is not read. The parser skips these records
  unparsed, so `claude_hook` takes the fields from the line, the way `worth_parsing` tells
  a record's kind. Codex writes no hook's duration;
- a `Ran` is a Codex turn's `item_completed` record of a command (`CommandExecution`, its
  argv) or an MCP call (`McpToolCall`), with its own start and end, inside the call that
  runs it;
- a `Compaction`: a Claude `compact_boundary` is `[t - compactMetadata.durationMs, t]`, and
  a Codex `ContextCompaction` runs from `started_at_ms` to `completed_at_ms`;
- a `Spawned` is a Codex turn's `item_completed` record of a child thread it started
  (`SubAgentActivity` of kind `started`): the id of the call that started it, which is the
  item's own, and the child's thread.

A record that is no step hands these to the next step, as it does its sources. What the
last records of a chunk hand over waits in the run's state for the next chunk's first step
(`saved_marks`), so where a chunk ends changes no step's marks.

A keep-warm wake is a hook's message that starts with the literal `keepwarm:` (`WAKE_PREFIX`),
and the record that hands it to the model is a step with `wake` set. Each client hands it over
in its own shape, as measured on Claude Code 2.1.330 and codex-cli 0.171.0:

- a Claude main session's Stop hook with `asyncRewake` that exits 2: a `user` record of origin
  `task-notification` whose text says `Stop hook blocking error from command "<hook>": ` and
  then the message, and the `queue-operation` that enqueued it;
- a Claude Stop or SubagentStop hook that answers `block`: a `user` record with `isMeta` whose
  text is `Stop hook feedback:` and the message on the next line;
- a Codex Stop hook that answers `block`: a user `message` whose text is the message inside
  `<hook_prompt ...>`.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from typing import NamedTuple, cast

from .. import utc
from ..executions.drivers.claude_transcript import ENDS_TURN
from ..hooks import place
from ..hooks.normalize import AGENT_TOOLS
from . import usage_commands, usage_limits
from .journal_values import (
    _journal_timestamp,
    _token_delta,
    claude_request,
    codex_cumulative,
)
from .usage_prices import SEARCH_USD, prompt_tokens, request_cost
from .usage_sources import (
    Source,
    SourceMemo,
    _own,
    attachment_sources,
    claude_reply,
    claude_user,
    codex_compacted,
    codex_item,
    codex_meta,
    codex_tool,
    kept_id,
    subject,
    tool_subject,
)

#: What a step is.
PROMPT = "prompt"
NOTICE = "notice"
PEER = "peer"
REPLY = "reply"
RESULT = "result"
FAILURE = "failure"
NOTIFIED = "notified"
SERVICE = "service"
#: A record that only says what the work after it runs under (`Step.settings`).
SETTING = "setting"

#: The settings a record may speak of, each named as its `usage_segments` column.
ORGANIZATION = "organization"
ENVIRONMENT = "environment"
EFFORT = "effort"
ADVISOR_MODEL = "advisor_model"

#: What a tool call waits for: a script, a person, or a subagent.
SCRIPT = "script"
ASKING = "asking"
AGENT = "agent"

_ASKING_TOOLS = frozenset({"AskUserQuestion", "ExitPlanMode", "request_user_input"})
_AGENT_TOOLS = AGENT_TOOLS | {"wait_agent"}
#: A Codex turn started by a person, typed now or queued before.
_CONTINUE = "resume_interrupted_task"
_PERSON_TRIGGERS = frozenset({None, "composer", "queue", _CONTINUE})
#: A Codex reviewer thread's turn, which a turn of its parent started.
_REVIEW_TRIGGER = "guardian_review"
_TOOL_USE_ID = re.compile(r"<tool-use-id>([^<]{1,128})</tool-use-id>")
_TASK_ID = re.compile(r"<task-id>([^<]{1,128})</task-id>")
#: The id of a background command in the text of the result that started it.
_STARTED_ID = re.compile(r"with ID: ([A-Za-z0-9_-]{1,128})")
#: How far into a result's text that id can sit.
_STARTED_HEAD = 512
#: The id of a command moved to the background as it ran. Its line can sit anywhere in the
#: text, after what the command printed, so it is told by starting a line: a file or a
#: search a result shows writes its own prefix or quotes before such words.
_MOVED_ID = re.compile(
    r"^Command [^\n]{0,80}?moved to the background \(ID: ([A-Za-z0-9_-]{1,128})\)", re.M
)
_MOVED = "moved to the background (ID: "
#: What a TaskStop result's text starts with, a JSON object, as the client writes it.
_STOPPED_TEXT = '{"message":'
#: A task id as kept: a short plain token.
_TASK_WORD = re.compile(r"[A-Za-z0-9_-]{1,128}")
_NOTICE = "<task-notification"
#: The status of a notice whose task was stopped rather than finished (see the module).
_LOST = "<status>stopped</status>"
#: How far into a record its `attachment` key can sit, past its two ids.
ATTACHMENT_HEAD = 160
#: How far into an attachment record the type of a kind read can sit.
_ATTACHMENT_TYPE_HEAD = 512
#: The kinds of attachment read (see the module), as their type is written.
_READ_ATTACHMENTS = (b'"type":"credential_org"', b'"type":"queued_command"')
#: An organization or account id, kept as it is: the one account identifier stored.
_ACCOUNT_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
#: An effort as the clients name one: a short word.
_EFFORT = re.compile(r"[A-Za-z0-9_-]{1,32}")
#: A transcript a client in WSL wrote, reached through its distribution's share.
_WSL_SHARE = re.compile(r"[\\/]{2}wsl(?:\.localhost|\$)[\\/]([^\\/]*)", re.I)
#: A distribution's name as kept: a short plain token.
_DISTRIBUTION = re.compile(r"[A-Za-z0-9._-]{1,64}")
#: A model id as kept: a short plain token.
_MODEL_ID = re.compile(r"[A-Za-z0-9._:-]{1,128}")
#: A client's version as a record names it: numbers with dots and an optional tag.
_VERSION = re.compile(r"[0-9]{1,6}(?:\.[0-9]{1,6}){1,3}(?:[-+][A-Za-z0-9.]{1,32})?")
#: What a rollout's memo holds of the history its thread was forked with (`_copied`).
COPY = "copy"
#: How long after its first record a forked rollout's copied history is stamped, at most:
#: Codex writes it in one go, and a request of its own takes longer to answer.
COPY_SECONDS = 2.0
#: What a rollout's memo holds of the turn being read: when its id was made, and the time
#: no record after it is before, where the stamps are not to be believed (`_codex_time`).
TURN = "turn"
_TURN_ENDS = ("task_complete", "turn_aborted")
#: How much later than its record's stamp a turn's own time must be to replace it. A record
#: is written within milliseconds of what it tells.
REWRITTEN_SECONDS = 5.0
#: The start of a version 7 UUID: its time, in milliseconds.
_ID_TIME = re.compile(r"([0-9a-f]{8}-[0-9a-f]{4})-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}")
#: The class a launch description declares in front of a colon.
_LAUNCH_CLASS = re.compile(r"([A-Za-z][A-Za-z0-9_-]{0,31}):")
#: What a keep-warm wake's message starts with, as the hooks that send one write it.
WAKE_PREFIX = "keepwarm:"
#: The three shapes a hook's message reaches the model in (see the module), each up to the
#: message's first character.
_WAKE = re.compile(
    r"\A(?:"
    r"<task-notification>.*?hook blocking error from command[^\n]*?\": "
    r"|Stop hook feedback:\r?\n(?:- \[[^\]\n]*\]: )?"
    r"|<hook_prompt\b[^>]*>"
    r")" + re.escape(WAKE_PREFIX),
    re.S,
)
#: How far into a record's text a wake's message can start.
_WAKE_HEAD = 4096
#: The tools whose `input.command` is a shell command.
_SHELL_TOOLS = frozenset({"Bash", "PowerShell"})
#: Codex function calls that ran a shell command before `CommandExecution` items said it.
_CODEX_SHELL_CALLS = frozenset({"shell", "shell_command", "exec_command", "local_shell"})
#: The tool a Codex `CommandExecution` is, as the client names the tool that runs a command.
CODEX_COMMAND = "exec_command"
#: A hook attachment with a duration (see the module), up to the kind's end.
HOOK_KEY = b'"attachment":{"type":"hook_'
#: The kinds of hook record with a duration, after `HOOK_KEY`.
_HOOK_KIND = re.compile(rb'(?:success|cancelled|non_blocking_error)"')
_RECORD_END = b',"type":"attachment"'
_DURATION = re.compile(rb'"durationMs":(\d{1,12})')
_DURATION_KEY = b'"durationMs":'
_COMMAND_KEY = b'"command":"'
_TIMESTAMP_KEY = b'"timestamp":"'
#: A record's fields after its attachment, in the order the client writes them.
_RECORD_TAIL = re.compile(
    rb',"type":"attachment","uuid":"[^"\\]{0,64}","timestamp":"([^"\\]{1,40})"'
)
_STRING_END = re.compile(rb'"[^"\\]{0,256}"')
#: A hook record's first fields, in the order the client writes them.
_HOOK_HEAD = re.compile(
    rb'(success|cancelled|non_blocking_error)","hookName":"([^"\\]{0,256})'
    rb'","toolUseID":"([A-Za-z0-9_-]{0,128})","hookEvent":"([^"\\]{0,64})"'
)
_CALL_ID = re.compile(rb"[A-Za-z0-9_-]{1,128}")
_DECODER = json.JSONDecoder()
#: Each hook command's program by a hash of its bytes (`_hook_program`), and how many are kept.
_HOOK_PROGRAMS: dict[int, str | None] = {}
_HOOK_NAMES: dict[tuple[bytes | None, bytes | None], tuple[str | None, str | None]] = {}
_MOST_HOOK_PROGRAMS = 1024


class Call(NamedTuple):
    """What a tool call is, for the timeline: no word of its input (see the module).

    The timeline's records are named tuples of plain values: a step's are made by the
    thousand, and the collector does not have to look through them for cycles.
    """

    tool: str | None
    command_class: str | None = None
    program: str | None = None


class Ran(NamedTuple):
    """A call its record reports whole, from its start to its end: a Codex command or MCP call."""

    ident: str
    call: Call
    start: float
    end: float


class Compaction(NamedTuple):
    """The context compacted from `start` to `end`."""

    start: float
    end: float


class Spawned(NamedTuple):
    """A child thread a call started: the call's id and the child's thread."""

    call: str
    thread: str


class Hook(NamedTuple):
    """One hook that ran, from the record written when it ended (see the module)."""

    #: When it ended, and how long it ran.
    at: float
    milliseconds: int
    event: str | None
    matcher: str | None
    program: str | None
    timed_out: bool
    #: The id of the call it ran for, as the record names it; a hook of no call names an id
    #: no call has.
    call: str | None


@dataclass(slots=True)
class Part:
    """What one model did for one request."""

    model: str
    tokens: dict[str, int]
    cost: float | None
    #: A sub-inference on the side, which does not change the agent's own model.
    advisor: bool = False
    #: The context its model last read, where `tokens` adds up several iterations of one
    #: request, each reading the context again; None where `tokens` says it.
    context: int | None = None

    @property
    def key(self) -> str:
        """Which part of its request this is, from one record to the next.

        The executor's part is its model, as it always was; an advisor's is marked as one,
        since an advisor may run the executor's own model and the two must not meet.
        """

        return f"advisor:{self.model}" if self.advisor else self.model


@dataclass(slots=True)
class Step:
    """One record, as the clock reads it."""

    at: float
    kind: str
    request: str | None = None
    #: The client's own id of the request, where its record carries one.
    request_id: str | None = None
    parts: list[Part] = field(default_factory=list)
    #: Tool calls this record opens: id and what each waits for.
    calls: dict[str, str] = field(default_factory=dict)
    ends_turn: bool = False
    synthetic: bool = False
    #: Tool calls this record answers.
    closed: tuple[str, ...] = ()
    #: A call answered at once that goes on in the background: its id, and the kind and
    #: task id the notice will name.
    background: dict[str, dict[str, object]] = field(default_factory=dict)
    #: Subagents a finished call ran, for the question whether they keep a transcript.
    agents: tuple[str, ...] = ()
    #: The ids a notice names, and whether it is the last one about them. A TaskStop
    #: call's result names the task it stopped the same way, as the last word about it.
    links: tuple[str, ...] = ()
    final: bool = False
    #: Whether a notice says its task was stopped rather than finished (see the module).
    lost: bool = False
    packet: str | None = None
    #: What this record says the work runs under, by column name (see the module).
    settings: dict[str, str | None] = field(default_factory=dict)
    #: Whether this record hands the model a keep-warm wake (see the module).
    wake: bool = False
    #: Whether this record starts a turn the agent that started the run may have started:
    #: a Claude coordinator's message, and a Codex turn an agent started, a reviewer
    #: thread's (`guardian_review`) or one whose client names nobody (see `_codex_event`).
    by_parent: bool = False
    #: What this record, and the records before it that are no step, put into the model's
    #: context (see the module).
    sources: tuple[Source, ...] = ()
    #: What each call this record opens is, one for each of `calls` in its order (see the
    #: module).
    tools: tuple[Call, ...] = ()
    #: The hooks, whole calls and compactions this record and the records before it that
    #: are no step report, in order (see the module).
    marks: tuple[Hook | Ran | Compaction | Spawned, ...] = ()
    #: The kinds of context edit the request a reply answers asked for, as its
    #: `context_management.edits` name them without their date (`clear_thinking`).
    edits: tuple[str, ...] = ()
    #: The version of the client that wrote this record, where it names one: a Claude
    #: record's `version`, a Codex thread's `cli_version`. A short label, None otherwise.
    version: str | None = None
    #: Whether this end of a turn has its time from how long the turn says it ran, not from
    #: its record's stamp (see the module).
    told: bool = False
    #: The executor's model comes from this reply and may first appear in a later record.
    model_from_reply: bool = False


def _take_marks(step: Step, memo: SourceMemo) -> None:
    """Hand a step what the records before it that are no step said for the timeline.

    Called only when there is something to hand: most steps have none.
    """

    step.marks = (*cast("list[Hook | Ran | Compaction | Spawned]", memo.marks), *step.marks)
    memo.marks = []


def saved_marks(marks: Sequence[object]) -> list[list[object]]:
    """Marks no step took yet, as JSON for the run's state (`restored_marks`)."""

    saved: list[list[object]] = []
    for mark in marks:
        if isinstance(mark, Hook):
            saved.append(["hook", *mark])
        elif isinstance(mark, Ran):
            saved.append(["ran", mark.ident, *mark.call, mark.start, mark.end])
        elif isinstance(mark, Compaction):
            saved.append(["compaction", *mark])
        elif isinstance(mark, Spawned):
            saved.append(["spawned", *mark])
    return saved


def restored_marks(saved: object) -> list[object]:
    """The marks `saved_marks` kept; none for anything else."""

    marks: list[object] = []
    for entry in saved if isinstance(saved, list) else []:
        kind, values = entry[0], entry[1:]
        if kind == "hook" and len(values) == len(Hook._fields):
            marks.append(Hook(*values))
        elif kind == "ran" and len(values) == 6:
            ident, tool, klass, program, start, end = values
            marks.append(Ran(ident, Call(tool, klass, program), start, end))
        elif kind == "compaction" and len(values) == 2:
            marks.append(Compaction(*values))
        elif kind == "spawned" and len(values) == 2:
            marks.append(Spawned(*values))
    return marks


def claude_hook(line: bytes, own: bytes, start: int | None = None) -> Hook | None:
    """A Claude hook record told from its line, or None for any other line (see the module).

    Inside a JSON string a quote is escaped, so a key written plainly is the record's own:
    the fields are found by their keys, its command decoded alone, and its output never
    read. `own` is the session the transcript belongs to, as `usage_sources.unparsed` takes it,
    and `start` where `HOOK_KEY` is in the line when the caller found it.
    """

    if start is None:
        start = line.find(HOOK_KEY, 0, ATTACHMENT_HEAD)
        if start < 0:
            return None
    kind_at = start + len(HOOK_KEY)
    head = _HOOK_HEAD.match(line, kind_at)
    if head is not None:
        kind_end = head.end(1)
    else:
        kind = _HOOK_KIND.match(line, kind_at)
        if kind is None:
            return None
        kind_end = kind.end() - 1
    end = line.rfind(_RECORD_END)
    if end < kind_end or not _own(line, own):
        return None
    duration_at = line.rfind(_DURATION_KEY, kind_end, end)
    duration = _DURATION.match(line, duration_at) if duration_at >= 0 else None
    if duration is None:
        return None
    tail = _RECORD_TAIL.match(line, end)
    stamp = tail.group(1) if tail is not None else _field(line, _TIMESTAMP_KEY, end, len(line))
    if stamp is None:
        return None
    try:
        moment = utc.as_utc(utc.parse(stamp.decode("ascii"))).timestamp()
    except ValueError, UnicodeDecodeError:
        return None
    if head is not None:
        pair = cast("tuple[bytes, bytes]", head.group(2, 4))
        names = _HOOK_NAMES.get(pair) or _hook_names(*pair)
        ident = head.group(3)
        call = ident.decode("ascii") if ident else None
    else:
        names = _hook_names(
            _field(line, b'"hookName":"', kind_end, end),
            _field(line, b'"hookEvent":"', kind_end, end),
        )
        found = _field(line, b'"toolUseID":"', kind_end, end)
        call = found.decode("ascii") if found is not None and _CALL_ID.fullmatch(found) else None
    return Hook(
        moment,
        int(duration.group(1)),
        names[0],
        names[1],
        _hook_program(line, kind_end, duration_at, end),
        # Only a cancelled hook says it timed out.
        line[kind_at] == _CANCELLED and line.find(b'"timedOut":true', duration_at, end) >= 0,
        call,
    )


_CANCELLED = ord("c")


def _hook_names(name: bytes | None, event: bytes | None) -> tuple[str | None, str | None]:
    """A hook's event and matcher (the part of its name after `:`), as subjects.

    A session's hooks are a few names repeated, so each pair is read once.
    """

    key = (name, event)
    found = _HOOK_NAMES.get(key)
    if found is None:
        text = name.decode("utf-8", "replace") if name is not None else ""
        matcher = text.partition(":")[2] if ":" in text else None
        decoded = event.decode("utf-8", "replace") if event is not None else None
        if len(_HOOK_NAMES) >= _MOST_HOOK_PROGRAMS:
            _HOOK_NAMES.clear()
        found = _HOOK_NAMES[key] = (subject(decoded), subject(matcher))
    return found


def _hook_program(line: bytes, start: int, duration_at: int, end: int) -> str | None:
    """The program of a hook record's command, decoded and read only the first time.

    A session runs the same few hooks thousands of times, so the program is remembered by a
    hash of the command's bytes: the cache holds numbers and program names, no text.
    """

    command_at = line.rfind(_COMMAND_KEY, start, end)
    if command_at < 0:
        return None
    opened = command_at + len(_COMMAND_KEY) - 1
    key = hash(line[opened : duration_at if duration_at > opened else end])
    if key in _HOOK_PROGRAMS:
        return _HOOK_PROGRAMS[key]
    try:
        command, _end = _DECODER.raw_decode(line[opened:end].decode("utf-8", "replace"))
    except ValueError, RecursionError:
        command = None
    if len(_HOOK_PROGRAMS) >= _MOST_HOOK_PROGRAMS:
        _HOOK_PROGRAMS.clear()
    found = _HOOK_PROGRAMS[key] = usage_commands.program(command)
    return found


def _field(line: bytes, key: bytes, start: int, end: int) -> bytes | None:
    """A short string field's bytes with no escape in them, found by its key, or None."""

    at = line.find(key, start, end)
    if at < 0:
        return None
    value = _STRING_END.match(line, at + len(key) - 1)
    return value.group()[1:-1] if value else None


def is_wake(text: str) -> bool:
    """Whether a record's text hands the model a keep-warm wake, in any shape (see the module)."""

    return _WAKE.match(text[:_WAKE_HEAD]) is not None


def worth_parsing(line: bytes) -> bool:
    """False for a record the clock never reads, told without parsing it.

    Inside a JSON string a quote is escaped, so `"attachment":{` this early can only be
    the record's own key, and `"type":"credential_org"` or `"type":"queued_command"` in an
    attachment record its type.
    """

    if line.startswith(b'{"type":"api-request'):
        return False
    if b'"attachment":{' not in line[:ATTACHMENT_HEAD]:
        return True
    head = line[:_ATTACHMENT_TYPE_HEAD]
    return any(kind in head for kind in _READ_ATTACHMENTS)


def environment(surface: str | None, transcript: str) -> str | None:
    """A segment's `environment`: how the client ran and, under WSL, in which distribution.

    `surface` is one of the `place.OPENED_IN` kinds a transcript can tell (`ide`,
    `terminal`, `app`, `headless`) and `transcript` the path its client reported. Unknown
    is None, whatever the path says, and so is a distribution whose name is no short
    plain token.
    """

    if not surface:
        return None
    share = _WSL_SHARE.match(transcript)
    if share is None:
        return surface
    distribution = _word(share.group(1), _DISTRIBUTION)
    return f"{surface}@wsl:{distribution}" if distribution else None


def launch_class(description: object) -> str | None:
    """The class a subagent's launch description declares as `<class>: ...`, or None."""

    if not isinstance(description, str):
        return None
    declared = _LAUNCH_CLASS.match(description.strip())
    return declared.group(1) if declared else None


def _word(value: object, pattern: re.Pattern[str]) -> str | None:
    return value if isinstance(value, str) and pattern.fullmatch(value) else None


def _number(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _put(tokens: dict[str, int], kind: str, value: object) -> None:
    number = _number(value)
    if number is not None:
        tokens[kind] = number


def _claude_tokens(usage: Mapping[str, object]) -> dict[str, int]:
    """One usage object as non-overlapping kinds. A counter it lacks stays absent."""

    tokens: dict[str, int] = {}
    _put(tokens, "input", usage.get("input_tokens"))
    _put(tokens, "cached_read", usage.get("cache_read_input_tokens"))
    split = usage.get("cache_creation")
    if isinstance(split, Mapping):
        _put(tokens, "cache_write_5m", split.get("ephemeral_5m_input_tokens"))
        _put(tokens, "cache_write_1h", split.get("ephemeral_1h_input_tokens"))
    else:
        _put(tokens, "cache_write_5m", usage.get("cache_creation_input_tokens"))
    _put(tokens, "output", usage.get("output_tokens"))
    details = usage.get("output_tokens_details")
    if isinstance(details, Mapping):
        _put(tokens, "reasoning", details.get("thinking_tokens"))
    return tokens


def _claude_parts(model: str, usage: Mapping[str, object], at: float) -> list[Part]:
    """The executor's usage and each advisor call's, which the top level leaves out.

    A request that ran several iterations is priced per iteration, since its prompt
    length is what a price tier reads. Its top level adds up the iterations, except that
    the split of its writes is only the first one's, so the writes are added up here.
    Advisor calls are one part per model: a request's parts are matched record to record by
    `Part.key`, and two calls to one adviser would read as one call that shrank.
    """

    geo = usage.get("inference_geo")
    speed = usage.get("speed")
    geo_name = geo if isinstance(geo, str) else None
    speed_name = speed if isinstance(speed, str) else None
    server_tools = usage.get("server_tool_use")
    searches = (
        _number(server_tools.get("web_search_requests"))
        if isinstance(server_tools, Mapping)
        else None
    )
    tokens = _claude_tokens(usage)
    listed = usage.get("iterations")
    iterations = (
        [item for item in listed if isinstance(item, Mapping)] if isinstance(listed, list) else []
    )
    own = [item for item in iterations if item.get("type") == "message"]
    cost: float | None
    context: int | None = None
    if len(own) > 1:
        context = prompt_tokens(_claude_tokens(own[-1]))
        for kind in ("cache_write_5m", "cache_write_1h"):
            tokens[kind] = sum(_claude_tokens(item).get(kind, 0) for item in own)
        costs = [
            request_cost(model, _claude_tokens(item), at=at, geo=geo_name, speed=speed_name)
            for item in own
        ]
        cost = None if None in costs else sum(value for value in costs if value is not None)
        if cost is not None:
            cost += (searches or 0) * SEARCH_USD
    else:
        cost = request_cost(
            model, tokens, at=at, geo=geo_name, speed=speed_name, searches=searches or 0
        )
    advisers: dict[str, Part] = {}
    for item in iterations:
        if item.get("type") == "advisor_message":
            adviser = str(item.get("model") or "")
            spent = _claude_tokens(item)
            price = request_cost(adviser, spent, at=at, geo=geo_name)
            known = advisers.get(adviser)
            if known is None:
                advisers[adviser] = Part(adviser, spent, price, True)
                continue
            for kind, count in spent.items():
                known.tokens[kind] = known.tokens.get(kind, 0) + count
            known.cost = None if known.cost is None or price is None else known.cost + price
    return [Part(model, tokens, cost, context=context), *advisers.values()]


def _links(text: str) -> tuple[str, ...]:
    found = [pattern.search(text) for pattern in (_TOOL_USE_ID, _TASK_ID)]
    return tuple(kept_id(match.group(1)) for match in found if match is not None)


def _claude_text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text":
                return str(block.get("text") or "")
    return ""


def _result_text(content: list) -> str:
    """The text of the first tool result in a record, a string or its first text block."""

    for block in content:
        if isinstance(block, dict) and block.get("type") == "tool_result":
            return _claude_text(block.get("content"))
    return ""


def _notice(at: float, kind: str, text: str) -> Step:
    """A notice's step, whichever record hands it over."""

    return Step(
        at,
        kind,
        links=_links(text),
        final="<status>" in text,
        lost=_LOST in text,
        wake=is_wake(text),
    )


def _text_started(text: str) -> str | None:
    """The id of a background command a result's text alone names (see the module)."""

    if _MOVED in text:
        moved = _MOVED_ID.search(text)
        if moved is not None:
            return moved.group(1)
    started = _STARTED_ID.search(text[:_STARTED_HEAD])
    return started.group(1) if started is not None else None


def _stopped(result: object, text: str) -> str | None:
    """The task a TaskStop call's result says it stopped, or None for any other result."""

    fields = result
    if not isinstance(fields, Mapping) and text.startswith(_STOPPED_TEXT):
        try:
            fields = json.loads(text)
        except ValueError:
            return None
    if not isinstance(fields, Mapping) or "task_type" not in fields:
        return None
    return _word(fields.get("task_id"), _TASK_WORD)


def _claude_result(at: float, row: Mapping[str, object], content: list) -> Step:
    closed = tuple(
        kept_id(block.get("tool_use_id"))
        for block in content
        if isinstance(block, dict) and block.get("type") == "tool_result"
    )
    step = Step(at, RESULT, closed=closed)
    result = row.get("toolUseResult")
    if not closed:
        return step
    text = "" if isinstance(result, Mapping) else _result_text(content)
    stopped = _stopped(result, text)
    if stopped is not None:
        step.links, step.final = (stopped,), True
    elif not isinstance(result, Mapping):
        # A subagent's transcript: the id is in the text alone (see the module).
        task = _text_started(text)
        if task is not None:
            step.background[closed[0]] = {"kind": SCRIPT, "task": task}
    else:
        task = result.get("backgroundTaskId") or (
            result.get("taskId") if "timeoutMs" in result else None
        )
        if task:
            step.background[closed[0]] = {"kind": SCRIPT, "task": kept_id(task)}
        elif result.get("agentId"):
            if result.get("isAsync"):
                step.background[closed[0]] = {"kind": AGENT, "task": kept_id(result["agentId"])}
            else:
                step.agents = (kept_id(result["agentId"]),)
    return step


def _claude_user(at: float, row: Mapping[str, object], content: object) -> Step:
    if isinstance(content, list) and any(
        isinstance(block, dict) and block.get("type") == "tool_result" for block in content
    ):
        return _claude_result(at, row, content)
    text = _claude_text(content)
    origin = row.get("origin")
    kind = origin.get("kind") if isinstance(origin, Mapping) else None
    if row.get("isCompactSummary"):
        return Step(at, SERVICE)
    if kind == "task-notification" or text.startswith(_NOTICE):
        return _notice(at, NOTICE, text)
    if kind == "human":
        return Step(at, PROMPT, packet=text)
    if kind is None:
        if row.get("isMeta"):
            return Step(at, SERVICE, packet=text, wake=is_wake(text))
        return Step(at, PROMPT, packet=text)
    return Step(at, PEER, packet=text, by_parent=kind == "coordinator")


def claude_step(
    row: Mapping[str, object], own_session: str, sources: SourceMemo | None = None
) -> Step | None:
    """One Claude record as a step, or None when the clock has no use for it.

    `own_session` is the session the transcript belongs to, a subagent's included: a
    record naming another one was copied from that session's files. `sources` is what the
    records read before this one left for naming its sources; a record read alone names
    them without it, and its sources wait there when it is no step.
    """

    if row.get("sessionId", own_session) != own_session:
        if sources is not None:
            sources.inherited = True
        return None
    kind = row.get("type")
    if kind not in ("user", "assistant", "system", "queue-operation", "attachment"):
        return None
    stamp = _journal_timestamp(row)
    if stamp is None:
        return None
    step = _claude_record(stamp.timestamp(), str(kind), row)
    memo = SourceMemo() if sources is None else sources
    own = _claude_sources(str(kind), row, memo, step is not None and step.wake)
    if step is None:
        memo.pending += own
        return None
    step.sources = memo.take(own)
    if memo.marks:
        _take_marks(step, memo)
    if memo.edits and step.parts:
        step.edits, memo.edits = tuple(memo.edits), []
    step.version = _word(row.get("version"), _VERSION)
    entrypoint = row.get("entrypoint")
    if isinstance(entrypoint, str):
        surface = place.classify("claude", {"CLAUDE_CODE_ENTRYPOINT": entrypoint}).opened_in
        step.settings[ENVIRONMENT] = surface or None
    if kind == "assistant" and not step.synthetic:
        step.settings[EFFORT] = _word(row.get("perTurnEffort"), _EFFORT) or _word(
            row.get("effort"), _EFFORT
        )
        step.settings[ADVISOR_MODEL] = _word(row.get("advisorModel"), _MODEL_ID)
    return step


def _claude_sources(
    kind: str, row: Mapping[str, object], memo: SourceMemo, wake: bool
) -> Sequence[Source]:
    """What a parsed Claude record puts into the context (`usage_sources`)."""

    if kind == "attachment":
        attachment = row.get("attachment")
        return attachment_sources(attachment, wake) if isinstance(attachment, dict) else ()
    message = row.get("message")
    if not isinstance(message, dict):
        return ()
    if kind == "user":
        return claude_user(row, message.get("content"), memo, wake)
    if kind != "assistant" or row.get("isApiErrorMessage") or message.get("model") == "<synthetic>":
        return ()
    return claude_reply(message.get("content"), memo)


def _claude_record(at: float, kind: str, row: Mapping[str, object]) -> Step | None:
    """The step a record of `kind` is, before what it says of its settings."""

    if kind == "attachment":
        attachment = row.get("attachment")
        if not isinstance(attachment, Mapping):
            return None
        if attachment.get("type") == "queued_command":
            prompt = _claude_text(attachment.get("prompt"))
            return _notice(at, NOTIFIED, prompt) if prompt.startswith(_NOTICE) else None
        if attachment.get("type") != "credential_org":
            return None
        organization = _word(attachment.get("organizationUuid"), _ACCOUNT_ID)
        return Step(at, SETTING, settings={ORGANIZATION: organization}) if organization else None
    if kind == "queue-operation":
        content = row.get("content")
        if row.get("operation") != "enqueue" or not isinstance(content, str):
            return None
        if not content.startswith(_NOTICE):
            return None
        return _notice(at, NOTIFIED, content)
    if kind == "system":
        step = Step(at, FAILURE if row.get("subtype") == "api_error" else SERVICE)
        metadata = row.get("compactMetadata")
        if row.get("subtype") == "compact_boundary" and isinstance(metadata, Mapping):
            took = metadata.get("durationMs")
            if isinstance(took, int | float) and not isinstance(took, bool) and took >= 0:
                step.marks = (Compaction(at - took / 1000.0, at),)
        return step
    if kind == "user":
        message = row.get("message")
        return _claude_user(
            at, row, message.get("content") if isinstance(message, Mapping) else None
        )
    message = claude_request(row)
    if message is None:
        return None
    usage = message.get("usage")
    model = str(message.get("model") or "")
    synthetic = bool(row.get("isApiErrorMessage")) or model == "<synthetic>"
    content = message.get("content")
    calls = {}
    tools = []
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and block.get("type") == "tool_use":
                ident, name = kept_id(block.get("id")), block.get("name")
                if ident not in calls:
                    tools.append(_claude_call(name, block.get("input")))
                calls[ident] = _tool_kind(str(name))
    request_id = row.get("requestId")
    return Step(
        at,
        REPLY,
        request=kept_id(message["id"]),
        request_id=request_id if isinstance(request_id, str) and request_id else None,
        model_from_reply=True,
        parts=_claude_parts(model, usage, at)
        if isinstance(usage, Mapping) and not synthetic
        else [],
        calls=calls,
        ends_turn=message.get("stop_reason") in ENDS_TURN and not calls,
        synthetic=synthetic,
        tools=tuple(tools),
    )


def _claude_call(name: object, arguments: object) -> Call:
    """A Claude call as the timeline names it: a shell call's command read for two words."""

    if name in _SHELL_TOOLS and isinstance(arguments, Mapping):
        return Call(tool_subject(name), *usage_commands.classify(arguments.get("command")))
    return _named_call(name)


@lru_cache(maxsize=1024)
def _named_call(name: object) -> Call:
    """A call that is its tool alone: one for each name, shared."""

    return Call(tool_subject(name))


def _tool_kind(name: str) -> str:
    if name in _ASKING_TOOLS:
        return ASKING
    return AGENT if name in _AGENT_TOOLS else SCRIPT


def _codex_part(usage: Mapping[str, object], memo: Mapping[str, object], at: float) -> Part:
    """One response's usage, with the cache taken out of its input."""

    model = str(memo.get("model") or "")
    tokens: dict[str, int] = {}
    cached = _number(usage.get("cached_input_tokens"))
    written = _number(usage.get("cache_write_input_tokens"))
    raw = _number(usage.get("input_tokens"))
    if raw is not None:
        tokens["input"] = max(0, raw - (cached or 0) - (written or 0))
    _put(tokens, "cached_read", cached)
    _put(tokens, "cache_write_5m", written)
    _put(tokens, "output", usage.get("output_tokens"))
    _put(tokens, "reasoning", usage.get("reasoning_output_tokens"))
    speed = memo.get("speed")
    return Part(
        model,
        tokens,
        request_cost(model, tokens, at=at, speed=speed if isinstance(speed, str) else None),
    )


def _id_time(ident: object) -> str:
    """When a version 7 UUID was made, as text that sorts by time; empty for any other id."""

    found = _ID_TIME.fullmatch(ident) if isinstance(ident, str) else None
    return found.group(1) if found else ""


def _id_seconds(ident: object) -> float | None:
    """When a version 7 UUID was made, in seconds; None for any other id."""

    made = _id_time(ident)
    return int(made.replace("-", ""), 16) / 1000.0 if made else None


def _codex_time(at: float, kind: object, payload: Mapping[str, object], memo: dict) -> float:
    """When a record stamped `at` was made: `at`, unless its turn's own time shows it is not.

    Codex gives a rollout it rewrites one stamp for every record (see the module).
    """

    if kind == "session_meta":
        memo.setdefault(TURN, None)
    event = payload.get("type") if kind == "event_msg" else None
    turn = memo.get(TURN)
    if event == "task_started":
        made = _id_seconds(payload.get("turn_id"))
        rewritten = made is not None and made > at + REWRITTEN_SECONDS
        turn = memo[TURN] = {"made": made, "since": made if rewritten else None}
    elif event in _TURN_ENDS and turn and turn["made"] is not None:
        ran = _number(payload.get("duration_ms"))
        ended = turn["made"] + ran / 1000.0 if ran is not None else at
        if ended > at + REWRITTEN_SECONDS:
            turn["since"] = ended
    since = turn["since"] if turn else None
    return at if since is None else max(at, since)


def _forked(at: float, payload: Mapping[str, object]) -> dict | bool:
    """What tells the history a thread was forked with from its own; False for no fork."""

    if not payload.get("forked_from_id"):
        return False
    return {"made": _id_time(payload.get("id")), "until": at + COPY_SECONDS}


def _copied(at: float, memo: dict) -> bool:
    """Whether a record at `at` is of the history the thread was forked with."""

    copy = memo.get(COPY)
    if copy and at > copy["until"]:
        copy = memo[COPY] = False
    return bool(copy)


def _codex_event(at: float, payload: Mapping[str, object], memo: dict) -> Step | None:
    kind = payload.get("type")
    if kind in ("task_started", "task_complete", "turn_aborted"):
        memo.pop("continued_at", None)
    if kind == "task_started":
        copy = memo.get(COPY)
        if copy and _id_time(payload.get("turn_id")) >= (copy["made"] or "~"):
            memo[COPY] = False
        # A client that attributes turns names the agent that started one, whatever its
        # trigger says: a parent's turn in a child thread is triggered as a person's is.
        # One that writes no attribution (up to 0.162) names nobody, and in a child thread
        # that is the parent; a reviewer thread's turn belongs to a turn of its parent.
        attribution = payload.get("turn_attribution")
        if not isinstance(attribution, Mapping):
            return Step(at, PROMPT, by_parent=True)
        trigger = attribution.get("turn_trigger")
        by_agent = bool(
            attribution.get("initiating_agent_path") or attribution.get("parent_turn_id")
        )
        if trigger == _CONTINUE and not by_agent:
            memo["continued_at"] = at
        return Step(
            at,
            PROMPT if trigger in _PERSON_TRIGGERS else PEER,
            by_parent=by_agent or trigger == _REVIEW_TRIGGER,
        )
    if kind in _TURN_ENDS:
        return Step(at, REPLY, ends_turn=True)
    if kind == "thread_settings_applied":
        settings = payload.get("thread_settings")
        if isinstance(settings, Mapping):
            memo["speed"] = settings.get("service_tier")
            memo["model"] = settings.get("model") or memo.get("model")
        return None
    # Before the tokens: a rollout whose usage has records of its own names the limits here.
    if kind == "token_count" and not _copied(at, memo):
        reading = usage_limits.note(at, payload, memo.setdefault(usage_limits.LIMITS, {}))
        if reading is not None:
            memo.setdefault(usage_limits.READINGS, []).append(reading)
    cumulative = codex_cumulative(payload)
    if cumulative is None or memo.get("records"):
        return None
    previous = memo.get("cumulative")
    if cumulative == previous:
        return None
    memo["cumulative"] = dict(cumulative)
    if _copied(at, memo):
        return None
    info = payload.get("info")
    last = info.get("last_token_usage") if isinstance(info, Mapping) else None
    if not isinstance(last, Mapping):
        last, _reason = _token_delta(cumulative, previous or dict.fromkeys(cumulative, 0))
    return Step(at, REPLY, parts=[_codex_part(last, memo, at)]) if last else None


def codex_step(
    row: Mapping[str, object], memo: dict, sources: SourceMemo | None = None
) -> Step | None:
    """One Codex record as a step. `memo` holds what later records need of earlier ones.

    `sources` is what the records read before this one left for naming its sources, as
    `claude_step` takes it.
    """

    kind = row.get("type")
    payload = row.get("payload")
    if not isinstance(payload, Mapping):
        return None
    stamp = _journal_timestamp(row)
    if stamp is None:
        return None
    stamped = stamp.timestamp()
    at = _codex_time(stamped, kind, payload, memo)
    step = _codex_record(at, kind, payload, memo)
    if step is not None and step.ends_turn and at > stamped:
        step.told = True
    # The start of a continued turn can precede its SessionStart hook. Keep
    # the time of its own work across chunks, never that of merely reopening
    # the thread or applying settings. A new turn or its end clears the time.
    if "continued_at" in memo and step and (step.calls or step.parts or step.closed):
        memo["continued_at"] = step.at
    joins = SourceMemo() if sources is None else sources
    if kind == "session_meta":
        own = codex_meta(payload, joins)
    elif kind == "response_item":
        own = codex_item(payload, joins)
    elif kind == "compacted":
        own = codex_compacted(payload, joins)
    else:
        own = ()
        if kind == "event_msg" and payload.get("type") == "item_completed":
            mark = _codex_item(payload)
            if mark is not None:
                joins.marks.append(mark)
    if step is None:
        joins.pending += own
    else:
        step.sources = joins.take(own)
        if joins.marks:
            _take_marks(step, joins)
    return step


def _codex_item(payload: Mapping[str, object]) -> Ran | Compaction | Spawned | None:
    """What a finished item says for the timeline: a command, an MCP call, a compaction or
    a child thread started."""

    item = payload.get("item")
    started = _number(payload.get("started_at_ms"))
    completed = _number(payload.get("completed_at_ms"))
    if not isinstance(item, Mapping) or started is None or completed is None:
        return None
    if completed < started:
        return None
    start, end = started / 1000.0, completed / 1000.0
    kind = item.get("type")
    if kind == "ContextCompaction":
        return Compaction(start, end)
    ident = kept_id(item.get("id"))
    if kind == "CommandExecution":
        script = usage_commands.codex_script(item.get("command"))
        return Ran(ident, Call(CODEX_COMMAND, *usage_commands.classify(script)), start, end)
    if kind == "McpToolCall":
        tool = subject(f"mcp:{item.get('server')}/{item.get('tool')}")
        return Ran(ident, Call(tool), start, end)
    thread = item.get("agent_thread_id")
    if kind == "SubAgentActivity" and item.get("kind") == "started" and isinstance(thread, str):
        return Spawned(ident, kept_id(thread))
    return None


def _codex_record(
    at: float, kind: object, payload: Mapping[str, object], memo: dict
) -> Step | None:
    """The step a Codex record is, before what it puts into the context."""

    if kind == "session_meta":
        # A copied history brings the other thread's `session_meta` after the thread's own.
        memo.setdefault(COPY, _forked(at, payload))
        surface = place.codex_place(payload.get("originator")).opened_in
        account = _word(payload.get("creator_account_id"), _ACCOUNT_ID)
        memo.setdefault(usage_limits.ACCOUNT, account)
        memo.setdefault(usage_limits.LIMITS, {})
        return Step(
            at,
            SETTING,
            settings={ORGANIZATION: account, ENVIRONMENT: surface or None},
            version=_word(payload.get("cli_version"), _VERSION),
        )
    if kind == "turn_context":
        memo["model"] = payload.get("model") or memo.get("model")
        return Step(at, SETTING, settings={EFFORT: _word(payload.get("effort"), _EFFORT)})
    if kind == "event_msg":
        return _codex_event(at, payload, memo)
    if kind == "token_usage_record":
        memo["records"] = True
        usage = payload.get("usage")
        if not isinstance(usage, Mapping):
            return None
        request = payload.get("response_id")
        return Step(
            at,
            REPLY,
            request=kept_id(request) if request else None,
            parts=[_codex_part(usage, memo, at)],
        )
    if kind != "response_item":
        return None
    item = payload.get("type")
    if item in ("function_call", "custom_tool_call"):
        ident = kept_id(payload.get("call_id"))
        return Step(
            at,
            REPLY,
            calls={ident: _tool_kind(str(payload.get("name")))},
            tools=(_codex_call(payload),),
        )
    if item in ("function_call_output", "custom_tool_call_output"):
        return Step(at, RESULT, closed=(kept_id(payload.get("call_id")),))
    if item == "message" and payload.get("role") == "user":
        text = _codex_text(payload.get("content"))
        return Step(at, SERVICE, packet=text, wake=is_wake(text))
    if item in ("message", "reasoning", "agent_message"):
        return Step(at, REPLY)
    return None


def _codex_call(payload: Mapping[str, object]) -> Call:
    """A Codex call as the timeline names it; a shell call of an older client with its command.

    A call that runs code (`exec`) has no class: the commands it runs are its `ran` items.
    """

    tool = codex_tool(payload)
    if payload.get("name") not in _CODEX_SHELL_CALLS or payload.get("type") != "function_call":
        return Call(tool)
    try:
        arguments = json.loads(str(payload.get("arguments")))
    except ValueError, RecursionError:
        return Call(tool)
    if not isinstance(arguments, Mapping):
        return Call(tool)
    argv = arguments.get("command", arguments.get("cmd"))
    return Call(tool, *usage_commands.classify(usage_commands.codex_script(argv)))


def _codex_text(content: object) -> str:
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and isinstance(block.get("text"), str):
                return block["text"]
    return ""
