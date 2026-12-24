"""One section of a Markdown plan, read by the `kb:` anchor a work item's source names.

A plan is referenced, not copied: an item's `source` is `docs/plan.md#kb:a7f3`.
Reading that section used to take two calls — a search for the anchor, then a
read of a line range — because a long plan is over what one client read takes.
This reads it in one, and only reads: nothing here writes a file.

The file is found the way the document viewer finds it, through
`documents.resolve_paths` from the root of the project bound to the space and
then `documents.read_markdown`, so the boundary and its refusals are the
viewer's. A second way to the disk would be a second boundary to keep true.

What a section is follows how the viewer places an anchor. A `<!-- kb:x -->`
comment on a heading's line belongs to that heading, and the section runs to the
next heading of the same or a higher level, its subsections included. A comment
on a line of its own hands its anchor to the next block, as the viewer does:
when that block is a heading the section is the heading's, and otherwise it runs
from the comment to the next heading. Headings and comments inside a fenced code
block, inside a code span or in the front matter are text, not structure. A
heading is an ATX one (`## Stage two`); an underlined one is read as text.

An anchor is a comment that holds the anchor alone, as the viewer's
`withoutComments` reads one: `<!-- see kb:x -->` names none, and neither does a
comment a backslash escapes. `web/tests/fixtures/kb-anchor-samples.json` holds
texts both read the same, and both suites hold every row. Two forms the viewer
reads through its Markdown parser are not followed here: a code block indented by
four spaces, whose comment this takes for an anchor, and a comment that spans
lines, which this does not take.
"""

from __future__ import annotations

import difflib
import re
import sqlite3
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from .. import documents
from ..projects import space_binding
from ..store_identity.metadata import read_store_metadata
from . import api, model, read_model, service

#: The most UTF-8 bytes of Markdown one answer carries. A plan of 127 KB read as
#: about 36 700 tokens, some 3.5 bytes a token, and a client may refuse a result
#: over 25 000 tokens; at 3 bytes a token this stays near 16 000, which leaves room
#: for denser text and for the JSON around it.
SECTION_LIMIT = 48 * 1024
#: How many anchors one outline lists; an outline of one section lists fewer.
OUTLINE_LIMIT = 300
#: How many anchors a refusal of a missing one names.
CLOSEST = 5

_LINE_BREAK = re.compile(r"\r\n?|\n")
#: A comment, unless a backslash escapes its `<`: an escaped one is text.
_COMMENT = re.compile(r"(?<!\\)<!--.*?-->")
_ANCHOR = re.compile(r"<!--\s*(kb:\S+?)\s*-->")
_CODE_SPAN = re.compile(r"(`+).+?\1")
_HEADING = re.compile(r" {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*")
_CLOSING_HASHES = re.compile(r"(?:^|[ \t]+)#+$")
_FENCE = re.compile(r" {0,3}(`{3,}|~{3,})(.*)")


@dataclass(frozen=True)
class Heading:
    line: int  # counted from 0
    level: int
    text: str


@dataclass(frozen=True)
class Anchor:
    name: str
    line: int  # counted from 0
    #: The heading whose section this is, or None for a block up to the next heading.
    heading: Heading | None


@dataclass(frozen=True)
class Plan:
    lines: list[str]
    headings: list[Heading]
    anchors: list[Anchor]
    #: Each heading's line to the line its section starts on: the first anchor on a
    #: line of its own before it, or the heading itself.
    starts: dict[int, int]

    def end(self, anchor: Anchor) -> int:
        """The first line past the anchor's section: where the next one starts."""

        heading = anchor.heading
        start, level = (anchor.line, 6) if heading is None else (heading.line, heading.level)
        for found in self.headings:
            if found.line > start and found.level <= level:
                return self.starts[found.line]
        return len(self.lines)


def _front_matter_end(lines: Sequence[str]) -> int:
    if not lines or lines[0].rstrip() != "---":
        return 0
    return next(
        (index + 1 for index in range(1, len(lines)) if lines[index].rstrip() in {"---", "..."}),
        0,
    )


def _heading(line: str, index: int) -> Heading | None:
    found = _HEADING.fullmatch(line)
    if found is None:
        return None
    text = _COMMENT.sub("", found.group(2) or "").strip()
    return Heading(index, len(found.group(1)), _CLOSING_HASHES.sub("", text).strip())


def _anchor_names(line: str) -> list[str]:
    """The anchors of a line outside its code spans, each a comment of its own."""

    comments = _COMMENT.findall(_CODE_SPAN.sub("", line))
    return [found[1] for found in map(_ANCHOR.fullmatch, comments) if found is not None]


def parse(markdown: str) -> Plan:
    """The headings and anchors of a Markdown text, outside code and front matter."""

    # Line breaks as Markdown and an editor count them: `splitlines` also breaks at a
    # form feed or a line separator, and the numbers would drift from the file's.
    lines = _LINE_BREAK.split(markdown)
    if lines[-1] == "":
        lines.pop()
    headings: list[Heading] = []
    anchors: list[Anchor] = []
    waiting: list[tuple[str, int]] = []  # anchors on lines of their own, for the next block
    fence: tuple[str, int] | None = None
    for index in range(_front_matter_end(lines), len(lines)):
        line = lines[index]
        marker = _FENCE.fullmatch(line)
        if fence is not None:
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= fence[1]:
                fence = fence if marker[2].strip() else None
            continue
        if marker is not None:
            fence = (marker[1][0], len(marker[1]))
            continue
        heading = _heading(line, index)
        names = _anchor_names(line)
        if heading is None and not _COMMENT.sub("", line).strip():
            # Blank, or comments alone: nothing the viewer draws, so no block takes anchors.
            waiting.extend((name, index) for name in names)
            continue
        if heading is not None:
            headings.append(heading)
        names_here = [*waiting, *((name, index) for name in names)]
        anchors.extend(Anchor(name, at, heading) for name, at in names_here)
        waiting = []
    anchors.extend(Anchor(name, at, None) for name, at in waiting)
    starts = {heading.line: heading.line for heading in headings}
    for anchor in anchors:
        if anchor.heading is not None:
            starts[anchor.heading.line] = min(starts[anchor.heading.line], anchor.line)
    return Plan(lines, headings, sorted(anchors, key=lambda anchor: anchor.line), starts)


def _refused(code: str, message: str, **detail: object) -> api.PlanningHttpError:
    # Only the MCP surface calls this, and it sends the body alone: the status is unused.
    return api.PlanningHttpError(400, code, message, detail)


def _the_anchor(plan: Plan, name: str, path: str) -> Anchor:
    named = [anchor for anchor in plan.anchors if anchor.name == name]
    if len(named) > 1:
        lines = [anchor.line + 1 for anchor in named]
        raise _refused(
            "anchor_repeated", f"{name} appears {len(named)} times in {path}", lines=lines
        )
    if not named:
        known = sorted({anchor.name for anchor in plan.anchors})
        closest = difflib.get_close_matches(name, known, n=CLOSEST, cutoff=0)
        said = f"; the closest are {', '.join(closest)}" if closest else "; it has no kb: anchors"
        raise _refused("anchor_missing", f"{path} has no {name}{said}", closest=closest)
    return named[0]


def _cut(plan: Plan, start: int, end: int) -> int:
    """Where the answer stops: the section's end, or the last subsection start that fits.

    With no subsection starting inside the limit, it stops at the last whole line
    that fits, and always after the first line.
    """

    total, fits = 0, end
    for index in range(start, end):
        total += len(plan.lines[index].encode("utf-8")) + 1
        if total > SECTION_LIMIT:
            fits = max(index, start + 1)
            break
    if fits == end:
        return end
    blocks = {anchor.line for anchor in plan.anchors if anchor.heading is None}
    starts = blocks | set(plan.starts.values())
    return max((line for line in starts if start < line <= fits), default=fits)


def _section(plan: Plan, anchor: Anchor) -> dict[str, object]:
    end = plan.end(anchor)
    stop = _cut(plan, anchor.line, end)
    shown = plan.lines[anchor.line : stop]
    while shown and not shown[-1].strip():
        shown.pop()
    answer: dict[str, object] = {
        "anchor": anchor.name,
        "heading": anchor.heading.text if anchor.heading is not None else None,
        "lines": [anchor.line + 1, anchor.line + len(shown)],
        "markdown": "\n".join(shown),
        "truncated": stop < end,
    }
    if stop < end:
        rest = (later.name for later in plan.anchors if stop <= later.line < end)
        answer["continue_at"] = next(rest, None)
        answer["next_line"] = stop + 1
    return answer


def _outline(plan: Plan, within: Anchor | None) -> dict[str, object]:
    start, end = (0, len(plan.lines)) if within is None else (within.line, plan.end(within))
    listed = [anchor for anchor in plan.anchors if start <= anchor.line < end]
    rows = [
        {
            "anchor": anchor.name,
            "heading": anchor.heading.text if anchor.heading is not None else None,
            "level": anchor.heading.level if anchor.heading is not None else None,
            "line": anchor.line + 1,
            "lines": plan.end(anchor) - anchor.line,
        }
        for anchor in listed[:OUTLINE_LIMIT]
    ]
    return {"outline": rows, "truncated": len(listed) > OUTLINE_LIMIT}


def _space_identity(conn: sqlite3.Connection, key: str) -> str:
    """The space's exact identity, the value `GET /api/documents/resolve` takes."""

    scope = str(read_store_metadata(conn)["data_scope_id"])
    return str(space_binding.for_key(scope, key)["resource_id"])


def _read(conn: sqlite3.Connection, space_key: str, path: str) -> dict[str, object]:
    """The file as the viewer reads it: resolved from the space, then read in its project."""

    try:
        [found] = documents.resolve_paths(_space_identity(conn, space_key), [path])
        if found["status"] in {"file", "directory"}:
            return documents.read_markdown(str(found["project"]), str(found["relative"]))
    except documents.DocumentError as error:
        raise _refused(error.code, f"{path}: {error.code}", **error.details) from error
    code = "not_found" if found["status"] == "missing" else str(found.get("code", found["status"]))
    raise _refused(code, f"{path}: {code}")


def _target(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> tuple[str, str]:
    """The space key and the source a call names: an item's, or a space's and a source."""

    if arguments.get("id") is not None:
        if arguments.get("space") is not None or arguments.get("source") is not None:
            raise model.PlanningError("pass id, or space with source, not both")
        row = read_model.item_row(conn, arguments["id"])
        if not row["source"]:
            raise _refused("no_source", f"{arguments['id']} has no source")
        space = service.get_planning_space(conn, str(row["planning_space_id"]))
        return str(space["key"]), str(row["source"])
    if arguments.get("space") is None or arguments.get("source") is None:
        raise model.PlanningError("pass id, or space with source")
    named = model.text_field(arguments["space"], "space", limit=read_model.SPACE_REFERENCE_LIMIT)
    space = service.get_planning_space(conn, named)
    source = arguments["source"]
    if isinstance(source, str):
        # A link to a passage carries its words after the anchor, and they are not the source.
        source = source.partition(":~:")[0]
    return str(space["key"]), model.text_field(source, "source", limit=model.MAX_SOURCE)


def get_plan_section(conn: sqlite3.Connection, arguments: Mapping[str, object]) -> object:
    """One section, or with `outline` the anchors in it or in the whole file."""

    outline = arguments.get("outline", False)
    if not isinstance(outline, bool):
        raise model.PlanningError("outline must be true or false")
    space_key, source = _target(conn, arguments)
    path, _, name = source.partition("#")
    if not path or (name and not name.startswith("kb:")):
        raise model.PlanningError(f"source {source} is not path#kb:anchor")
    if not name and not outline:
        raise model.PlanningError(f"source {source} names no #kb: anchor; outline lists them")
    document = _read(conn, space_key, path)
    plan = parse(str(document["markdown"]))
    found = {key: document[key] for key in ("project", "path", "revision")}
    if not name:
        return {**found, **_outline(plan, None)}
    anchor = _the_anchor(plan, name, path)
    return {**found, **(_outline(plan, anchor) if outline else _section(plan, anchor))}


#: The schema's own arguments; `id` and `space` are the ones every planning tool shares.
PROPERTIES: dict[str, object] = {
    "source": {
        "type": "string",
        "maxLength": model.MAX_SOURCE,
        "description": "The plan and its anchor, as docs/plan.md#kb:a7f3; with space.",
    },
    "outline": {
        "type": "boolean",
        "description": "List the anchors in the section, or in the file when source names"
        " none, with heading, level, line and lines.",
    },
}
DESCRIPTION = (
    "Read one section of a Markdown plan by its kb: anchor, from its heading to the next"
    " heading of the same or higher level. Name an item (id), whose source is read, or"
    f" space and source. Over {SECTION_LIMIT // 1024} KiB the answer stops before a"
    " subsection: truncated, continue_at the anchor to read next."
)
