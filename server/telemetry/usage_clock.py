"""What was work between two records of one run, and what was not.

The gap between neighbouring records counts as work, except:

| Left out as | When |
|---|---|
| `human` | a turn ended and the next thing is a person's prompt, or a service record the model replies to with nothing of the run's own running (below); a question to a person (`AskUserQuestion`, `request_user_input`) from its call to its answer; a notice that waits for the person (`attention` with a type in `hooks.turns.ASKS`, or with none) until the call goes on |
| `subagent` | a turn ended and the next thing is a subagent's notice or message, or a foreground subagent call. That time is in the subagent's own segments. A subagent with no transcript of its own has nobody else to carry it, so it counts here instead |
| `parent` | in a subagent's or a child thread's run only (`child`), a turn ended and the next thing starts a turn its main agent started (`Step.by_parent`): a Claude coordinator's message, a Codex turn an agent started, a reviewer thread's, or one whose client names nobody. A run of a session's own keeps `human` and `subagent` for these |
| `background` | a turn ended and the run's own background work ended the pause: a notice naming one of its background commands, or a keep-warm wake or a service record the model replies to while one of them runs (below) |
| `external` | after `system/api_error` until the next reply, and a model wait over `MODEL_WAIT_LIMIT_SECONDS` |
| `gap` | a hole between liveness intervals, the end of a run with an unanswered tool call, or the time from a notice to another input before the notice showed any activity |

A record that keeps the books (`usage_steps.SERVICE`: a stop hook's summary, a hook's
message, a reminder the client writes, a compaction's boundary, a keep-warm wake) is
nobody's input. Within `_ENDING_SECONDS` of the last record it is more of the ending. Later
a keep-warm wake ends the pause before it (below), and any other such record ends nothing:
the step after it decides (`Clock.served`). An input, a person's prompt, a subagent's
message or a notice, ends the pause by its own rule, as if the record were not there; a
client writes such a record the moment it hands an input over, such as the reminder of the
tools used before a compaction that comes just before a subagent's message. The model's
reply after it means the record itself ended the pause, which then takes the class a wake
would give it, and the reply is work, not a person's turn.

Time with no tick to read has no `gap` of its own but the limit of `liveness`, so a client
closed while a reply was due reads as `external` there. It stays out of the work either way.

A notice can start a turn whose first reply never arrives. Bookkeeping records can
appear even while that turn produces nothing. The clock leaves the wait open until a
reply, tool result or API failure confirms activity, or another input ends the wait as
`gap`. Machine liveness alone says nothing about whether the run took up the notice.

A script counts while the turn waits for it: the gap from a tool call to its result does.
A background command goes on after its result, the clock holds it in `background` from
its start, and the turn may end meanwhile. A pause, with no call open and the turn over,
takes the class of the step that ends it (`Clock._paused`), and that is the rule for every
run, a session's own and a subagent's, Claude's and Codex's:

- `background` when the step is the run's own background work speaking: a notice naming
  one of the commands the clock holds (its last notice, or a Monitor's event), or a
  keep-warm wake, or a service record the model replies to, while the clock holds one of
  them. A subagent run in the background with no transcript of its own counts as such a
  command (`_counts_as_script`): nobody else carries its time.
- `subagent` when such a wake or service record comes while the clock holds only the run's
  own background subagents.
- `human` when the step is a notice that its command was lost when its client exited
  (`Step.lost`), as a resume is a person's.
- Otherwise the class the pause has without background work: a person's prompt is
  `human`, an own subagent's notice `subagent`, a coordinator's message `parent`, and a
  service record that ends the pause, a wake's or one the model replies to, `human`.

There is no limit, and nothing is rewritten later: a pause is decided when the step that
ends it is read, a pause cut by several wakes piece by piece, and a command that never
sends a notice leaves the pause to whatever ends it. A notice, a lost one included, and a
TaskStop result end the command they name (`Background.advance`); one naming nothing the clock
holds, such as the second record a client writes of one notice or a notice about another
run's task, changes nothing. A Codex rollout says nothing of background work, so there
every pause keeps its class.

Time only moves forward. A record older than the newest one seen moves nothing, and one
over `LATE_SECONDS` older changes no state either: a resume writes old records again
under their old time, and every one of those was over a minute behind. Of 270,000
assistant records that held for all but 218, which are counted but take no time. A late
notice (`usage_steps.NOTIFIED`) still ends the command it names, and moves no time:
ending one only takes it out of `background`, so a resume's rewrite of a notice already
read changes nothing, and one not read yet names a command that did end then.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable

from . import liveness
from .usage_ledger import Ledger

# The classes of time are named with the timeline's words (`usage_states`).
from .usage_states import BACKGROUND, EXTERNAL, GAP, HUMAN, PARENT, SUBAGENT, WORK
from .usage_steps import (
    AGENT,
    ASKING,
    FAILURE,
    NOTICE,
    NOTIFIED,
    PEER,
    PROMPT,
    REPLY,
    RESULT,
    SCRIPT,
    SERVICE,
    SETTING,
    Step,
)

LEFT_OUT = (HUMAN, SUBAGENT, PARENT, BACKGROUND, EXTERNAL, GAP)

#: A model wait longer than this is a failure outside the work. Of 272 waits over 100 s,
#: 255 ended within 600 s with a median of 13,408 output tokens for those under 300 s;
#: none ended between 600 s and 900 s; the 17 over 900 s had a median of 264 tokens.
MODEL_WAIT_LIMIT_SECONDS = 600.0
LATE_SECONDS = 60.0
#: A turn's end is written over a few records, hooks running between them. Of 2,224 ends
#: followed by a stop hook's summary, the longest took 20 s, and of 805 followed by another
#: reply, 3 took over a minute. A record later than this is not more of the ending: a person
#: came back, and it may be a rollout's next turn, which need not say it started.
_ENDING_SECONDS = 60.0

_MOST_BACKGROUND = 64

_IDLE = "idle"
_BUSY = "busy"
_FINISHING = "finishing"
#: A turn ended and a service record came after it: what comes next may be the model's
#: answer to what that record handed it.
_SERVED = "served"
_NOTICE_PENDING = "notice_pending"
_FAILED = "failed"
#: The phases in which nothing is expected of the model.
_ENDED = (_IDLE, _FINISHING, _SERVED)


class Background(dict[str, dict]):
    """Live calls keyed by call id, in the order kept in the clock's saved state."""

    def linked(self, step: Step, *, late: bool) -> str | None:
        # A late enqueue still reports completion. Other late rows can be replayed history.
        if step.kind != NOTIFIED and (late or step.kind not in (NOTICE, RESULT)):
            return None
        for link in step.links:
            if link in self:
                return link
            for call, entry in self.items():
                if entry.get("task") == link:
                    return call
        return None

    def advance(self, step: Step, linked: str | None, *, late: bool) -> None:
        if linked is not None and step.final:
            del self[linked]
        if step.kind == RESULT and not late:
            for call, entry in step.background.items():
                self[call] = {**entry, "at": step.at}
                while len(self) > _MOST_BACKGROUND:
                    del self[next(iter(self))]


class Clock:
    """One run's reader of time. `feed` it steps and marks in order; `state` is all it keeps."""

    def __init__(
        self,
        state: dict,
        coverage: liveness.Coverage,
        ledger: Ledger,
        keeps_transcript: Callable[[str], bool],
        *,
        child: bool = False,
        sink: Callable[[float, float, str], None] | None = None,
    ) -> None:
        self.high: float | None = state.get("high")
        self.first: float | None = state.get("first")
        self.phase: str = state.get("phase", _IDLE)
        self.asking: bool = state.get("asking", False)
        self.open: dict[str, str] = state.get("open", {})
        #: When the only calls left open became questions to a person. A client
        #: can make such a call without sending an attention hook.
        self.question_since: float | None = state.get("question_since")
        self.background = Background(state.get("background", {}))
        self.linked: str | None = None
        #: The moment of the latest service record after the ending's minute while the step
        #: after it has yet to decide the pause it falls in (see the module); a step that
        #: moves the clock decides it.
        self.served: float | None = state.get("served")
        self.left_out: dict[str, float] = {
            **dict.fromkeys(LEFT_OUT, 0.0),
            **state.get("left_out", {}),
        }
        self.coverage = coverage
        self.ledger = ledger
        self.keeps_transcript = keeps_transcript
        #: Whether this is a subagent's or a child thread's run, which has a main agent.
        self.child = child
        #: Who hears each stretch of time as the clock decides it (`_tell`); nobody by default.
        self.sink = sink
        self._handlers: dict[str, Callable[[Step], None]] = {
            SERVICE: self._on_service,
            NOTIFIED: self._on_notified,
            NOTICE: self._on_notice,
            PEER: self._on_peer,
            PROMPT: self._on_prompt,
            RESULT: self._on_result,
            REPLY: self._on_reply,
            FAILURE: self._on_failure,
        }

    def state(self) -> dict:
        return {
            "high": self.high,
            "first": self.first,
            "phase": self.phase,
            "asking": self.asking,
            "open": self.open,
            "question_since": self.question_since,
            "background": self.background,
            "served": self.served,
            "left_out": self.left_out,
        }

    def feed(self, step: Step) -> None:
        late = self.high is not None and step.at < self.high - LATE_SECONDS
        self.linked = self.background.linked(step, late=late)
        if step.kind == SETTING:
            self._on_setting(step)
            return
        if self.high is None:
            self.first = self.high = step.at
            self.ledger.new_turn(step.at)
        elif late:
            self.ledger.count(step)
            self.background.advance(step, self.linked, late=True)
            return
        # What a record says it ran under holds for the time up to it: a reply's effort is
        # the effort its model worked with since the last record.
        self.ledger.configure(step.settings)
        self._handlers[step.kind](step)
        self.background.advance(step, self.linked, late=False)
        if not self.open:
            self.question_since = None
        elif step.calls or step.closed:
            if set(self.open.values()) != {ASKING}:
                self.question_since = None
            elif self.question_since is None:
                self.question_since = step.at
        # After the record's own handling: one that starts a turn opens its window there.
        self.ledger.see(step)

    def _on_setting(self, step: Step) -> None:
        """A record that says what the work after it runs under, and nothing else.

        The time up to it ran under what was said before. It is no record of the work, so
        it measures nothing and moves no wait: the ledger cuts a row at its moment when
        the time is measured past it (`Ledger.cut`). Before the first record it only sets
        what the run starts under. A late one is a resume writing old records again and
        says nothing about now.
        """

        if self.high is None:
            self.ledger.configure(step.settings)
        elif step.at >= self.high - LATE_SECONDS:
            self.ledger.cut(max(step.at, self.high), step.settings)

    def mark_write(self, at: float, item: str) -> None:
        """The agent wrote to `item`: what came before it in this turn goes there."""

        if self.phase in (_BUSY, _FAILED):
            self._to(at, self._running_class(at))
        self.ledger.wrote(item)

    def mark_attention(self, at: float) -> None:
        """A client asked a person for something while a call waits: time stops counting."""

        if self.open:
            self._to(at, self._tools_class(()))
            self.asking = True

    def _to(self, at: float, klass: str) -> None:
        self.served = None
        start = self.high
        if start is not None and at > start:
            self._span(start, at, klass)
            self.high = at
        self.ledger.reach(at)

    def _span(self, start: float, end: float, klass: str) -> None:
        parts, dark = self.coverage.split(start, end)
        if klass == WORK:
            for part_start, part_end, quality in parts:
                self.ledger.work(part_start, part_end, quality)
            self.left_out[GAP] += dark
            if self.sink is not None:
                _tell(self.sink, start, end, WORK, [(part[0], part[1]) for part in parts])
            return
        holes = self.coverage.holes_within(start, end)
        self.left_out[GAP] += holes if klass != GAP else end - start
        if klass != GAP:
            self.left_out[klass] += end - start - holes
        if self.sink is not None:
            if klass == GAP:
                self.sink(start, end, GAP)
            else:
                _tell(self.sink, start, end, klass, self._seen(start, end))

    def _seen(self, start: float, end: float) -> list[tuple[float, float]]:
        """What of `start`..`end` lies outside the holes, as `_span` counts it for a pause."""

        seen, cursor = [], start
        for hole_start, hole_end in self.coverage.holes(start, end):
            if hole_start > cursor:
                seen.append((cursor, hole_start))
            cursor = hole_end
        if cursor < end:
            seen.append((cursor, end))
        return seen

    def _counts_as_script(self, entry: dict) -> bool:
        return entry["kind"] == SCRIPT or not self.keeps_transcript(str(entry.get("task")))

    def _running_class(self, at: float) -> str:
        """What the time since the last record is, with something still expected of the model."""

        if self.open:
            return self._tools_class(())
        if self.phase == _FAILED:
            return EXTERNAL
        start = self.high if self.high is not None else at
        return EXTERNAL if at - start > MODEL_WAIT_LIMIT_SECONDS else WORK

    def _tools_class(self, finished_agents: Iterable[str]) -> str:
        kinds = set(self.open.values())
        if self.asking:
            return HUMAN
        if SCRIPT in kinds:
            return WORK
        if AGENT in kinds:
            lost = any(not self.keeps_transcript(agent) for agent in finished_agents)
            return WORK if lost else SUBAGENT
        return HUMAN

    def _paused(self, call: str | None, *, lost: bool = False, wake: bool = False) -> str | None:
        """What the run's own background work makes of the pause a step ends; None when the
        step is not that work speaking and the pause keeps its class (see the module).

        `call` is the background call the step names that the clock holds, if any, `lost`
        whether it says that call was lost, and `wake` whether the step woke the run: a
        keep-warm wake, or a service record the model replies to. The one place a pause's
        background class is decided, for a notice, a wake and a service record alike.
        """

        if lost:
            return HUMAN
        if call is not None:
            return BACKGROUND if self._counts_as_script(self.background[call]) else None
        if wake and self.background:
            if any(self._counts_as_script(entry) for entry in self.background.values()):
                return BACKGROUND
            return SUBAGENT
        return None

    def _came_back(self, at: float) -> bool:
        """Whether a turn that said it ended has gone quiet for longer than ending takes."""

        return (
            self.phase in (_FINISHING, _SERVED)
            and self.high is not None
            and (at - self.high > _ENDING_SECONDS)
        )

    def _on_service(self, step: Step) -> None:
        if self.phase == _NOTICE_PENDING:
            return
        if self.phase == _IDLE:
            self.phase = _SERVED
            return
        if self.phase in (_FINISHING, _SERVED):
            if not self._came_back(step.at):
                # Within the ending's minute it is more of the ending.
                self._to(step.at, WORK)
            elif step.wake:
                self._woke(step.at)
            else:
                # Nobody's input after the ending: the step after it decides the pause.
                self.served = step.at
                return
            self.phase = _SERVED
            return
        self._to(step.at, self._running_class(step.at))

    def _woke(self, at: float) -> None:
        """Something that is no input woke the run at `at` and ended the pause there."""

        self._to(at, self._paused(None, wake=True) or HUMAN)

    def _on_notified(self, step: Step) -> None:
        call = self.linked
        if call is None:
            # Nothing the clock holds: the second record of a notice already heard, or
            # another run's task. The record that starts the turn ends the pause.
            return
        if self.phase in _ENDED:
            klass = self._paused(call, lost=step.lost)
            if klass is not None:
                self._to(step.at, klass)
        elif self.phase != _NOTICE_PENDING:
            self._to(step.at, self._running_class(step.at))

    def _input(self, step: Step, klass: str) -> None:
        """Something that starts a turn arrived, and the time before it was `klass`."""

        # The latest moment read before this record, which is the last of the turn it ends.
        last = self.high
        self._to(step.at, klass)
        self.phase = _BUSY
        self.asking = False
        self.ledger.new_turn(step.at, last)

    def _on_notice(self, step: Step) -> None:
        call = self.linked
        if self.open:
            self._to(step.at, self._tools_class(()))
        else:
            if self.phase == _NOTICE_PENDING:
                klass = GAP
            elif self.phase in _ENDED:
                klass = self._paused(call, lost=step.lost, wake=step.wake) or SUBAGENT
            else:
                script = call is not None and self._counts_as_script(self.background[call])
                klass = WORK if script else SUBAGENT
            self._input(step, klass)
            self.phase = _NOTICE_PENDING

    def _waited(self, step: Step, otherwise: str) -> str:
        """What the wait before an input that starts a turn was: its main agent's in a child
        run when it may have started the turn, `otherwise` else."""

        return PARENT if self.child and step.by_parent else otherwise

    def _on_peer(self, step: Step) -> None:
        if self.open:
            self._to(step.at, self._tools_class(()))
        else:
            klass = GAP if self.phase == _NOTICE_PENDING else self._waited(step, SUBAGENT)
            self._input(step, klass)

    def _on_prompt(self, step: Step) -> None:
        interrupted = bool(self.open) or self.phase == _NOTICE_PENDING
        klass = GAP if interrupted else self._waited(step, HUMAN)
        self.open = {}
        self._input(step, klass)

    def _on_result(self, step: Step) -> None:
        if self.open:
            self._to(step.at, self._tools_class(step.agents))
        elif self.phase in _ENDED:
            self._to(step.at, HUMAN)
        else:
            self._to(step.at, self._running_class(step.at))
        for call in step.closed:
            self.open.pop(call, None)
        self.phase = _BUSY
        self.asking = False

    def _on_reply(self, step: Step) -> None:
        if self.served is not None:
            # The model answers a service record no input followed: that record ended the
            # pause, as a wake does.
            self._woke(self.served)
            self.phase = _SERVED
        if self.phase == _SERVED:
            # The model answers what the service record handed it: its own turn, which
            # starts at that record.
            klass = self._running_class(step.at)
            self.ledger.new_turn(self.high if self.high is not None else step.at, self.high)
            self._to(step.at, klass)
        elif self.phase == _IDLE or self._came_back(step.at):
            self._input(step, HUMAN)
        elif step.synthetic:
            self._to(step.at, EXTERNAL)
        elif self.phase == _FINISHING:
            self._to(step.at, WORK)
        elif self.open:
            self._to(step.at, self._tools_class(()))
        else:
            self._to(step.at, self._running_class(step.at))
        self.ledger.count(step)
        if step.ends_turn:
            # Nothing can be outstanding once the model has closed its turn.
            self.open = {}
        self.open.update(step.calls)
        self.phase = _FINISHING if step.ends_turn else _BUSY
        self.asking = False

    def _on_failure(self, step: Step) -> None:
        if self.phase in _ENDED:
            return
        self._to(step.at, self._running_class(step.at))
        if not self.open:
            self.phase = _FAILED


def _tell(
    sink: Callable[[float, float, str], None],
    start: float,
    end: float,
    klass: str,
    kept: list[tuple[float, float]],
) -> None:
    """Tell the sink a stretch piece by piece: what counts as `klass`, and the rest as `gap`.

    The pieces are the ones `_span` adds up, so what the sink hears of each class sums to
    what the clock and the ledger keep: the timeline divides the clock's time, it does not
    judge it again (L1).
    """

    cursor = start
    for kept_start, kept_end in kept:
        if kept_start > cursor:
            sink(cursor, kept_start, GAP)
        if kept_end > kept_start:
            sink(kept_start, kept_end, klass)
        cursor = max(cursor, kept_end)
    if cursor < end:
        sink(cursor, end, GAP)
