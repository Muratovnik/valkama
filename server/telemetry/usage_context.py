"""How each request splits by what its model's context holds: the context composition.

A run is one transcript, and a context stretch its requests between two compactions. Every
request's context is measured, `input + cached_read + cache_write`, and the growth between two
requests, `context(k) - context(k-1) - output(k-1)`, is what the records between them added
(`Step.sources`, named by `usage_sources`). `Context` keeps the live tokens of each source of the
stretch (class, subject and part, and how many of those tokens are estimated) and lays every
request out over them by token kind:

- The gap's growth goes to its sources: all of it to one source, measured; to several by
  characters times the source's rate (`RATES`), normalized to the growth, estimated; and to
  `unattributed`/`no_records` when no record explains it. Output records are not among them:
  the previous request's `output` tokens stand for its response.
- The first request of a stretch is its base, every source by characters times rate. What they
  leave goes to `base/system` when a Claude run starts with no request shape, to a Codex
  compaction's summary, whose text is encrypted, and to `unattributed` when the context came
  from where this run cannot see: a fork's (`inherited`), or a run read before this kept its
  context (`not_reread`). A compaction keeps a Claude stretch's base, whose system text and tool
  schemas are no messages, and a Codex one's base instructions.
- A Claude request shape names the whole base every time it changes: only what grew since the
  shape before is new.
- Negative growth is a context the client shrank. The request's `context_management.edits` say
  what went: `clear_thinking_*` from `output`, `clear_tool_uses_*` from `tool` by its shares,
  and what they cannot cover from every source by its share, estimated. A shrink no edit names
  comes off every source and marks its request (`SHRUNK_WITHOUT_EDIT`).
- What a request read from the cache follows the live tokens before its gap; what it wrote and
  sent goes to what is new, the gap's sources and the previous response. A part of the earlier
  context it wrote again, a partial hit or a miss, follows the live tokens, estimated, and marks
  the request (`PARTIAL_HIT`). Read tokens keep the basis of what they read.
- Its own output, reasoning included, is `output/response`, measured. An advisor's part is one
  `advisor` part named by its model and not split.

The ledger charges each record of a request to the segment row it adds to (`Ledger.count`), and
the record's tokens of each kind go to the request's sources in whole tokens, the largest
remainders taking the odd ones, so the parts of every request add up to it kind by kind. Its
cost goes the same way in whole millionths of a dollar, each source weighed by what its tokens
of each kind cost at the request's prices (`kind_prices`). A request that lands on two rows
splits between them as its tokens do.

The skill listing is one part, `skill/*/listing`, named by its version: the set of each skill's
share of the listing in the context. A skill's characters are those of its lines in every
listing since the last compaction; the first full listing after a compaction replaces them.
A version is new when the shares change, numbered from 1 in the run (`Context.versions`).

`Context.state` is JSON for the run's row, beside the clock's. It grows with the number of
sources and skills, not of records, and holds classes, short subjects and numbers: no text.
"""

from __future__ import annotations

import heapq
from collections.abc import Callable, Mapping, MutableMapping, Sequence
from dataclasses import dataclass, field

from .usage_prices import kind_prices
from .usage_sources import (
    ALL_SKILLS,
    BASE,
    CALL,
    CLASSES,
    COMPACTION,
    HOOK,
    LISTING,
    OUTPUT,
    PART_BASE,
    REINSERT,
    REMINDER,
    RESPONSE,
    SKILL,
    TOOL,
    UNATTRIBUTED,
    Listing,
    subject,
)
from .usage_steps import Part, Step
from .usage_targets import CLAUDE, CODEX

#: The class of an advisor's part, which the transcript's records do not name.
ADVISOR = "advisor"
#: Every class a part can have.
PART_CLASSES = CLASSES | {ADVISOR}

#: Why tokens are unattributed, as the subject of their part.
NO_RECORDS = "no_records"
NOT_REREAD = "not_reread"
INHERITED = "inherited"
#: Tokens of a request whose layout this reading no longer holds (`_OPEN_REQUESTS`).
UNKNOWN_REQUEST = "unknown_request"

#: What marks a request, counted by row in `notes`.
PARTIAL_HIT = "partial_hit"
SHRUNK = "shrunk"
SHRUNK_WITHOUT_EDIT = "shrunk_without_edit"

#: Tokens per character, by client and by what a source is (`_kind`): medians of growth over
#: characters across gaps with one source of 200 characters or more, as the context-composition
#: design measured them. Claude Code's are Opus's of a week, which Haiku and Fable stay within
#: 6 % of. An attachment the parser sizes by its JSON bytes and a reminder take the attachment
#: rate; any other text the plain one. A model family that needs its own rates takes a key of
#: `FAMILY_RATES`, whose rates stand over its client's.
RATES: dict[str, dict[str, float]] = {
    CLAUDE: {
        "shell": 0.426,
        "read": 0.403,
        "edit": 0.421,
        "web": 0.397,
        "mcp": 0.507,
        "skill": 0.321,
        "hook": 0.286,
        "attachment": 0.30,
        "base": 0.352,
        "text": 0.377,
    },
    CODEX: {"shell": 0.226, "mcp": 0.300, "skill": 0.213, "text": 0.226},
}
FAMILY_RATES: dict[tuple[str, str], dict[str, float]] = {}

_TOOL_KINDS = {
    "Bash": "shell",
    "PowerShell": "shell",
    "exec": "shell",
    "Read": "read",
    "Grep": "read",
    "Glob": "read",
    "LS": "read",
    "Edit": "edit",
    "MultiEdit": "edit",
    "Write": "edit",
    "NotebookEdit": "edit",
    "WebFetch": "web",
    "WebSearch": "web",
}

Key = tuple[str, str | None, str | None]
#: A part as a row holds it: class, subject, part and, for the listing alone, its version.
PartKey = tuple[str, str | None, str | None, int | None]
#: One source's weight in a request's layout and the share of it that is estimated.
Weight = tuple[Key, float, float]

_OUTPUT: Key = (OUTPUT, RESPONSE, RESPONSE)
_OUTPUT_PART: PartKey = (*_OUTPUT, None)
_SYSTEM: Key = (BASE, "system", PART_BASE)
_LISTING: Key = (SKILL, ALL_SKILLS, LISTING)
_READ = "cached_read"
_FRESH = ("input", "cache_write_5m", "cache_write_1h")
_OWN = ("output", "reasoning")
_CLEAR_THINKING = "clear_thinking"
_CLEAR_TOOL_USES = "clear_tool_uses"
#: Layouts kept for later records of their requests. Only the newest few get any, and those
#: past the first carry output alone, which needs no layout.
_OPEN_REQUESTS = 4
_MICROS = 1_000_000
#: Less than this many tokens is rounding, not a part of the context.
_TINY = 1e-6


@dataclass(slots=True)
class Share:
    """One part's numbers in one segment row."""

    tokens: dict[str, int] = field(default_factory=dict)
    #: Its cost in whole millionths of a dollar; None while no priced token reached it.
    micros: int | None = None
    #: How many of its tokens the split by characters gave.
    estimated: int = 0
    #: The records that brought it, their characters, and the tokens they added.
    calls: int = 0
    chars: int = 0
    appended: int = 0


@dataclass(slots=True)
class _Layout:
    """How the records of one request are charged."""

    read: list[Weight]
    fresh: list[Weight]
    version: int | None
    #: What the gap added, `(key, records, characters, tokens)`, until its first record.
    appended: list[tuple[Key, int, int, int]] | None = None
    notes: tuple[str, ...] = ()

    def saved(self) -> list:
        return [
            [[*key, weight, estimated] for key, weight, estimated in self.read],
            [[*key, weight, estimated] for key, weight, estimated in self.fresh],
            self.version,
            None if self.appended is None else [[*key, *rest] for key, *rest in self.appended],
            list(self.notes),
        ]

    @classmethod
    def restored(cls, saved: list) -> _Layout:
        read, fresh, version, appended, notes = saved
        return cls(
            [((k, s, p), w, e) for k, s, p, w, e in read],
            [((k, s, p), w, e) for k, s, p, w, e in fresh],
            version,
            None if appended is None else [((k, s, p), c, h, a) for k, s, p, c, h, a in appended],
            tuple(notes),
        )


def _kind(key: Key) -> str:
    """What a source is for its rate."""

    klass, named, part = key
    if klass == TOOL:
        if named is not None and named.startswith("mcp:"):
            return "mcp"
        return _TOOL_KINDS.get(named or "", "text")
    if klass == SKILL:
        return "skill" if part in (CALL, REINSERT) else "text"
    if klass == HOOK:
        return "hook"
    if klass in (REMINDER, UNATTRIBUTED):
        return "attachment"
    return "base" if klass == BASE else "text"


def apportion(total: int, weights: Sequence[float]) -> list[int]:
    """`total` in whole units by `weights`, the largest remainders taking the odd ones.

    The units add up to `total` exactly. Weights that add up to nothing give it all to the
    first of the largest.
    """

    count = len(weights)
    if count == 0 or total == 0:
        return [0] * count
    whole = sum(weights)
    if whole <= 0:
        units = [0] * count
        units[max(range(count), key=lambda index: weights[index])] = total
        return units
    left = -total if total < 0 else total
    exact = [left * weight / whole for weight in weights]
    units = [int(value) for value in exact]
    # Each unit is its exact share less a fraction, so fewer than `count` are left over.
    rest = left - sum(units)
    if rest > 0:
        for index in heapq.nlargest(rest, range(count), key=lambda at: exact[at] - units[at]):
            units[index] += 1
    return units if total > 0 else [-unit for unit in units]


def _merged(*maps: Mapping[Key, list[float]]) -> dict[Key, list[float]]:
    merged: dict[Key, list[float]] = {}
    for found in maps:
        for key, (tokens, estimated) in found.items():
            if tokens <= _TINY:
                continue
            known = merged.setdefault(key, [0.0, 0.0])
            known[0] += tokens
            known[1] += estimated
    return merged


def _same_shares(first: Mapping[str, int], second: Mapping[str, int]) -> bool:
    """Whether two listings give every skill the same share."""

    whole, other = sum(first.values()), sum(second.values())
    if not whole or not other:
        return whole == other
    return all(
        first.get(name, 0) * other == second.get(name, 0) * whole
        for name in first.keys() | second.keys()
    )


class Context:
    """One run's context composition: `see` every step, and the ledger calls the rest."""

    def __init__(
        self,
        state: Mapping[str, object] | None,
        client: str,
        *,
        cold: bool = False,
        family: str | None = None,
    ) -> None:
        saved: Mapping = state if isinstance(state, Mapping) else {}
        self.client = client
        self.rates = {
            **RATES[CLAUDE if client != CODEX else CODEX],
            **FAMILY_RATES.get((client, family or ""), {}),
        }
        #: The live tokens of the stretch, and how many of them are estimated.
        self.live: dict[Key, list[float]] = {
            (k, s, p): [float(t), float(e)] for k, s, p, t, e in saved.get("live", [])
        }
        #: The sources since the last request: characters, records, whether estimated.
        self.gap: dict[Key, list] = {
            (k, s, p): [int(c), int(n), bool(e)] for k, s, p, c, n, e in saved.get("gap", [])
        }
        self.compacted: bool = bool(saved.get("compacted", False))
        #: The last request's context and its output so far; None before the first.
        self.last: list[float] | None = saved.get("last")
        self.last_request: str | None = saved.get("last_request")
        #: Whether this reading began after the run's start, with no context kept from before.
        self.cold: bool = bool(saved.get("cold", cold))
        self.inherited: bool = bool(saved.get("inherited", False))
        #: The characters of each part of the last Claude request shape, by subject.
        self.base: dict[str, int] = dict(saved.get("base", {}))
        listing = saved.get("listing", {})
        self.version: int = int(listing.get("version", 0))
        self.skills: dict[str, int] = dict(listing.get("skills", {}))
        self.reset: bool = bool(listing.get("reset", True))
        self.open: dict[str, _Layout] = {
            key: _Layout.restored(value) for key, value in saved.get("open", {}).items()
        }
        self.anonymous: int = int(saved.get("anonymous", 0))
        #: The listing versions this reading made, each with its skills' characters, for the
        #: caller to keep; a later chunk starts with none.
        self.versions: list[tuple[int, dict[str, int]]] = []

    def state(self) -> dict:
        """What the next chunk of the run goes on from, as JSON.

        Its numbers are whole: a run read in chunks splits as one read at once does.
        """

        return {
            "live": [[*key, t, e] for key, (t, e) in self.live.items()],
            "gap": [[*key, *entry] for key, entry in self.gap.items()],
            "compacted": self.compacted,
            "last": self.last,
            "last_request": self.last_request,
            "cold": self.cold,
            "inherited": self.inherited,
            "base": self.base,
            "listing": {"version": self.version, "skills": self.skills, "reset": self.reset},
            "open": {key: layout.saved() for key, layout in self.open.items()},
            "anonymous": self.anonymous,
        }

    # -- what the records bring ------------------------------------------------

    def see(self, step: Step) -> None:
        """Take what a step's records put into the context, before the clock reads it."""

        for source in step.sources:
            klass = source.klass
            if klass == OUTPUT:
                continue
            if klass == COMPACTION:
                self.compacted = self.reset = True
            if source.listing is not None:
                self._fold(source.listing)
            chars = source.chars
            if klass == BASE and self.client == CLAUDE:
                named = source.subject or ""
                known = self.base.get(named, 0)
                self.base[named] = chars
                chars -= known
                if chars <= 0:
                    continue
            key = (klass, source.subject, source.part)
            entry = self.gap.get(key)
            if entry is None:
                self.gap[key] = [chars, 1, source.estimated]
            else:
                entry[0] += chars
                entry[1] += 1
                entry[2] = entry[2] or source.estimated

    def _fold(self, listing: Listing) -> None:
        if self.reset and not listing.delta:
            skills = dict(listing.skills)
        else:
            skills = dict(self.skills)
            for name, chars in listing.skills.items():
                skills[name] = skills.get(name, 0) + chars
        self.reset = False
        if self.version == 0 or not _same_shares(skills, self.skills):
            self.version += 1
            self.versions.append((self.version, dict(skills)))
        self.skills = skills

    def replayed(self) -> None:
        """A request this run counted before came again: the records before it were its."""

        self.gap = {}
        self.compacted = False

    # -- a request -------------------------------------------------------------

    def request(
        self, request: str | None, parts: Sequence[Part], edits: Sequence[str] = ()
    ) -> None:
        """Lay a new request out over the context, from its first record's usage."""

        key = self._key(request, new=True)
        executor = next((part for part in parts if not part.advisor), None)
        if executor is None:
            self._remember(key, _Layout([], [], None))
            return
        tokens = executor.tokens
        sent = tokens.get(_READ, 0) + sum(tokens.get(kind, 0) for kind in _FRESH)
        context = float(executor.context if executor.context is not None else sent)
        start = self.last is None or self.compacted
        if start:
            old = self._carried() if self.last is not None else {}
            previous = 0.0
        else:
            old = self.live
            previous = float(self.last[1]) if self.last else 0.0
        growth = context - sum(value[0] for value in old.values()) - previous
        new: dict[Key, list[float]] = {}
        if previous > _TINY:
            new[_OUTPUT] = [previous, 0.0]
        given = self._split(growth, start) if growth >= 0 else self._estimates()
        appended = []
        for source, tokens_given, estimated in given:
            known = new.setdefault(source, [0.0, 0.0])
            known[0] += tokens_given
            known[1] += estimated
            entry = self.gap.get(source, (0, 0, False))
            appended.append((source, int(entry[1]), int(entry[0]), round(tokens_given)))
        if previous > _TINY:
            appended.append((_OUTPUT, 0, 0, round(previous)))
        notes: list[str] = []
        if growth < 0:
            # A shrink takes off the live tokens, so it works on a copy of them.
            old = {key: list(value) for key, value in old.items()}
            removal = -growth + sum(value for _, value, _ in given)
            notes.append(self._shrink(old, new, removal, edits))
        read = tokens.get(_READ, 0) * context / sent if sent else 0.0
        layout = self._layout(old, new, read, notes)
        layout.appended = appended
        self.live = _merged(old, new)
        self.last, self.last_request = [context, 0], key
        self.gap, self.compacted, self.cold = {}, False, False
        self._remember(key, layout)

    def _key(self, request: str | None, *, new: bool = False) -> str:
        if request is not None:
            return request
        if new:
            self.anonymous += 1
        return f"#{self.anonymous}"

    def _carried(self) -> dict[Key, list[float]]:
        """What a compaction leaves of the stretch's base (see the module)."""

        return {
            key: list(value)
            for key, value in self.live.items()
            if key[0] == BASE and (self.client == CLAUDE or key == _SYSTEM)
        }

    def _rate(self, key: Key) -> float:
        rates = self.rates
        return rates.get(_kind(key), rates["text"])

    def _split(self, growth: float, start: bool) -> list[tuple[Key, float, float]]:
        """The gap's growth by source: `(source, tokens, estimated tokens)`."""

        gap = self.gap
        taker: Key | None = None
        if start:
            if self.last is None and self.cold:
                taker = (UNATTRIBUTED, NOT_REREAD, None)
            elif self.last is None and self.inherited:
                taker = (UNATTRIBUTED, INHERITED, None)
            elif self.last is None and self.client == CLAUDE:
                if not any(key[0] == BASE for key in gap):
                    taker = _SYSTEM
            summary = next(
                (key for key, e in gap.items() if key[0] == COMPACTION and not e[0]), None
            )
            if summary is not None:
                taker = summary
        if taker is None and not gap:
            return [((UNATTRIBUTED, NO_RECORDS, None), growth, 0.0)] if growth > _TINY else []
        weights = [(key, entry[0] * self._rate(key)) for key, entry in gap.items() if key != taker]
        whole = sum(weight for _, weight in weights)
        if taker is not None:
            scale = min(1.0, growth / whole) if whole > 0 else 0.0
            given = [(key, weight * scale, weight * scale) for key, weight in weights]
            rest = growth - sum(value for _, value, _ in given)
            return [*given, (taker, rest, rest)]
        if len(weights) == 1:
            key = weights[0][0]
            return [(key, growth, growth if gap[key][2] else 0.0)]
        if whole <= 0:
            weights = [(key, 1.0) for key, _ in weights]
            whole = float(len(weights))
        return [(key, growth * weight / whole, growth * weight / whole) for key, weight in weights]

    def _estimates(self) -> list[tuple[Key, float, float]]:
        """The gap's sources by characters alone, when the context shrank around them."""

        return [
            (key, entry[0] * self._rate(key), entry[0] * self._rate(key))
            for key, entry in self.gap.items()
        ]

    def _shrink(
        self,
        old: dict[Key, list[float]],
        new: dict[Key, list[float]],
        removal: float,
        edits: Sequence[str],
    ) -> str:
        """Take what the client dropped off the context; the note it gives the request."""

        selections: list[Callable[[Key], bool]] = []
        if _CLEAR_THINKING in edits:
            selections.append(lambda key: key[0] == OUTPUT)
        if _CLEAR_TOOL_USES in edits:
            selections.append(lambda key: key[0] == TOOL)
        for select in selections:
            removal -= _take(old, new, select, removal, estimated=False)
            if removal <= _TINY:
                break
        if removal > _TINY:
            _take(old, new, lambda _key: True, removal, estimated=True)
        return SHRUNK if selections else SHRUNK_WITHOUT_EDIT

    def _layout(
        self,
        old: dict[Key, list[float]],
        new: dict[Key, list[float]],
        read: float,
        notes: list[str],
    ) -> _Layout:
        """Which sources a request's read tokens go to, and which its written and sent ones."""

        before = sum(value[0] for value in old.values())
        fresh_total = sum(value[0] for value in new.values())
        reads: dict[Key, list[float]] = {}
        fresh: dict[Key, list[float]] = {}

        def put(into: dict[Key, list[float]], key: Key, tokens: float, estimated: float) -> None:
            if tokens <= _TINY:
                return
            known = into.setdefault(key, [0.0, 0.0])
            known[0] += tokens
            known[1] += estimated

        if read <= before:
            hit = read / before if before > 0 else 0.0
            if before - read > 0.5:
                notes.append(PARTIAL_HIT)
            for key, (tokens, estimated) in old.items():
                put(reads, key, tokens * hit, estimated * hit)
                put(fresh, key, tokens * (1 - hit), tokens * (1 - hit))
            for key, (tokens, estimated) in new.items():
                put(fresh, key, tokens, estimated)
        else:
            over = (read - before) / fresh_total if fresh_total > 0 else 0.0
            over = min(over, 1.0)
            for key, (tokens, estimated) in old.items():
                put(reads, key, tokens, estimated)
            for key, (tokens, estimated) in new.items():
                put(reads, key, tokens * over, estimated * over)
                put(fresh, key, tokens * (1 - over), estimated * (1 - over))
        return _Layout(
            [(key, t, min(1.0, e / t)) for key, (t, e) in reads.items()],
            [(key, t, min(1.0, e / t)) for key, (t, e) in fresh.items()],
            self.version or None,
            notes=tuple(notes),
        )

    def _remember(self, key: str, layout: _Layout) -> None:
        self.open.pop(key, None)
        self.open[key] = layout
        while len(self.open) > _OPEN_REQUESTS:
            del self.open[next(iter(self.open))]

    # -- a record of a request -------------------------------------------------

    def charge(
        self,
        parts: MutableMapping[PartKey, Share],
        notes: MutableMapping[str, int],
        request: str | None,
        part: Part,
        tokens: Mapping[str, int],
        cost: float | None,
        before: float | None,
    ) -> None:
        """What one record of a request adds to a row, into the row's `parts` and `notes`.

        `tokens` is what the record adds of each kind, `cost` the request's cost so far and
        `before` what the record before it said.
        """

        given: dict[PartKey, dict[str, int]] = {}
        estimated: dict[PartKey, float] = {}
        key = self._key(request)
        layout = None if part.advisor else self.open.get(key)

        def give(target: PartKey, kind: str, count: int, basis: float) -> None:
            spent = given.setdefault(target, {})
            spent[kind] = spent.get(kind, 0) + count
            estimated[target] = estimated.get(target, 0.0) + count * basis

        if part.advisor:
            target: PartKey = (ADVISOR, subject(part.model), ADVISOR, None)
            for kind, count in tokens.items():
                if count:
                    give(target, kind, count, 0.0)
        else:
            if key == self.last_request and self.last is not None:
                self.last[1] += tokens.get("output", 0)
            for kind, count in tokens.items():
                if not count:
                    continue
                if kind in _OWN:
                    give(_OUTPUT_PART, kind, count, 0.0)
                    continue
                weights = (
                    None if layout is None else (layout.read if kind == _READ else layout.fresh)
                )
                if not weights or layout is None:
                    reason = UNKNOWN_REQUEST if layout is None else NO_RECORDS
                    give((UNATTRIBUTED, reason, None, None), kind, count, 0.0)
                    continue
                _spread(given, estimated, kind, count, weights, layout.version)
        micros = None
        if cost is not None:
            micros = round(cost * _MICROS) - (round(before * _MICROS) if before is not None else 0)
        costs = _costs(given, micros, part) if micros else {}
        for target in given.keys() | costs.keys():
            share = parts.get(target)
            if share is None:
                share = parts[target] = Share()
            for kind, count in given.get(target, {}).items():
                share.tokens[kind] = share.tokens.get(kind, 0) + count
            share.estimated += round(estimated.get(target, 0.0))
            if micros is not None:
                share.micros = (share.micros or 0) + costs.get(target, 0)
        if layout is not None and layout.appended is not None:
            for source, records, chars, added in layout.appended:
                target = _part_key(source, layout.version)
                share = parts.get(target)
                if share is None:
                    share = parts[target] = Share()
                share.calls += records
                share.chars += chars
                share.appended += added
            layout.appended = None
            for note in layout.notes:
                notes[note] = notes.get(note, 0) + 1


def _spread(
    given: dict[PartKey, dict[str, int]],
    estimated: dict[PartKey, float],
    kind: str,
    count: int,
    weights: Sequence[Weight],
    version: int | None,
) -> None:
    """`count` tokens of `kind` over a layout's sources, into `given` and `estimated`.

    The hot loop of a reading: a request's first record spreads each kind over every live
    source, some fifty in a long run.
    """

    units = apportion(count, [weight for _, weight, _ in weights])
    for (source, _weight, basis), unit in zip(weights, units, strict=True):
        if not unit:
            continue
        target = (*source, version) if source == _LISTING else (*source, None)
        spent = given.get(target)
        if spent is None:
            given[target] = {kind: unit}
            estimated[target] = unit * basis
        else:
            spent[kind] = spent.get(kind, 0) + unit
            estimated[target] += unit * basis


def _costs(
    given: Mapping[PartKey, Mapping[str, int]], micros: int, part: Part
) -> dict[PartKey, int]:
    """A record's cost over the parts its tokens went to, each weighed by its tokens' prices."""

    if not given:
        return {_OUTPUT_PART: micros}
    if len(given) == 1:
        return {next(iter(given)): micros}
    prices = kind_prices(part.model, part.tokens) or {}
    targets = list(given)
    weights = [
        sum(count * prices.get(kind, 0.0) for kind, count in given[target].items())
        for target in targets
    ]
    if sum(weights) <= 0:
        weights = [float(sum(given[target].values())) for target in targets]
    return dict(zip(targets, apportion(micros, weights), strict=True))


def _part_key(key: Key, version: int | None) -> PartKey:
    return (*key, version if key == _LISTING else None)


def _take(
    old: dict[Key, list[float]],
    new: dict[Key, list[float]],
    select: Callable[[Key], bool],
    amount: float,
    *,
    estimated: bool,
) -> float:
    """Take up to `amount` tokens off the selected sources by their shares; what was taken.

    What is left of a source keeps its basis when one source gives it all; otherwise the
    tokens taken are a split by shares, and its estimated tokens grow by them.
    """

    entries = [
        value
        for found in (old, new)
        for key, value in found.items()
        if value[0] > _TINY and select(key)
    ]
    available = sum(value[0] for value in entries)
    taken = min(amount, available)
    if taken <= _TINY:
        return 0.0
    split = estimated or len(entries) > 1
    for value in entries:
        removed = taken * value[0] / available
        kept = value[0] - removed
        basis = value[1] / value[0]
        value[0] = kept
        value[1] = min(kept, kept * basis + (removed if split else 0.0))
    return taken
