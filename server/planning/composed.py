"""The texts the service composes for a person, each with a key and the values it is made of.

Some texts the owner reads are written by Valkama itself, not by an agent: the prompt
of a question a waiting write asks (a goal an agent proposes, a task it files in a goal,
a cancel, a close, a put-off, a change of a goal's steps, a group of findings), the
question a put-off that came back asks, what the summary of agent decisions says
was decided, the condition of a watch, how a watch ended and the question a fired watch
asks. They are stored in English, and an agent reads that text through the tools as it
always did. Beside it the service stores a key and the values the text is made of, so the
interface can say the same in the reader's language from its own catalogue, never by
parsing the English: `work_item_requests.prompt_key` and `prompt_values`,
`agent_decisions.what_key` and `what_values`, `work_item_watches.outcome_key` and
`outcome_values`. A row written before them has neither, and is shown as its text. A
watch's condition is composed each time it is read, from the watch's own row, so it needs
no stored key.

The line under an option that says what choosing it does is composed the same way, from
the action the option carries, and stored beside it (`ACTIONS`).

This module is the one definition of each key: `QUESTIONS`, `DECISIONS`, `WATCHES`, `WAITS`,
`SEEN`, `CHECK_ERRORS`, `OUTCOMES`, `OUTCOME_ACTS` and `ACTIONS` name every key with the values
it carries, and `question`, `decision`, `watch`, `wait`, `seen`, `check_error`, `outcome`,
`outcome_act` and `action` refuse a key not named there or values other than its own. The
values are what the words need -- references, counts, titles, a state's key, an agent's own reason or summary as it wrote it, lists
of them -- never a fragment of English already put into words.
`docs/connection-contract.md` («Texts the service composes») gives the same list.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

#: The prompts of the questions the service asks, by key, each with the values it carries.
#:
#: - `task_filed`, `task_moved_in`: an agent files the task `reference` in the accepted
#:   goal `goal`, or moves it there; `title` is the task's.
#: - `task_moved_to`: an agent moves the task lying in `goal` to the state whose key is
#:   `state`.
#: - `goal_proposed`: an agent proposes the goal; `goal_came_back`: a goal came back from
#:   being put off.
#: - `put_off_asked`: an agent puts off an accepted goal or stage (`kind`, `goal` or
#:   `stage`) until `until`, a day, a time or a reference, or `comments`, a count of new
#:   comments, or both, whichever comes first; the one not named is null. `reason` is
#:   the agent's, and `then` what is done once it comes back, `work` or `ask`.
#:   `put_off_when_asked`: the same where it also waits for the condition `when`, as
#:   `WATCHES` composes it, `{key, values}`, and `until` is the day it comes back at the latest.
#: - `put_off_when_came`: the wait of `reference` for its condition is over, with the
#:   `outcome` as `OUTCOMES` composes it, `{key, values}`, and the untrusted `note`, or null.
#: - `put_off_came`: what `reference` was put off until has come: the moment `until`,
#:   `comments` new comments, or the close of the item `item`; the other two are null.
#: - `put_off_taken_up`: an agent moves the task `reference`, put off and accepted by nobody,
#:   into accepted work before what it was put off until has come.
#: - `cancel_asked`: an agent cancels `reference` at `point` (`cancel_outside` or
#:   `cancel_shared`), with its `reason` or null; `sessions_asked` says the sessions at
#:   work were asked as well; when a round of consent passed it to the owner,
#:   `objections` holds each session that objected with its reason, and `unanswered`
#:   the sessions that did not answer within a day.
#: - `cancel_consent`: asked of a session at work: another session's agent cancels it.
#: - `confirm_asked`: all work under `reference` is closed (the sweep's question);
#:   `confirm_agent`: an agent confirms it, quoting its `summary` or null;
#:   `confirm_agent_empty`: an agent closes it with nothing under it. Each lists its
#:   `cancelled` and `moved_out` children, each `{reference, reason}` with the reason
#:   null where none is known, and its `steps`, as many as fit, and `hidden`
#:   counts the lines of the English text that did not fit.
#: - `steps_asked`: an agent changes the steps of a goal or stage: the texts `removed`,
#:   each `{from, to}` of `rewritten`, and its `reason`.
#: - `group_asked`: a group of `count` findings proposed as the goal titled `title`.
#: - `watch_fired`: a watch on `reference` set to ask the owner fired; `condition` is
#:   its condition as `WATCHES` composes it, `{key, values}`; `watch_ended`: one ended with
#:   its condition not come, for `outcome` as `OUTCOMES` composes it.
QUESTIONS: Mapping[str, tuple[str, ...]] = {
    "task_filed": ("reference", "goal", "title"),
    "task_moved_in": ("reference", "goal", "title"),
    "task_moved_to": ("reference", "goal", "state", "title"),
    "goal_proposed": ("reference", "title"),
    "goal_came_back": ("reference", "title"),
    "put_off_asked": ("reference", "kind", "title", "until", "comments", "reason", "then"),
    "put_off_when_asked": (
        *("reference", "kind", "title", "until", "comments", "reason", "then", "when"),
    ),
    "put_off_came": ("reference", "until", "item", "comments"),
    "put_off_when_came": ("reference", "outcome", "note"),
    "put_off_taken_up": ("reference", "title"),
    "cancel_asked": (
        "reference",
        "point",
        "title",
        "reason",
        "sessions_asked",
        "objections",
        "unanswered",
    ),
    "cancel_consent": ("reference", "title", "reason"),
    "confirm_asked": ("reference", "cancelled", "moved_out", "steps", "hidden"),
    "confirm_agent": ("reference", "summary", "cancelled", "moved_out", "steps", "hidden"),
    "confirm_agent_empty": ("reference", "summary", "cancelled", "moved_out", "steps", "hidden"),
    "steps_asked": ("reference", "kind", "title", "removed", "rewritten", "reason"),
    "group_asked": ("count", "title"),
    "watch_fired": ("reference", "condition"),
    "watch_ended": ("reference", "condition", "outcome"),
}
#: The values a question's message gains when it is read, beside the stored ones: what the
#: question to confirm closes, `kind`, `goal` or `stage` by where the item stands now.
#: They are never stored, because the interface of an earlier build, to which an install
#: can be rolled back, refuses a value it does not know.
READ_WITH: Mapping[str, tuple[str, ...]] = {
    "confirm_asked": ("kind",),
    "confirm_agent": ("kind",),
    "confirm_agent_empty": ("kind",),
}

#: What the summary of agent decisions says was decided, by key, each with its values.
#:
#: - `accepted`: the agent accepted `reference`, standing under `under` or null, or
#:   taken by the label `label` a rule accepts by, else null.
#: - `moved`: it moved the accepted `reference` under `under`.
#: - `cancelled`: it cancelled `reference`, following the owner's answer to the question
#:   `question`, or null.
#: - `closed`: it confirmed the goal `reference`.
#: - `put_off`: it put `reference` off until `until` or `comments`, or both, as
#:   `put_off_asked` names them, for its `reason`; `put_off_when`: until its condition
#:   `when` too.
#: - `steps`: it changed steps of a goal or stage: each of `changes` is `{change, before,
#:   after}`, `change` being `removed` (`after` null), `rewrote` or `clarified`; `reason`,
#:   or null, is why the steps were removed or rewritten.
#: - `chose`: a decision answered by its recommendations: the `labels` chosen.
#: - `group`: a group of `count` findings under the goal titled `title` answered
#:   `answer` (`do`, `later` or `drop`).
DECISIONS: Mapping[str, tuple[str, ...]] = {
    "accepted": ("reference", "under", "label"),
    "moved": ("reference", "under"),
    "cancelled": ("reference", "question"),
    "closed": ("reference",),
    "put_off": ("reference", "until", "comments", "reason"),
    "put_off_when": ("reference", "until", "comments", "reason", "when"),
    "steps": ("changes", "reason"),
    "chose": ("labels",),
    "group": ("title", "answer", "count"),
}

#: The condition a watch waits for, by the condition's own name, each with its values.
#:
#: - `state`: the item `reference` comes to `state`, a state's key or a category as the
#:   watch names it; `reference` is null once that item was deleted.
#: - `answer`: the question `question` is answered.
#: - `silence`: the item `reference`, or the question `question`, stands `days` days with
#:   nothing new; the other is null, and both are null once the item was deleted.
#: - `moment`: the moment `at`, a stored time; `quota` says it is a quota window's reset.
#: - `signal`: a process sends the signal `signal`.
#: - `sessions`: every other agent session on this machine has finished.
#: - `script`: the registered script `command`, shown shortened, exits 0, run every `every`
#:   minutes.
#: - `github_commit`: the checks of the commit `commit` of `repository` finish;
#:   `github_release`: `repository` releases something newer than `tag`; `github_thread`:
#:   the pull request or issue `target`, `what` being `pr` or `issue`, comes to `awaits`,
#:   `merged`, `closed` or `answered`.
#: - `package`: `registry`, `npm` or `pypi`, has `name` at `version` or newer, or, when
#:   `newer`, newer than it.
#: - `page`: the page at `url` passes `test`: it `exists`, or its text, or the value at
#:   `field` when not null, `contains`, `equals` or is `at_least` `value`, or `changed`
#:   from it; `value` is null for `exists`.
#: - `unknown`: a condition of the kind `kind`, which another build wrote and this one does
#:   not know.
WATCHES: Mapping[str, tuple[str, ...]] = {
    "state": ("reference", "state"),
    "answer": ("question",),
    "silence": ("reference", "question", "days"),
    "moment": ("at", "quota"),
    "signal": ("signal",),
    "sessions": (),
    "script": ("command", "every"),
    "github_commit": ("repository", "commit"),
    "github_release": ("repository", "tag"),
    "github_thread": ("target", "what", "awaits"),
    "package": ("registry", "name", "version", "newer"),
    "page": ("url", "test", "field", "value"),
    "unknown": ("kind",),
}

#: What a session that ended its turn waits for, by key, each with its values.
#:
#: - `condition`: a watch of its own, whose condition is `condition`, the key and values of
#:   one of `WATCHES`.
#: - `owner`: the owner's answer to a question it asked on the item `reference`.
#: - `session`: another session's answer to a question it asked there.
#: - `reply`: a reply to a comment it wrote there.
WAITS: Mapping[str, tuple[str, ...]] = {
    "condition": ("condition",),
    "owner": ("reference",),
    "session": ("reference",),
    "reply": ("reference",),
}

#: What a read of the world outside found the last time it could be read, by its own name.
#: Titles, versions, tags and values are other people's text.
#:
#: - `checks`: `done` of the commit's `total` checks finished; `open`: the pull request or
#:   issue is open; `none`: nothing stable was released; `version`: the newest stable
#:   version or tag is `version`; `missing`: the page answers `status`, 404 or 410; `page`:
#:   it answers, its title or the start of its text being `title`; `value`: its field holds
#:   `value`; `script`: the script answered 10, not yet, and `said` is the end of what it wrote.
SEEN: Mapping[str, tuple[str, ...]] = {
    "checks": ("done", "total"),
    "open": (),
    "none": (),
    "version": ("version",),
    "missing": ("status",),
    "page": ("title",),
    "value": ("value",),
    "script": ("said",),
}

#: Why a condition of the world outside could not be read, each with its values: `status`,
#: an answer of that status; `timeout`, `network`, `redirects` (they never end), `large` (the
#: answer), `address`; `private`, `host` is no public address; `limited`, GitHub's limit on
#: requests; `shape`, `not_json`, `no_field` (`field`) and `no_version` (`value`), an answer
#: that does not hold what is compared; `robot`, a page put in front of robots; `broken`, a
#: fault of Valkama's own. Of a registered script: `script_exit`, it ended with the exit `code`,
#: which is none of its three answers, `said` being the end of what it wrote; `script_timeout`,
#: it was stopped after `seconds`; `script_start`, it could not be started, for `reason`.
CHECK_ERRORS: Mapping[str, tuple[str, ...]] = {
    "status": ("status",),
    "timeout": (),
    "network": (),
    "redirects": (),
    "large": (),
    "address": (),
    "private": ("host",),
    "limited": (),
    "shape": (),
    "not_json": (),
    "no_field": ("field",),
    "no_version": ("value",),
    "robot": (),
    "broken": (),
    "script_exit": ("code", "said"),
    "script_timeout": ("seconds",),
    "script_start": ("reason",),
}

#: How a watch ended, by what ended it, and what put-off work came back with, each with its
#: values (`planning.watches.end`, `planning.deferral.because_text`).
#:
#: - Fired: `came` (the item `reference` came to `state`, as the watch names it), `answered` (the
#:   question it waited on was answered), `silent` (the item, or the question `question` when not
#:   null, stood `days` days with nothing new), `moment` (the moment `at` came; `quota` says it
#:   was a quota window's reset), `signal` (the signal `signal` came), `sessions` (`count` other
#:   sessions finished, `waiting` more stand in the middle of a turn for a person's answer and
#:   `expecting` more ended their turn and wait for others; `finished` and `asking` name the
#:   latest heard of each by id, and `expected` names them as `{session, on, more}`, `on` being
#:   the first things it waits for (`WAITS`) and `more` how many it leaves out) and `script` (the
#:   script exited 0). Each carries `did`: what the watch's action did (`OUTCOME_ACTS`), or null
#:   for a watch that only wakes.
#: - Expired: `ran_out` (its time ran out first), `deleted` (the item it waited on was deleted),
#:   `closed` (the item `reference` closed in the state whose key is `closed`, so `state` will not
#:   come), `cannot_come` (`reference` is a goal or stage, or a task when `goal` is false, and
#:   none comes to `state`), `unanswerable` (the question it waited on is `status`: `declined`, `expired` or
#:   `deleted`) and `not_waiting` (the question whose silence it waited for is no longer waiting),
#:   `unreadable` (what it waited for could not be read, last for `error`, `{key, values}` of
#:   `CHECK_ERRORS`, since `since`: for a day of the machine's work, or at once where it is
#:   `gone`), `github_missed` (the pull request or issue `target` was `how`, `merged` or `closed`,
#:   so `awaits` will not come; `url`), `script_broken` (its script erred `errors` times in a row,
#:   last by `failure`: `exit` with the exit `code`, `timeout` or `start`; an earlier build wrote
#:   it), `script_never` (its script answered 20: it will not come), `script_changed` (`files`,
#:   the first of its script's files that are not what was registered), `script_gone` (its
#:   script is registered no more) and `script_idle` (its time ran out, or the day of put-off
#:   work came, while the script was due and had not run after `since`, so nothing says whether it
#:   came; `off`, the owner had switched the scripts of agents off). One whose action did
#:   something carries `did` beside these (`acted`).
#: - Fired by the world outside, each with the `url` a person opens and `did`: `checks` (the
#:   checks of `commit` of `repository` ended, `result` being `passed` or `failed`;
#:   `failures` of `total` failed, the first of them named in `failed`), `github_ended`
#:   (`target` was `how`), `github_answered` (`by` answered on `target`), `released`
#:   (`repository` released `tag`), `published` (`registry` has `name` at `version`) and
#:   `page` (it passed `test` on `field`, `value` being what stood there or its title, or null).
#: - Cancelled: `cancelled`, by `owner` or by the `session` that set it; `item_closed`, the
#:   item it stood on closed, which the session that set it is told where another closed it, and
#:   `item_deleted`, a person deleted that item, `reference`.
#: - A blocked task went back with no watch: `owner_answered` (the owner answered the question
#:   `question`, or, by `status`, declined it) and `block_forgotten` (it stood blocked `days`
#:   days with nothing new, so whether the reason still holds is to be checked).
#: - Put-off work came back: `put_off_date` (the day or time `until` came),
#:   `put_off_comments` (`comments` new comments were written) and `put_off_item` (the item
#:   `reference` it waited on went, `how` being `completed`, `cancelled` or `deleted`), and
#:   `circle`: its wait closed on itself, through the items `circle` names in order, each
#:   waiting for the next and the last for the first.
OUTCOMES: Mapping[str, tuple[str, ...]] = {
    "came": ("reference", "state", "did"),
    "answered": ("did",),
    "silent": ("question", "days", "did"),
    "moment": ("at", "quota", "did"),
    "signal": ("signal", "did"),
    "sessions": ("count", "finished", "waiting", "asking", "expecting", "expected", "did"),
    "script": ("did",),
    "ran_out": (),
    "deleted": (),
    "closed": ("reference", "closed", "state"),
    "cannot_come": ("reference", "state", "goal"),
    "unanswerable": ("status",),
    "not_waiting": (),
    "script_broken": ("failure", "code", "errors"),
    "script_never": (),
    "script_changed": ("files",),
    "script_gone": (),
    "script_idle": ("since", "off"),
    "checks": ("repository", "commit", "result", "failed", "failures", "total", "url", "did"),
    "github_ended": ("target", "how", "url", "did"),
    "github_answered": ("target", "by", "url", "did"),
    "github_missed": ("target", "how", "awaits", "url"),
    "released": ("repository", "tag", "url", "did"),
    "published": ("registry", "name", "version", "url", "did"),
    "page": ("url", "test", "field", "value", "did"),
    "unreadable": ("error", "since", "gone"),
    "cancelled": ("by",),
    "item_closed": (),
    "item_deleted": ("reference",),
    "owner_answered": ("question", "status"),
    "block_forgotten": ("days",),
    "put_off_date": ("until",),
    "put_off_comments": ("comments",),
    "put_off_item": ("reference", "how"),
    "circle": ("circle",),
}

#: The outcomes that say the condition did not come, by key: the wait is over, and what it waited
#: for is not there. Any other says that it came, but `cancelled`, which brings nothing. A watch
#: says the same by its state, `expired`; what put-off work came back with has its key alone, so
#: a new outcome of this sort is named here beside its values.
NOT_COME: frozenset[str] = frozenset(
    {
        "ran_out",
        "deleted",
        "closed",
        "cannot_come",
        "unanswerable",
        "not_waiting",
        "unreadable",
        "github_missed",
        "script_broken",
        "script_never",
        "script_changed",
        "script_gone",
        "script_idle",
        "item_closed",
        "item_deleted",
        "block_forgotten",
        "circle",
    }
)

#: What the action of a watch that fired or expired did, the `did` of its outcome: `asked` the
#: owner; for one that returns its item to triage, `to_triage`, or why the item stayed:
#: `in_triage` already, `closed`, `held` by somebody else, `overtaken` (somebody else took or
#: moved it since the watch was set, or a merge brought the watch here), `no_triage` (its
#: workflow reaches none from where it stands) or `refused`, with the `refusal` as the service
#: wrote it.
OUTCOME_ACTS: Mapping[str, tuple[str, ...]] = {
    "asked": (),
    "to_triage": (),
    "in_triage": (),
    "closed": (),
    "held": (),
    "overtaken": (),
    "no_triage": (),
    "refused": ("refusal",),
}

#: The line under an option that says what choosing it does, one per action it carries
#: (`planning.option_actions`), by the action's kind, each with its values. Every one
#: names the item it acts on, `reference`, with its `title` when the question was asked.
#:
#: - `transition`: move it to the state whose key is `state`, with the agent's `reason`
#:   or null.
#: - `close`: close it in the state whose key is `state`, with the agent's `summary`
#:   (`done`, `next`, and `why` when given).
#: - `tick`: tick its step whose text is `step`.
#: - `defer`: put it off until `until`, as a person reads the condition, for `reason`, and
#:   then do `then`: `work`, back to work, or `ask` the owner; `defer_when`: until its
#:   condition `when`, `{key, values}` of `WATCHES`, or `until` at the latest.
#: - `link`, `unlink`: add or remove its link of the kind `kind` to `other`.
ACTIONS: Mapping[str, tuple[str, ...]] = {
    "transition": ("reference", "title", "state", "reason"),
    "close": ("reference", "title", "state", "summary"),
    "tick": ("reference", "title", "step"),
    "defer": ("reference", "title", "until", "reason", "then"),
    "defer_when": ("reference", "title", "until", "reason", "then", "when"),
    "link": ("reference", "title", "kind", "other"),
    "unlink": ("reference", "title", "kind", "other"),
}

__all__ = [
    "ACTIONS",
    "CHECK_ERRORS",
    "DECISIONS",
    "OUTCOMES",
    "OUTCOME_ACTS",
    "QUESTIONS",
    "SEEN",
    "WAITS",
    "WATCHES",
    "Text",
    "acted",
    "action",
    "check_error",
    "decision",
    "outcome",
    "outcome_act",
    "plain",
    "question",
    "seen",
    "wait",
    "watch",
]


@dataclass(frozen=True)
class Text:
    """A text the service composed: the English `text` agents read, and the `key` and
    `values` the interface says it from."""

    key: str
    values: Mapping[str, object]
    text: str

    def message(self) -> dict[str, object]:
        """The key and values as an answer carries them."""

        return {"key": self.key, "values": dict(self.values)}


def _composed(known: Mapping[str, tuple[str, ...]], key: str, text: str, values: dict) -> Text:
    names = known.get(key)
    if names is None:
        raise ValueError(f"no composed text {key!r}")
    if set(values) != set(names):
        raise ValueError(f"{key} takes the values {sorted(names)}, not {sorted(values)}")
    return Text(key, {name: values[name] for name in names}, text)


def question(key: str, text: str, **values: object) -> Text:
    """The prompt of a question the service asks, `text` in English, said by `key`."""

    return _composed(QUESTIONS, key, text, values)


def decision(key: str, text: str, **values: object) -> Text:
    """What the summary of decisions says, `text` in English, said by `key`."""

    return _composed(DECISIONS, key, text, values)


def watch(key: str, text: str, **values: object) -> Text:
    """A watch's condition, `text` in English, said by `key`."""

    return _composed(WATCHES, key, text, values)


def wait(key: str, text: str, **values: object) -> Text:
    """What a session waits for, `text` in English, said by `key`."""

    return _composed(WAITS, key, text, values)


def outcome(key: str, text: str, **values: object) -> Text:
    """How a watch ended, or why put-off work came back, `text` in English, said by `key`."""

    return _composed(OUTCOMES, key, text, values)


def acted(ended: Text, did: Text) -> Text:
    """How a watch ended, followed by what its action did about it. An outcome that says
    whether anything was done holds that; one of a condition that did not come gains it."""

    values = {**ended.values, "did": did.message()}
    return Text(ended.key, values, f"{ended.text}; {did.text}")


def seen(key: str, text: str, **values: object) -> Text:
    """What a read of the world outside found, `text` in English, said by `key`."""

    return _composed(SEEN, key, text, values)


def check_error(key: str, text: str, **values: object) -> Text:
    """Why a condition could not be read, `text` in English, said by `key`."""

    return _composed(CHECK_ERRORS, key, text, values)


def outcome_act(key: str, text: str, **values: object) -> Text:
    """What a fired watch's action did, `text` in English, said by `key`."""

    return _composed(OUTCOME_ACTS, key, text, values)


def action(key: str, text: str, **values: object) -> Text:
    """The line under an option that says what one of its actions does, `text` in English."""

    return _composed(ACTIONS, key, text, values)


def plain(said: Text | str) -> str:
    """The English text of a composed text, or a text written without a key as it is."""

    return said.text if isinstance(said, Text) else said
