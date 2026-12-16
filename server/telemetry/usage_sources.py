"""What one transcript record puts into the model's context: class, subject, part and characters.

A step (`usage_steps.Step`) carries these as `sources`, so the split of a request by what its
context holds (the context composition) reads them from the steps alone. Nothing here is
stored: a source is a closed class, a short subject word or None, a part word and a count.

The vocabulary, as the context-composition design fixed it:

| Class | Subject | Parts | Claude Code | Codex |
|---|---|---|---|---|
| `base` | `system`, `tools:builtin`, `tools:<MCP server>` | `base` | `api-request-shape` | `base_instructions`, `additional_tools`, a developer `<tools>` block |
| `instructions` | `global`, `project`, `nested`, `rules` | `file` | `instructions`, `nested_memory` attachments | a `# AGENTS.md` message |
| `skill` | the skill's name; `*` for the listing | `listing`, `call`, `reinsert` | `skill_listing`; a `Skill` call with the body it brings, or a `/` command's body, named by its prompt; `invoked_skills` | `<skills_instructions>`; a call whose code names a listed `SKILL.md`; a `<skill>` message |
| `tool` | the tool's name; `mcp:<server>/<tool>` | `result` | a `tool_result`, by its call's name | a call's output, MCP by `tools.mcp__…` in `exec` code or a `mcp__<server>` namespace |
| `hook` | the hook's event | `context` | `hook_additional_context`, `hook_blocking_error`, a `SessionStart` hook's plain output, Stop hook feedback | a `<hook_prompt>` message |
| `reminder` | the attachment's kind or the tag | `attachment` | the attachments that reach the model, but those above | a tagged message |
| `subagent` | the agent's kind | `launch`, `report` | an `Agent` call's result; a subagent's first prompt | `agent_message` from the parent or from a child |
| `user` | `text`, `queued` | `text` | a person's text; a queued command or task notice | an untagged user message |
| `compaction` | `summary` | `summary` | the summary after a compaction | a `compacted` record (its summary is encrypted: no characters) |
| `output` | `response` | `response` | a response's content | a response's message, reasoning and calls |
| `unattributed` | the reason | none | an attachment of a kind not known | — |

Characters are those of the text the record carries. An attachment the parser does not parse
(`usage_steps.worth_parsing`) is told by the beginning of its line, and its size is the
bytes of its `attachment` object in the line, which `CHUNK`-sized reading does not decode;
the few kinds whose subject or text needs more (`instructions`, `nested_memory`,
`skill_listing`, `invoked_skills`, a `SessionStart` hook's success) are parsed.
A `file` or `output_style` attachment reaches the model about half the time, so its source
is `estimated`, as is an equal share of a Codex call's output that names several sources.

What a record means can depend on an earlier one: a tool result on the call it answers, a
Codex skill read on the listing that names the file. `SourceMemo` holds that, the sources
of records that are no step until the next step takes them, and the context edits an
`api-request` record names until the reply to that request. The reader keeps it in the
run's state between two chunks of a transcript (`SourceMemo.saved`), so a join holds across
them: it holds call ids as `kept_id` keeps them, short subjects and numbers, no path (a listed
`SKILL.md` is kept as a digest of its path) and no text. Every id a record names goes through
`kept_id` before anything holds it, here and in `usage_steps`.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from functools import lru_cache

#: The classes (see the module).
BASE = "base"
INSTRUCTIONS = "instructions"
SKILL = "skill"
TOOL = "tool"
HOOK = "hook"
REMINDER = "reminder"
SUBAGENT = "subagent"
USER = "user"
COMPACTION = "compaction"
OUTPUT = "output"
UNATTRIBUTED = "unattributed"
CLASSES = frozenset(
    {
        BASE,
        INSTRUCTIONS,
        SKILL,
        TOOL,
        HOOK,
        REMINDER,
        SUBAGENT,
        USER,
        COMPACTION,
        OUTPUT,
        UNATTRIBUTED,
    }
)

#: The parts a class's sources come in.
PART_BASE = "base"
FILE = "file"
LISTING = "listing"
CALL = "call"
REINSERT = "reinsert"
RESULT = "result"
CONTEXT = "context"
ATTACHMENT = "attachment"
LAUNCH = "launch"
REPORT = "report"
TEXT = "text"
SUMMARY = "summary"
RESPONSE = "response"

#: The class and part of an advisor's tokens, which no record of the transcript names: its
#: whole request is one part (`usage_context`).
ADVISOR = "advisor"
#: Every class and every part a stored part can have (`usage_store.CONTEXT_SCHEMA`).
PART_CLASSES = CLASSES | {ADVISOR}
PARTS = frozenset(
    {
        PART_BASE,
        FILE,
        LISTING,
        CALL,
        REINSERT,
        RESULT,
        CONTEXT,
        ATTACHMENT,
        LAUNCH,
        REPORT,
        TEXT,
        SUMMARY,
        RESPONSE,
        ADVISOR,
    }
)

#: The subject of a skill listing, which names every skill at once.
ALL_SKILLS = "*"
#: The reason an attachment of a kind this vocabulary does not know is unattributed.
UNKNOWN_KIND = "unknown_kind"

#: Claude attachments that reach the model, read as a reminder of their kind (those with a
#: class of their own are routed before this list is read).
REACHING = frozenset(
    {
        "agent_listing_delta",
        "compact_file_reference",
        "deferred_tools_delta",
        "diagnostics",
        "edited_text_file",
        "environment",
        "mcp_instructions_delta",
        "model",
        "output_style_instructions",
        "remote_session_change",
        "session_context",
        "task_status",
        "total_tokens_reminder",
    }
)
#: Claude attachments that reach the model in only some requests: their source is estimated.
HALF_REACHING = frozenset({"file", "output_style", "silent_turn_reminder"})
#: Claude attachments that add no separate text to the request. Date and language are
#: already part of its system text. A `hook_success` adds context only when a
#: `SessionStart` hook has plain output.
NOT_READ = frozenset(
    {
        "deferred_tools_record",
        "hook_cancelled",
        "hook_non_blocking_error",
        "hook_system_message",
        "hook_success",
        "prompt_snapshot",
        "thinking_drop",
        "credential_org",
        "command_permissions",
        "date",
        "language",
        "auto_mode",
        "advisor_tool",
        "thinking_stripped",
        "advisor_stripped",
    }
)
#: Claude attachments parsed whole: their subject or text is not in the line's beginning.
_PARSED_KINDS = frozenset(
    {b"instructions", b"nested_memory", b"skill_listing", b"invoked_skills", b"hook_success"}
)
_HOOK_KINDS = frozenset({b"hook_additional_context", b"hook_blocking_error"})
#: The fields of an observed asynchronous hook completion. Its stderr is diagnostic.
_ASYNC_HOOK_FIELDS = frozenset(
    {
        "type",
        "hookEvent",
        "hookName",
        "toolName",
        "processId",
        "exitCode",
        "response",
        "stdout",
        "stderr",
    }
)
_NOT_READ = frozenset(kind.encode() for kind in NOT_READ)
#: A reminder's kind as its line names it: the subject, and whether its size is estimated.
_REMINDER_KINDS = {kind.encode(): (kind, False) for kind in REACHING} | {
    kind.encode(): (kind, True) for kind in HALF_REACHING
}
_NOTHING: tuple[Source, ...] = ()
_DECODER = json.JSONDecoder()
#: A tool's object in a request shape, opening with its name and description.
_TOOL_OPENING = re.compile(rb'\{"name":"([^"\\]{1,200})","description":')
#: What an instruction file's type in an `instructions` attachment is as a subject.
_INSTRUCTION_TYPES = {
    "User": "global",
    "Managed": "global",
    "Project": "project",
    "Local": "project",
}
_RULES_DIRECTORY = re.compile(r"[\\/]\.claude[\\/]rules[\\/]")

#: A subject as kept (K4): a short plain word; anything else is None.
_SUBJECT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.:/*@+-]{0,127}")
#: A client's id of a call, a task, an agent, a thread or a response as a reading keeps it
#: (K4): a short plain token.
CALL_ID = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
#: What a reading keeps in place of an id that is no such token (`kept_id`): `#` and a digest
#: of it. No client's id is one, so no table keeps it as a client's id either.
STAND_IN = re.compile(r"#[0-9a-f]{16}")
#: An attachment record's kind, which the client writes first in its object.
_ATTACHMENT_KEY = b'"attachment":{"type":"'
#: How far into a record its attachment's kind can sit, past its two ids.
_ATTACHMENT_HEAD = 200
#: How far into an attachment a `hook_success`'s event can sit.
_HOOK_HEAD = 512
_SESSION_START = b'"hookEvent":"SessionStart"'
_HOOK_EVENT = b'"hookEvent":"'
#: What follows an attachment's object in its record: the record's own type.
_ATTACHMENT_END = b',"type":"attachment"'
_SESSION_KEY = b'"sessionId":"'
_SHAPE = b'{"type":"api-request-shape"'
_REQUEST = b'{"type":"api-request",'
#: Where a request's context edits stand in its record, and how far in, as measured: under
#: `params`, before its body's hashes, within the first two kilobytes.
_EDITS_KEY = b'"context_management":{"edits":['
_EDITS_HEAD = 8192
#: How far past their key the edits can reach.
_EDITS_SPAN = 2048
#: An edit's type, named without its date: `clear_thinking_20251015` is `clear_thinking`.
_EDIT_TYPE = re.compile(rb'"type":"(clear_[a-z_]{1,48}?)_\d{8}"')
_SKILL_BODY = "Base directory for this skill"
#: The `/` command a Claude prompt runs, whose skill's body the next record brings.
_COMMAND = re.compile(r"<command-name>/?([^<\s]+)</command-name>")
_STOP_FEEDBACK = "Stop hook feedback:"
#: The tag a Codex message block opens with.
_TAG = re.compile(r"\s*<([A-Za-z_][A-Za-z0-9_-]{0,63})")
_AGENTS_MD = "# AGENTS.md"
#: A skills listing's root (`- \`r0\` = \`<dir>\``) and skill line (`- <name>: ... (file: r0/...)`).
_LISTING_ROOT = re.compile(r"^- `(r\d+)` = `([^`\n]+)`", re.M)
_LISTING_LINE = re.compile(r"^- ([^\s:][^\s]*?): .*?\(file: (r\d+)/([^)\n]*?SKILL\.md)\)\s*$", re.M)
#: A Claude listing's skill line: `- <name>: <description>`.
_CLAUDE_LISTING_LINE = re.compile(r"- (\S+?):(?: |$)")
#: The source a Claude listing's entry may name after the skill: `- <name> (<source>): `.
_LISTING_SOURCE = re.compile(r" \([^)]*\)$")
#: A path to a `SKILL.md` in a command's code, from a drive or a Git Bash drive root.
_SKILL_PATH = re.compile(r"(?:[A-Za-z]:|/[A-Za-z](?=/))[^\"'`\n\r;|<>]*?SKILL\.md")
_DRIVE = re.compile(r"[A-Za-z]:[\\/]|/[A-Za-z]/")
#: Code that writes or copies a file: a call naming a `SKILL.md` that does is no skill read.
_WRITES = re.compile(
    r"\b(?:Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|Remove-Item|New-Item|"
    r"WriteAll\w*|writeFile\w*|apply_patch)\b|\bsed\s+-i\b|\b(?:cp|mv|tee)\s",
    re.I,
)
_MCP_IN_CODE = re.compile(r"\btools\.mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)")
#: A tool other than an MCP server's that `exec` code calls: a command, a patch, a search.
_COMMAND_IN_CODE = re.compile(r"\btools\.(?!mcp__)[A-Za-z_]")
_EXEC = "exec"
#: How many calls the memo remembers before it forgets the oldest.
_MOST_CALLS = 1024
#: The Claude tools whose result is a subagent's report.
_AGENT_TOOLS = frozenset({"Agent", "Task"})


@dataclass(slots=True)
class Listing:
    """A skill listing's lines: each skill's characters in it."""

    skills: dict[str, int]
    #: A Claude delta (`isInitial` false), whose lines add to the listing in context. A full
    #: listing adds to it too, but for the first one after a compaction, which replaces it
    #: (`usage_context`).
    delta: bool = False


@dataclass(slots=True)
class Source:
    """What one record, or one part of one, puts into the context."""

    klass: str
    subject: str | None
    part: str | None
    chars: int
    #: Whether the record reaches the model only sometimes, or this is an equal share of a
    #: record that names several sources (see the module).
    estimated: bool = False
    #: A skill listing's lines, on its source alone.
    listing: Listing | None = None


#: A call as its result is a source: class, subject and part.
Target = tuple[str, str | None, str]
#: The result of a call the memo does not know.
_UNNAMED: tuple[Target, ...] = ((TOOL, None, RESULT),)


@dataclass(slots=True)
class SourceMemo:
    """What later records need of earlier ones to name their sources (see the module)."""

    #: Calls not yet answered, by id: what their result is a source of.
    calls: dict[str, tuple[Target, ...]] = field(default_factory=dict)
    #: Sources of records that are no step, in order, until the next step takes them.
    pending: list[Source] = field(default_factory=list)
    #: A Codex listing's skills, by a digest of their `SKILL.md`'s path.
    skills: dict[str, str] = field(default_factory=dict)
    #: The characters of a Codex thread's base instructions, which its first developer
    #: message repeats.
    base: int = -1
    #: The context edits the last `api-request` record named, until a reply takes them.
    edits: list[str] = field(default_factory=list)
    #: Whether the transcript held records of another session: a fork's, whose context
    #: starts with what that session held.
    inherited: bool = False
    #: What records that are no step say for the timeline, in order, until the next step
    #: takes it (`usage_steps.Hook`, `usage_steps.Ran`, a compaction, a child thread
    #: started): no text, as above. Not in `saved`, which knows none of these kinds: the
    #: collector keeps them in the run's state itself (`usage_steps.saved_marks`).
    marks: list[object] = field(default_factory=list)
    #: The skill the last Claude prompt ran as a `/` command, whose body the next record brings.
    command: str | None = None

    def saved(self) -> dict:
        """This memo as JSON, for the run's state between two chunks (`restored`)."""

        return {
            "calls": {
                ident: [list(target) for target in targets] for ident, targets in self.calls.items()
            },
            "pending": [_saved_source(source) for source in self.pending],
            "skills": self.skills,
            "base": self.base,
            "edits": self.edits,
            "inherited": self.inherited,
            "command": self.command,
        }

    @classmethod
    def restored(cls, saved: object) -> SourceMemo:
        """The memo `saved` gave, or a new one when there is none."""

        if not isinstance(saved, dict):
            return cls()
        return cls(
            {
                ident: tuple((str(klass), subject, str(part)) for klass, subject, part in targets)
                for ident, targets in saved.get("calls", {}).items()
            },
            [_restored_source(row) for row in saved.get("pending", [])],
            dict(saved.get("skills", {})),
            int(saved.get("base", -1)),
            list(saved.get("edits", [])),
            bool(saved.get("inherited", False)),
            command=subject(saved.get("command")),
        )

    def take(self, own: Sequence[Source]) -> tuple[Source, ...]:
        """The sources a step carries: those waiting for one, then its record's own."""

        if not self.pending:
            return own if type(own) is tuple else tuple(own)
        taken = (*self.pending, *own)
        self.pending = []
        return taken

    def remember(self, ident: str, targets: tuple[Target, ...]) -> None:
        if len(self.calls) >= _MOST_CALLS:
            del self.calls[next(iter(self.calls))]
        self.calls[ident] = targets


def _saved_source(source: Source) -> list:
    listing = source.listing
    return [
        source.klass,
        source.subject,
        source.part,
        source.chars,
        source.estimated,
        None if listing is None else [listing.skills, listing.delta],
    ]


def _restored_source(row: list) -> Source:
    klass, named, part, chars, estimated, listing = row
    return Source(
        klass,
        named,
        part,
        int(chars),
        bool(estimated),
        None if listing is None else Listing(dict(listing[0]), bool(listing[1])),
    )


def subject(value: object) -> str | None:
    """A subject as kept: the value when it is a short plain word, else None."""

    return _plain(value) if isinstance(value, str) else None


def tool_subject(name: object) -> str | None:
    """A tool's subject: its name, or `mcp:<server>/<tool>` for an MCP server's tool."""

    return _tool(name) if isinstance(name, str) else None


def kept_id(value: object) -> str:
    """An id a record names, as everything that reads records keeps it: the id itself when it
    is a short plain token (`CALL_ID`), else its stand-in (`STAND_IN`).

    The same id always gives the same stand-in, so a call still meets its result, in one
    chunk or the next, and nothing of the text stays.
    """

    text = str(value)
    if CALL_ID.fullmatch(text):
        return text
    digest = hashlib.blake2b(text.encode("utf-8", "surrogatepass"), digest_size=8)
    return f"#{digest.hexdigest()}"


# A transcript names the same few tools and kinds thousands of times: each is checked once.
@lru_cache(maxsize=4096)
def _plain(value: str) -> str | None:
    return value if _SUBJECT.fullmatch(value) else None


@lru_cache(maxsize=4096)
def _tool(name: str) -> str | None:
    if name.startswith("mcp__"):
        server, _, tool = name[5:].partition("__")
        return _plain(f"mcp:{server}/{tool}") if server and tool else None
    return _plain(name)


def _text_chars(content: object) -> int:
    """The characters of a message's text: a string, or its text blocks."""

    if isinstance(content, str):
        return len(content)
    if not isinstance(content, list):
        return 0
    total = 0
    for block in content:
        if isinstance(block, dict):
            text = block.get("text")
            if isinstance(text, str):
                total += len(text)
    return total


def _json_chars(value: object) -> int:
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


# Claude Code: the records the parser skips unparsed.


def unparsed(line: bytes, own: bytes, memo: SourceMemo | None = None) -> Sequence[Source]:
    """The sources of a Claude record the step parser skips: an attachment or a request shape.

    `own` is the session the transcript belongs to: a record naming another one was copied
    from that session's files and puts nothing into this run's context. An `api-request`
    record puts nothing there either; the context edits it names wait in `memo` for the
    reply to its request.
    """

    if line.startswith(b'{"type":"api-request'):
        if line.startswith(_SHAPE):
            return _shape(line, own)
        if memo is not None and line.startswith(_REQUEST):
            memo.edits = _edits(line, own)
        return _NOTHING
    start = line.find(_ATTACHMENT_KEY, 0, _ATTACHMENT_HEAD)
    if start < 0:
        return _NOTHING
    name_at = start + len(_ATTACHMENT_KEY)
    name_end = line.find(b'"', name_at, name_at + 64)
    if name_end < 0:
        return _NOTHING
    kind = line[name_at:name_end]
    if kind == b"hook_success":
        if line.find(_SESSION_START, name_end, name_end + _HOOK_HEAD) < 0:
            return _NOTHING
    elif kind in _NOT_READ or not _own(line, own):
        return _NOTHING
    opened = start + len(b'"attachment":')
    if kind in _PARSED_KINDS:
        attachment = _object_at(line, opened)
        return attachment_sources(attachment) if attachment is not None else _NOTHING
    if kind == b"async_hook_response":
        completion = _object_at(line, opened)
        if (
            completion is not None
            and completion.keys() <= _ASYNC_HOOK_FIELDS
            and completion.get("response") == {}
            and completion.get("stdout") == ""
        ):
            return _NOTHING
    end = line.rfind(_ATTACHMENT_END)
    chars = end - opened if end > name_at else len(line)
    reminder = _REMINDER_KINDS.get(kind)
    if reminder is not None:
        return (Source(REMINDER, reminder[0], ATTACHMENT, chars, reminder[1]),)
    if kind in _HOOK_KINDS:
        return (Source(HOOK, _hook_event(line, name_end), CONTEXT, chars),)
    # Nonempty asynchronous responses and critical reminders have no verified request match.
    return (Source(UNATTRIBUTED, UNKNOWN_KIND, None, chars),)


def _object_at(line: bytes, at: int) -> dict | None:
    """The attachment object that opens at byte `at`, decoded alone.

    A record's beginning is ASCII up to its attachment, so the byte offset is the
    character offset there; what follows the object, such as the text the client
    rendered from it, is neither decoded nor parsed.
    """

    end = line.rfind(_ATTACHMENT_END)
    try:
        text = (line[:end] if end > at else line).decode("utf-8", "replace")
        found, _end = _DECODER.raw_decode(text, at)
    except ValueError, RecursionError:
        return None
    return found if isinstance(found, dict) else None


def _own(line: bytes, own: bytes) -> bool:
    """Whether a record names `own` as its session, or names none."""

    at = line.rfind(_SESSION_KEY)
    if at < 0:
        return True
    value = at + len(_SESSION_KEY)
    return line[value : value + len(own) + 1] == own + b'"'


def _own_head(line: bytes, own: bytes) -> bool:
    """Whether a request's record names `own` as its session near its start, or names none."""

    session = line.find(_SESSION_KEY, 0, _ATTACHMENT_HEAD)
    return session < 0 or _own(line[: session + len(_SESSION_KEY) + len(own) + 1], own)


def _hook_event(line: bytes, after: int) -> str | None:
    at = line.find(_HOOK_EVENT, after)
    if at < 0:
        return None
    value = at + len(_HOOK_EVENT)
    end = line.find(b'"', value, value + 64)
    return subject(line[value:end].decode("ascii", "replace")) if end > value else None


def _shape(line: bytes, own: bytes) -> Sequence[Source]:
    """The base a request is made of: its system text, and its tool schemas by server.

    Told from the line as it stands, as an attachment's size is: the system blocks are the
    bytes between `"system":[` and `"tools":[`, and each tool is the bytes from its object's
    opening, `{"name":"<name>","description":`, to the next one's.
    """

    if not _own_head(line, own):
        return _NOTHING
    system = line.find(b'"system":[')
    tools = line.find(b'"tools":[', max(system, 0))
    sources = []
    if system >= 0:
        stop = tools if tools > system else len(line)
        sources.append(Source(BASE, "system", PART_BASE, stop - system - len(b'"system":[')))
    if tools >= 0:
        openings = list(_TOOL_OPENING.finditer(line, tools))
        bounds = [found.start() for found in openings] + [len(line)]
        sources += _tool_schemas(
            (found.group(1).decode("utf-8", "replace"), bounds[index + 1] - bounds[index])
            for index, found in enumerate(openings)
        )
    return sources


def _edits(line: bytes, own: bytes) -> list[str]:
    """The kinds of context edit a request asked for, told from its record's line."""

    if not _own_head(line, own):
        return []
    at = line.find(_EDITS_KEY, 0, _EDITS_HEAD)
    if at < 0:
        return []
    return [
        found.group(1).decode("ascii") for found in _EDIT_TYPE.finditer(line, at, at + _EDITS_SPAN)
    ]


def _tool_schemas(tools: Iterable[tuple[object, int]]) -> Sequence[Source]:
    """Tool schemas as base, one source per server: built-in ones together."""

    chars: dict[str | None, int] = {}
    for name, size in tools:
        server = "builtin"
        if isinstance(name, str) and name.startswith("mcp__"):
            server = name[5:].partition("__")[0]
        key = subject(f"tools:{server}")
        chars[key] = chars.get(key, 0) + size
    return [Source(BASE, key, PART_BASE, count) for key, count in chars.items()]


# Claude Code: parsed records.


def attachment_sources(attachment: Mapping[str, object], wake: bool = False) -> Sequence[Source]:
    """The sources of a parsed Claude attachment; `wake` says a notice is a keep-warm wake."""

    kind = attachment.get("type")
    if kind == "instructions":
        files = attachment.get("files")
        return [
            Source(INSTRUCTIONS, _instruction_kind(entry), FILE, _text_chars(entry.get("content")))
            for entry in (files if isinstance(files, list) else [])
            if isinstance(entry, dict)
        ]
    if kind == "nested_memory":
        content = attachment.get("content")
        text = content.get("content") if isinstance(content, dict) else content
        return (Source(INSTRUCTIONS, "nested", FILE, _text_chars(text)),)
    if kind == "skill_listing":
        content = attachment.get("content")
        text = content if isinstance(content, str) else ""
        names = attachment.get("names")
        listing = Listing(
            _claude_listing(text, names if isinstance(names, list) else []),
            delta=attachment.get("isInitial") is False,
        )
        return (Source(SKILL, ALL_SKILLS, LISTING, len(text), listing=listing),)
    if kind == "invoked_skills":
        skills = attachment.get("skills")
        return [
            Source(SKILL, subject(entry.get("name")), REINSERT, _text_chars(entry.get("content")))
            for entry in (skills if isinstance(skills, list) else [])
            if isinstance(entry, dict)
        ]
    if kind == "hook_success":
        output = attachment.get("content") or attachment.get("stdout")
        text = output if isinstance(output, str) else ""
        if not text.strip() or text.lstrip().startswith("{"):
            return _NOTHING
        return (Source(HOOK, subject(attachment.get("hookEvent")), CONTEXT, len(text)),)
    if kind == "queued_command":
        return (_queued(_text_chars(attachment.get("prompt")), wake),)
    return _NOTHING


def _instruction_kind(entry: Mapping[str, object]) -> str | None:
    path = entry.get("path")
    if isinstance(path, str) and _RULES_DIRECTORY.search(path):
        return "rules"
    kind = entry.get("type")
    return _INSTRUCTION_TYPES.get(kind) if isinstance(kind, str) else None


def _claude_listing(text: str, names: list) -> dict[str, int]:
    """Each listed skill's characters: its line and the lines that continue it."""

    listed = {name for name in names if isinstance(name, str)}
    skills: dict[str, int] = {}
    current: str | None = None
    for line in text.splitlines(keepends=True):
        name = _listing_entry(line.rstrip("\r\n"), listed)
        if name is not None and name not in skills:
            current = subject(name)
            if current is None:
                continue
            skills[current] = len(line)
        elif current is not None:
            skills[current] += len(line)
    return skills


def _listing_entry(line: str, listed: set[str]) -> str | None:
    """The skill a Claude listing's line starts the entry of, or None for a line that goes on.

    An entry starts `- <name>: `, `- <name> (<source>): ` or `- <name>`, its name one the
    record lists; a record that lists no names is read by the first form alone.
    """

    if not line.startswith("- "):
        return None
    if not listed:
        found = _CLAUDE_LISTING_LINE.match(line)
        return found.group(1) if found else None
    head = line[2:]
    name = head.split(": ", 1)[0] if ": " in head else head.rstrip(":").strip()
    if name not in listed:
        name = _LISTING_SOURCE.sub("", name)
    return name if name in listed else None


def _queued(chars: int, wake: bool) -> Source:
    """A notice or a queued prompt, or the keep-warm wake a hook hands over as one."""

    return Source(HOOK, "Stop", CONTEXT, chars) if wake else Source(USER, "queued", TEXT, chars)


def claude_reply(content: object, memo: SourceMemo) -> Sequence[Source]:
    """A response's own content, and what each call it makes will be a source of."""

    chars = 0
    for block in content if isinstance(content, list) else []:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text":
            text = block.get("text")
            chars += len(text) if isinstance(text, str) else 0
        elif kind == "thinking":
            thinking = block.get("thinking")
            chars += len(thinking) if isinstance(thinking, str) else 0
        elif kind == "tool_use":
            call = block.get("input")
            arguments = call if isinstance(call, dict) else {}
            for value in arguments.values():
                if isinstance(value, str):
                    chars += len(value)
            memo.remember(kept_id(block.get("id")), (_claude_target(block.get("name"), arguments),))
    return (Source(OUTPUT, RESPONSE, RESPONSE, chars),)


def _claude_target(name: object, arguments: Mapping[str, object]) -> Target:
    if name == "Skill":
        return (SKILL, subject(arguments.get("skill")), CALL)
    if name in _AGENT_TOOLS:
        return (SUBAGENT, subject(arguments.get("subagent_type")), REPORT)
    return (TOOL, tool_subject(name), RESULT)


def claude_user(
    row: Mapping[str, object], content: object, memo: SourceMemo, wake: bool = False
) -> Sequence[Source]:
    """A Claude `user` record's sources: results, a skill's body, a summary or a message.

    `wake` says the record hands the model a keep-warm wake (`usage_steps.is_wake`).
    """

    if isinstance(content, list):
        results = []
        for block in content:
            if isinstance(block, dict) and block.get("type") == "tool_result":
                ident = kept_id(block.get("tool_use_id"))
                target = memo.calls.get(ident, _UNNAMED)[0]
                if target[0] != SKILL:
                    # A skill's call stays remembered for the body its result brings.
                    memo.calls.pop(ident, None)
                results.append(Source(*target, _text_chars(block.get("content"))))
        if results:
            return results
    chars = _text_chars(content)
    if row.get("isCompactSummary"):
        return (Source(COMPACTION, SUMMARY, SUMMARY, chars),)
    text = content if isinstance(content, str) else _first_text(content)
    if row.get("isMeta"):
        called = row.get("sourceToolUseID")
        if isinstance(called, str) and (called := kept_id(called)) in memo.calls:
            return (Source(*memo.calls.pop(called)[0], chars),)
        if text.startswith(_SKILL_BODY):
            # A body no call asked for is a `/` command's: the prompt before it names it.
            named, memo.command = memo.command, None
            return (Source(SKILL, named, CALL, chars),)
        if text.startswith(_STOP_FEEDBACK):
            return (Source(HOOK, "Stop", CONTEXT, chars),)
        return (Source(REMINDER, "meta", ATTACHMENT, chars),)
    origin = row.get("origin")
    kind = origin.get("kind") if isinstance(origin, dict) else None
    if kind == "task-notification" or text.startswith("<task-notification"):
        return (_queued(chars, wake),)
    if kind == "coordinator" or (
        kind is None and row.get("isSidechain") is True and row.get("parentUuid") is None
    ):
        # A subagent's task: its first prompt, or what its parent sends it later.
        return (Source(SUBAGENT, None, LAUNCH, chars),)
    command = _COMMAND.search(text) if "<command-name>" in text else None
    memo.command = subject(command.group(1)) if command else None
    return (Source(USER, TEXT, TEXT, chars),)


def _first_text(content: object) -> str:
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict) and isinstance(block.get("text"), str):
                return str(block["text"])
    return ""


# Codex.


def codex_meta(payload: Mapping[str, object], memo: SourceMemo) -> Sequence[Source]:
    """A thread's base instructions, from its first record."""

    base = payload.get("base_instructions")
    text = base.get("text") if isinstance(base, dict) else base
    if not isinstance(text, str):
        return _NOTHING
    memo.base = len(text)
    return (Source(BASE, "system", PART_BASE, len(text)),)


def codex_item(payload: Mapping[str, object], memo: SourceMemo) -> Sequence[Source]:
    """A Codex `response_item`'s sources."""

    item = payload.get("type")
    if item == "message":
        return _codex_message(payload, memo)
    if item in ("function_call_output", "custom_tool_call_output"):
        targets = memo.calls.pop(kept_id(payload.get("call_id")), _UNNAMED)
        return _shared(targets, _codex_output_chars(payload.get("output")))
    if item in ("function_call", "custom_tool_call"):
        code = payload.get("input") if item == "custom_tool_call" else payload.get("arguments")
        text = code if isinstance(code, str) else ""
        memo.remember(kept_id(payload.get("call_id")), _codex_targets(payload, text, memo))
        return (Source(OUTPUT, RESPONSE, RESPONSE, len(text)),)
    if item == "reasoning":
        return (Source(OUTPUT, RESPONSE, RESPONSE, _text_chars(payload.get("summary"))),)
    if item == "agent_message":
        return [_agent_message(payload)]
    if item == "additional_tools":
        tools = payload.get("tools")
        return _tool_schemas(
            (namespace.get("name"), _json_chars(namespace))
            for namespace in (tools if isinstance(tools, list) else [])
            if isinstance(namespace, dict)
        )
    if item == "tool_search_output":
        return (Source(TOOL, "tool_search", RESULT, _json_chars(payload.get("tools"))),)
    return _NOTHING


def codex_compacted(payload: Mapping[str, object], memo: SourceMemo) -> Sequence[Source]:
    """A compaction: its summary, whose text is encrypted, then what it kept, inserted again."""

    sources = [Source(COMPACTION, SUMMARY, SUMMARY, 0, estimated=True)]
    history = payload.get("replacement_history")
    for item in history if isinstance(history, list) else []:
        if isinstance(item, dict):
            sources += codex_item(item, memo)
    return sources


def _codex_message(payload: Mapping[str, object], memo: SourceMemo) -> Sequence[Source]:
    role = payload.get("role")
    content = payload.get("content")
    if role == "assistant":
        return (Source(OUTPUT, RESPONSE, RESPONSE, _text_chars(content)),)
    sources = []
    for block in content if isinstance(content, list) else []:
        text = block.get("text") if isinstance(block, dict) else None
        if isinstance(text, str) and text:
            source = _codex_block(role, text, memo)
            if source is not None:
                sources.append(source)
    return sources


def _codex_block(role: object, text: str, memo: SourceMemo) -> Source | None:
    """One block of a developer or user message, by the tag it opens with."""

    tagged = _TAG.match(text)
    tag = tagged.group(1) if tagged else None
    chars = len(text)
    if tag == "skills_instructions":
        return Source(
            SKILL, ALL_SKILLS, LISTING, chars, listing=Listing(_codex_listing(text, memo))
        )
    if tag == "tools":
        return Source(BASE, "tools:builtin", PART_BASE, chars)
    if tag == "hook_prompt":
        return Source(HOOK, "Stop", CONTEXT, chars)
    if tag == "skill":
        name = re.search(r"<name>\s*([^<\s]+)\s*</name>", text)
        return Source(SKILL, subject(name.group(1)) if name else None, CALL, chars)
    if tag is not None:
        return Source(REMINDER, subject(tag), ATTACHMENT, chars)
    if role == "developer":
        # The thread's base instructions, written again as its first developer message.
        return None if chars == memo.base else Source(REMINDER, "developer", ATTACHMENT, chars)
    if text.lstrip().startswith(_AGENTS_MD):
        return Source(INSTRUCTIONS, "project", FILE, chars)
    return Source(USER, TEXT, TEXT, chars)


def _codex_listing(text: str, memo: SourceMemo) -> dict[str, int]:
    """Each listed skill's characters, and the listing's `SKILL.md` paths into the memo."""

    roots = dict(_LISTING_ROOT.findall(text))
    skills: dict[str, int] = {}
    memo.skills = {}
    for line in _LISTING_LINE.finditer(text):
        name = subject(line.group(1))
        if name is None:
            continue
        skills[name] = skills.get(name, 0) + len(line.group(0)) + 1
        root = roots.get(line.group(2))
        if root is not None:
            memo.skills[_path_key(f"{root}/{line.group(3)}")] = name
    return skills


def _path_key(path: str) -> str:
    """A path as the memo keeps it: a digest of its normal form, never the path itself."""

    normal = re.sub(r"/{2,}", "/", path.replace("\\", "/"))
    if re.match(r"/[A-Za-z]/", normal):
        normal = f"{normal[1]}:{normal[2:]}"
    return hashlib.blake2b(normal.casefold().encode(), digest_size=8).hexdigest()


def codex_tool(payload: Mapping[str, object]) -> str | None:
    """A Codex call's tool as a subject: its name, or `mcp:<server>/<tool>` in an MCP namespace."""

    server = _mcp_server(payload)
    if server is not None:
        return subject(f"mcp:{server}/{payload.get('name')}")
    return tool_subject(payload.get("name"))


def _mcp_server(payload: Mapping[str, object]) -> str | None:
    namespace = payload.get("namespace")
    if isinstance(namespace, str) and namespace.startswith("mcp__"):
        return namespace[5:].strip("_")
    return None


def _codex_targets(
    payload: Mapping[str, object], code: str, memo: SourceMemo
) -> tuple[Target, ...]:
    """What a Codex call's output will be a source of (see the module's Codex rules)."""

    if payload.get("name") != _EXEC or _mcp_server(payload) is not None:
        return ((TOOL, codex_tool(payload), RESULT),)
    targets: list[Target] = []
    if "SKILL.md" in code and not _WRITES.search(code):
        for found in _SKILL_PATH.finditer(code):
            path = found.group(0)
            drives = list(_DRIVE.finditer(path))
            skill = memo.skills.get(_path_key(path[drives[-1].start() :] if drives else path))
            if skill is not None and (SKILL, skill, CALL) not in targets:
                targets.append((SKILL, skill, CALL))
    for server, tool in dict.fromkeys(_MCP_IN_CODE.findall(code)):
        targets.append((TOOL, subject(f"mcp:{server}/{tool}"), RESULT))
    has_skill = any(target[0] == SKILL for target in targets)
    if not has_skill and (len(targets) == 0 or _COMMAND_IN_CODE.search(code)):
        targets.append((TOOL, _EXEC, RESULT))
    return tuple(targets)


def _shared(targets: tuple[Target, ...], chars: int) -> Sequence[Source]:
    """An output's characters, shared equally by what its call named (estimated if several)."""

    if len(targets) == 1:
        return (Source(*targets[0], chars),)
    share, rest = divmod(chars, len(targets))
    return [
        Source(*target, share + (1 if index < rest else 0), estimated=True)
        for index, target in enumerate(targets)
    ]


def _codex_output_chars(output: object) -> int:
    if isinstance(output, dict):
        output = output.get("content", output.get("output"))
    return _text_chars(output)


def _agent_message(payload: Mapping[str, object]) -> Source:
    """A message between threads: a parent's task to its child, or a child's report.

    The author of a report is a path under its recipient's; a task goes the other way.
    """

    author = payload.get("author")
    recipient = payload.get("recipient")
    chars = _text_chars(payload.get("content"))
    if (
        isinstance(author, str)
        and isinstance(recipient, str)
        and recipient.startswith(author.rstrip("/") + "/")
    ):
        return Source(SUBAGENT, None, LAUNCH, chars)
    return Source(SUBAGENT, None, REPORT, chars)
