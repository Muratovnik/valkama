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
the record's tokens of each kind go to the request's sources in fractions of a token (`Split`).
A row makes its parts whole when it is read, against its own tokens, the largest remainders
taking the odd ones, so the parts of every row add up to it kind by kind. Its cost goes the same
way in whole millionths of a dollar, each source weighed by what its tokens of each kind cost at
the request's prices (`kind_prices`). A request that lands on two rows splits between them as its
tokens do.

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
from operator import itemgetter

from .usage_prices import kind_prices
from .usage_sources import (
    ADVISOR,
    ALL_SKILLS,
    BASE,
    CALL,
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
#: Millionths of a dollar in a dollar: a part's cost is whole millionths.
MICROS = 1_000_000
#: Less than this many tokens is rounding, not a part of the context.
_TINY = 1e-6


@dataclass(slots=True)
class Share:
    """One part's numbers in one segment row."""

    tokens: dict[str, int] = field(default_factory=dict)
    #: Its cost in whole millionths of a dollar; None while the row has no price.
    micros: int | None = None
    #: How many of its tokens the split by characters gave.
    estimated: int = 0
    #: The records that brought it, their characters, and the tokens they added.
    calls: int = 0
    chars: int = 0
    appended: int = 0


#: The kinds a row's part holds, in the order of its numbers (`Split.values`): first those
#: its context is made of, in the order of `Context.acc`, then its own output. Then come its
#: estimated tokens, its cost weight, and the records, characters and tokens its gap added.
_SLOTS = ("cached_read", "input", "cache_write_5m", "cache_write_1h", "output", "reasoning")
_SLOT = {kind: index for index, kind in enumerate(_SLOTS)}
_ESTIMATED, _WEIGHT, _RECORDS, _CHARS, _APPENDED = 6, 7, 8, 9, 10
_WIDTH = 11
_BLANK = (0.0,) * _WIDTH
#: A live source's tokens, of its `[tokens, estimated]`.
_TOKENS = itemgetter(0)


@dataclass(slots=True)
class Split:
    """One row's parts while its records are read, in fractions of a token.

    Each part is `_WIDTH` numbers in `values`, from where `index` says: its tokens of each
    kind of `_SLOTS`, its estimated tokens, what its tokens cost at their requests' prices,
    which its micros follow, and what its gap added. One list for all of them, as a row
    may have a part for every source of its run, and each object more is one more the
    garbage collector walks. `settled` makes them whole against the row's own totals, the
    largest remainders taking the odd ones, so the row's parts add up to it kind by kind
    and in cost. A `Context` adds what the live tokens read since the last flush late
    (`Context.flush`).
    """

    index: dict[PartKey, int] = field(default_factory=dict)
    values: list[float] = field(default_factory=list)
    #: The row's cost in whole millionths, record by record; None while none had a price.
    micros: int | None = None

    def at(self, target: PartKey) -> int:
        """Where a part's numbers start, a new part's made empty."""

        at = self.index.get(target)
        if at is None:
            at = self.index[target] = len(self.values)
            self.values.extend(_BLANK)
        return at

    def add(
        self, target: PartKey, kind: str, amount: float, estimated: float, weight: float
    ) -> None:
        at = self.at(target)
        values = self.values
        values[at + _SLOT[kind]] += amount
        values[at + _ESTIMATED] += estimated
        values[at + _WEIGHT] += weight

    def amounts(self) -> dict[PartKey, dict[str, float]]:
        """Each part's tokens of each kind, in fractions of a token."""

        values = self.values
        return {
            target: {
                kind: values[at + slot] for slot, kind in enumerate(_SLOTS) if values[at + slot]
            }
            for target, at in self.index.items()
        }

    def saved(self) -> list:
        """The split as JSON, for a later chunk that reads its row back from the store:
        each part's key in the order of its numbers, then the numbers and the micros."""

        return [[list(target) for target in self.index], list(self.values), self.micros]

    @classmethod
    def restored(cls, saved: Sequence) -> Split:
        """A split `saved` gave, number for number."""

        targets, values, micros = saved
        index = {
            (str(k), s, p, None if v is None else int(v)): at * _WIDTH
            for at, (k, s, p, v) in enumerate(targets)
        }
        if len(values) != len(index) * _WIDTH:
            raise ValueError("a saved split whose numbers do not fit its parts")
        return cls(index, [float(value) for value in values], micros)

    @classmethod
    def unread(cls, tokens: Mapping[str, int], cost: float | None) -> Split:
        """A row's split when the reading that wrote its tokens kept none: all of them
        `unattributed` because the transcript was not read again (`NOT_REREAD`)."""

        split = cls()
        target: PartKey = (UNATTRIBUTED, NOT_REREAD, None, None)
        at = split.at(target)
        for kind, count in tokens.items():
            split.values[at + _SLOT[kind]] += count
        split.values[at + _WEIGHT] = cost or 0.0
        split.micros = None if cost is None else round(cost * MICROS)
        return split

    def settled(self, totals: Mapping[str, int], micros: int | None = None) -> dict[PartKey, Share]:
        """Whole parts whose tokens add up to `totals`, the row's own, kind by kind, and
        whose micros add up to `micros`, by default what the records said (`self.micros`).
        """

        values = self.values
        shares = {target: Share() for target in self.index}
        targets = list(self.index)
        starts = list(self.index.values())
        for slot, kind in enumerate(_SLOTS):
            weights = [values[at + slot] for at in starts]
            if not any(weights):
                continue
            for target, unit in zip(targets, apportion(totals.get(kind, 0), weights), strict=True):
                if unit:
                    shares[target].tokens[kind] = unit
        for target, at in self.index.items():
            share = shares[target]
            # Each kind's whole tokens are apportioned and the estimate rounded on its own, so
            # a part's estimate could pass its tokens by the odd ones the kinds lost: it is
            # some of them, at most all (`reasoning` is part of `output`).
            whole = sum(count for kind, count in share.tokens.items() if kind != "reasoning")
            share.estimated = min(round(values[at + _ESTIMATED]), whole)
            share.calls = round(values[at + _RECORDS])
            share.chars = round(values[at + _CHARS])
            share.appended = round(values[at + _APPENDED])
        if micros is None:
            micros = self.micros
        if micros is not None and shares:
            weights = [values[at + _WEIGHT] for at in starts]
            if sum(weights) <= 0:
                weights = [sum(values[at : at + _ESTIMATED]) for at in starts]
            for target, unit in zip(targets, apportion(micros, weights), strict=True):
                shares[target].micros = unit
        return shares


@dataclass(slots=True)
class _Layout:
    """How the records of one request are charged.

    The live tokens before its gap (`before`) take `old` of each read token per live token
    and `rewrite` of each sent or written one; what is new takes its own tokens times
    `read_new` and `fresh_new`. `read_total` and `fresh_total` are what those add up to.
    `new` is what the request adds to the live tokens, each source as `[tokens, estimated
    tokens, records, characters, tokens its records added]`, until its first record is
    charged.
    """

    before: float
    old: float
    rewrite: float
    read_new: float
    fresh_new: float
    read_total: float
    fresh_total: float
    version: int | None
    new: dict[Key, list] | None = None
    notes: tuple[str, ...] = ()

    def saved(self) -> list:
        """What a later chunk charges its later records by: they carry output alone."""

        return [self.version, list(self.notes)]

    @classmethod
    def restored(cls, saved: list) -> _Layout:
        version, notes = saved[0], saved[-1]
        return cls(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, version, None, tuple(notes))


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
    exact = [left * max(weight, 0.0) / whole for weight in weights]
    units = [int(value) for value in exact]
    # Each unit is its exact share less a fraction, so fewer than `count` are left over.
    rest = left - sum(units)
    if rest > 0:
        for index in heapq.nlargest(rest, range(count), key=lambda at: exact[at] - units[at]):
            units[index] += 1
    return units if total > 0 else [-unit for unit in units]


def _same_shares(first: Mapping[str, int], second: Mapping[str, int]) -> bool:
    """Whether two listings give every skill the same share."""

    whole, other = sum(first.values()), sum(second.values())
    if not whole or not other:
        return whole == other
    return all(
        first.get(name, 0) * other == second.get(name, 0) * whole
        for name in first.keys() | second.keys()
    )


#: `Context.acc` holds, after the four kinds of `_SLOTS` a request's context is made of, what
#: each estimated live token read, what each live token was rewritten as, and its cost weight.
_EST_READ, _EST_REWRITE, _COST = 4, 5, 6
_ZERO = (0.0,) * 7


class Context:
    """One run's context composition: `see` every step, and the ledger calls the rest.

    The live tokens before a request's gap take its read and rewritten tokens by their
    shares, each the same fraction of every live token. Those fractions add up in `acc`,
    and every live source's part is charged to the row only when the row being charged
    changes or the context is flushed: its tokens times the fractions. Tokens that join
    meanwhile take off first what the fractions so far would give them. A request then
    costs what its gap holds, whatever the context holds.
    """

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
        #: What the live tokens add up to.
        self.total: float = sum(value[0] for value in self.live.values())
        #: The listing versions this reading made, each with its skills' characters, for the
        #: caller to keep; a later chunk starts with none.
        self.versions: list[tuple[int, dict[str, int]]] = []
        #: The row the live tokens' fractions are charged to, and the fractions themselves.
        self.row: Split | None = None
        self.acc: list[float] = list(_ZERO)
        #: Each source's part, but the listing's, whose version changes: one tuple each.
        self.targets: dict[Key, PartKey] = {}
        #: The request whose new tokens join the live ones after its first record.
        self.pending: _Layout | None = None

    def state(self) -> dict:
        """What the next chunk of the run goes on from, as JSON, every row charged first.

        Its numbers are whole: a run read in chunks splits as one read at once does.
        """

        self.flush()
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

    # -- the live tokens' part of each row ---------------------------------------

    def flush(self) -> None:
        """Charge every live source's part so far to its row: the rows' parts are whole."""

        self._join()
        self._charge_all()

    def _charge_all(self) -> None:
        """Every live source's part of the fractions, to the row; they start again at zero.

        The one loop a row's change or a flush costs per source.
        """

        row, acc = self.row, self.acc
        if row is not None and any(acc):
            read, sent, five, hour, est_read, est_rewrite, cost = acc
            index, values = row.index, row.values
            targets = self.targets
            for key, (tokens, estimated) in self.live.items():
                target = targets.get(key) or self._target(key)
                at = index.get(target)
                if at is None:
                    at = index[target] = len(values)
                    values.extend(_BLANK)
                values[at] += tokens * read
                values[at + 1] += tokens * sent
                values[at + 2] += tokens * five
                values[at + 3] += tokens * hour
                values[at + 6] += est_read * estimated + est_rewrite * tokens
                values[at + 7] += cost * tokens
        self.acc = list(_ZERO)

    def _use(self, row: Split) -> None:
        """Make `row` the one the live tokens' fractions go to, charging the one before."""

        if row is not self.row:
            self._charge_all()
            self.row = row

    def _offset(self, key: Key, tokens: float, estimated: float, sign: float) -> None:
        """`sign` times what `tokens` of `key` would take of the fractions so far, to the
        row: taken off before they join, a source's later charge counts only what they
        took since; added before the listing's version changes, it charges the old one."""

        acc, row = self.acc, self.row
        if row is None:
            return
        at = row.at(self._target(key))
        values = row.values
        for slot in range(4):
            values[at + slot] += sign * tokens * acc[slot]
        values[at + _ESTIMATED] += sign * (acc[_EST_READ] * estimated + acc[_EST_REWRITE] * tokens)
        values[at + _WEIGHT] += sign * acc[_COST] * tokens

    def _target(self, key: Key) -> PartKey:
        """The part a live source's tokens go to: the listing's by its version now."""

        if key == _LISTING:
            return (*key, self.version or None)
        target = self.targets[key] = (*key, None)
        return target

    def _join(self) -> None:
        """Add the last request's new tokens to the live ones, each charged to now first."""

        if self.pending is not None:
            self._absorb(None, {}, self.pending, ())

    def _absorb(
        self,
        split: Split | None,
        notes: MutableMapping[str, int],
        layout: _Layout,
        shares: Sequence[tuple[int, float, float]],
    ) -> None:
        """A request's first record, after its live tokens' share accrued: in one pass over
        what the request adds, its `shares` of each kind `(slot, per token, price)` and what
        its gap brought go to `split`, and each source joins the live tokens."""

        self.pending = None
        new, layout.new = layout.new or {}, None
        live, targets, row = self.live, self.targets, self.row
        acc = self.acc
        accrued = row is not None and any(acc)
        version = layout.version
        for key, (tokens, estimated, records, chars, added) in new.items():
            whole = tokens > _TINY
            if split is not None and (records or chars or added or (shares and whole)):
                target = (
                    (*key, version) if key == _LISTING else targets.get(key) or self._target(key)
                )
                at = split.at(target)
                values = split.values
                values[at + _RECORDS] += records
                values[at + _CHARS] += chars
                values[at + _APPENDED] += added
                if whole:
                    for slot, share, price in shares:
                        amount = tokens * share
                        values[at + slot] += amount
                        values[at + _ESTIMATED] += estimated * share
                        values[at + _WEIGHT] += amount * price
            if not whole:
                continue
            if accrued and row is not None:
                # What the fractions so far would give them comes off first (`_offset`).
                at = row.at(targets.get(key) or self._target(key))
                values = row.values
                values[at] -= tokens * acc[0]
                values[at + 1] -= tokens * acc[1]
                values[at + 2] -= tokens * acc[2]
                values[at + 3] -= tokens * acc[3]
                values[at + 6] -= acc[_EST_READ] * estimated + acc[_EST_REWRITE] * tokens
                values[at + 7] -= acc[_COST] * tokens
            known = live.get(key)
            if known is None:
                live[key] = [tokens, estimated]
            else:
                known[0] += tokens
                known[1] += estimated
        # Summed afresh, as a later chunk sums them: a running total would drift from it.
        self.total = sum(map(_TOKENS, live.values()))
        for note in layout.notes:
            notes[note] = notes.get(note, 0) + 1

    # -- what the records bring ------------------------------------------------

    def see(self, step: Step) -> None:
        """Take what a step's records put into the context, before the clock reads it."""

        if self.pending is not None:
            self._join()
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
            listed = self.live.get(_LISTING) if any(self.acc) else None
            if listed is not None:
                # What the listing's tokens took so far is the version before's.
                self._offset(_LISTING, listed[0], listed[1], 1.0)
            self.version += 1
            if listed is not None:
                self._offset(_LISTING, listed[0], listed[1], -1.0)
            self.versions.append((self.version, dict(skills)))
        self.skills = skills

    def replayed(self) -> None:
        """A request this run counted before came again: the records before it were its."""

        self._join()
        self.gap = {}
        self.compacted = False

    # -- a request -------------------------------------------------------------

    def request(
        self, request: str | None, parts: Sequence[Part], edits: Sequence[str] = ()
    ) -> None:
        """Lay a new request out over the context, from its first record's usage."""

        self._join()
        key = self._key(request, new=True)
        executor = None
        for part in parts:
            if not part.advisor:
                executor = part
                break
        if executor is None:
            self._remember(key, _Layout(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, None, None))
            return
        tokens = executor.tokens
        get = tokens.get
        sent = get(_READ, 0) + get("input", 0) + get("cache_write_5m", 0) + get("cache_write_1h", 0)
        context = float(executor.context if executor.context is not None else sent)
        start = self.last is None or self.compacted
        if start:
            carried = self._carried() if self.last is not None else {}
            self._charge_all()
            self.live = carried
            self.total = sum(value[0] for value in carried.values())
            previous = 0.0
        else:
            previous = float(self.last[1]) if self.last else 0.0
        before = self.total
        growth = context - before - previous
        new: dict[Key, list] = {}
        if previous > _TINY:
            new[_OUTPUT] = [previous, 0.0, 0, 0, round(previous)]
        given = self._split(growth, start) if growth >= 0 else self._estimates()
        gap = self.gap
        for source, tokens_given, estimated in given:
            entry = gap.get(source)
            records, chars = (int(entry[1]), int(entry[0])) if entry is not None else (0, 0)
            new[source] = [tokens_given, estimated, records, chars, round(tokens_given)]
        notes: list[str] = []
        if growth < 0:
            # A shrink takes off the live tokens: what they took so far is charged first.
            self._charge_all()
            removal = -growth + sum(value for _, value, _ in given)
            notes.append(self._shrink(self.live, new, removal, edits))
            self.live = {key: value for key, value in self.live.items() if value[0] > _TINY}
            before = self.total = sum(value[0] for value in self.live.values())
        read = tokens.get(_READ, 0) * context / sent if sent else 0.0
        layout = self._layout(before, new, read, notes)
        self.last, self.last_request = [context, 0], key
        self.gap, self.compacted, self.cold = {}, False, False
        self.pending = layout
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
        self, before: float, new: dict[Key, list], read: float, notes: list[str]
    ) -> _Layout:
        """Which sources a request's read tokens go to, and which its written and sent ones."""

        new_total = sum(value[0] for value in new.values())
        if read <= before:
            if before - read > 0.5:
                notes.append(PARTIAL_HIT)
            old = read / before if before > 0 else 0.0
            rewrite, read_new, fresh_new = 1.0 - old, 0.0, 1.0
        else:
            over = min((read - before) / new_total, 1.0) if new_total > 0 else 0.0
            old, rewrite, read_new, fresh_new = 1.0, 0.0, over, 1.0 - over
        return _Layout(
            before,
            old,
            rewrite,
            read_new,
            fresh_new,
            before * old + new_total * read_new,
            before * rewrite + new_total * fresh_new,
            self.version or None,
            new,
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
        split: Split,
        notes: MutableMapping[str, int],
        request: str | None,
        part: Part,
        tokens: Mapping[str, int],
        cost: float | None,
        before: float | None,
        *,
        at: float | None = None,
    ) -> None:
        """What one record of a request adds to a row, into the row's `split` and `notes`.

        `tokens` is what the record adds of each kind, `cost` the request's cost so far and
        `before` what the record before it said.
        """

        prices = (kind_prices(part.model, part.tokens, at=at) if cost is not None else None) or {}
        if part.advisor:
            target: PartKey = (ADVISOR, subject(part.model), ADVISOR, None)
            for kind, count in tokens.items():
                if count:
                    split.add(target, kind, count, 0.0, count * prices.get(kind, 0.0))
        else:
            key = self._key(request)
            layout = self.open.get(key)
            if key == self.last_request and self.last is not None:
                self.last[1] += tokens.get("output", 0)
            spread: list[tuple[int, int, float]] = []
            for kind, count in tokens.items():
                if not count:
                    continue
                price = prices.get(kind, 0.0)
                if kind in _OWN:
                    split.add(_OUTPUT_PART, kind, count, 0.0, count * price)
                elif layout is None:
                    split.add(
                        (UNATTRIBUTED, UNKNOWN_REQUEST, None, None), kind, count, 0.0, count * price
                    )
                else:
                    spread.append((_SLOT[kind], count, price))
            if layout is None:
                pass
            elif layout.new is not None:
                self._absorb(split, notes, layout, self._spread(split, layout, spread))
            elif spread:
                self._spread_live(split, spread)
        if cost is not None:
            micros = round(cost * MICROS) - (round(before * MICROS) if before is not None else 0)
            split.micros = (split.micros or 0) + micros

    def _spread(
        self, split: Split, layout: _Layout, spread: Sequence[tuple[int, int, float]]
    ) -> list[tuple[int, float, float]]:
        """A first record's tokens of the context's kinds, each `(slot, count, price)`: the
        live tokens' share accrues as a fraction of each (`acc`); what each new token takes,
        `(slot, per token, price)`, is for `_absorb`."""

        shares: list[tuple[int, float, float]] = []
        for slot, count, price in spread:
            if slot == 0:
                old, fresh, total = layout.old, layout.read_new, layout.read_total
            else:
                old, fresh, total = layout.rewrite, layout.fresh_new, layout.fresh_total
            if total <= _TINY:
                split.add(
                    (UNATTRIBUTED, NO_RECORDS, None, None), _SLOTS[slot], count, 0.0, count * price
                )
                continue
            unit = count / total
            if old and layout.before > 0:
                self._use(split)
                self._accrue(slot, unit * old, price)
            if fresh:
                shares.append((slot, unit * fresh, price))
        return shares

    def _spread_live(self, split: Split, spread: Sequence[tuple[int, int, float]]) -> None:
        """Tokens of the context's kinds in a later record of a request, over every live
        source by its share, estimated: a request's records repeat its first one's."""

        for slot, count, price in spread:
            if self.total <= _TINY:
                split.add(
                    (UNATTRIBUTED, NO_RECORDS, None, None), _SLOTS[slot], count, 0.0, count * price
                )
                continue
            self._use(split)
            self.acc[_EST_REWRITE] += count / self.total
            self.acc[slot] += count / self.total
            self.acc[_COST] += count / self.total * price

    def _accrue(self, slot: int, fraction: float, price: float) -> None:
        """What each live token takes of a record's tokens of one kind: read ones keep the
        live tokens' estimate, rewritten ones are estimates."""

        acc = self.acc
        acc[slot] += fraction
        acc[_EST_READ if slot == 0 else _EST_REWRITE] += fraction
        acc[_COST] += fraction * price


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
