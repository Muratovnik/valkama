"""What a carrier keeps between two reads of a condition of the world outside, and when a
read that fails ends the wait.

Both carriers' rows keep it in the same columns (`deferral.Checked`); this module alone
writes and reads the JSON in `seen` and `check_error`. It opens no store.

- **`seen`** is `{key, values, text, memory}`: what stood there at the last read that came
  through (`composed.SEEN`), and what the next read needs of it. On put-off work whose
  condition came while the owner is asked first it is `{came: {key, values, text}, note}`
  instead (`arrived`), since a signal comes once and leaves nothing to read again.
- **`check_error`** is `{key, values, text, gone}`, why the last read failed
  (`composed.CHECK_ERRORS`), and goes with the next one that comes through.
- **A read that fails** is made again in 5 minutes, then later each time, an hour at most.
  It ends the wait in two cases alone: the thing was not there, or not open to us, twice in
  a row; or nothing could be read at least `MOST_FAILURES` times in a row over a day of
  this machine's work. A day it was off counts for nothing, so neither a network that is
  late after a start nor a weekend brings anything. A limit on requests is no failure.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import replace
from datetime import datetime, timedelta

from .. import utc
from . import composed, model
from .condition_kind import CAME, NEVER, UNREAD, Answer, never
from .deferral import Checked

#: How long the machine must have worked since the first failure, and the least failures.
DAY_SECONDS = 86_400.0
MOST_FAILURES = 6
_FIRST_PAUSE, _LONGEST_PAUSE = 5, 60


def _dump(said: composed.Text, **more: object) -> str:
    return model.dumps({**said.message(), "text": said.text, **more})


def _load(stored: str | None) -> dict[str, object]:
    if stored is None:
        return {}
    try:
        found = json.loads(stored)
    except ValueError:
        return {}
    return found if isinstance(found, dict) else {}


def memory(kept: Checked) -> object:
    return _load(kept.seen).get("memory")


def first(answer: Answer, now: datetime, every: int) -> Checked:
    """What the read that set the condition leaves, and when it is read next."""

    return Checked(
        seen=None if answer.seen is None else _dump(answer.seen, memory=answer.memory),
        checked_at=utc.seconds(now),
        next_check_at=utc.seconds(now + timedelta(minutes=every)),
    )


def after(
    kept: Checked, answer: Answer, now: datetime, every: int, worked_since: float | None
) -> Checked | Answer:
    """What a read leaves on the row, or the answer that ends the wait.

    `worked_since` is the moment from which the machine worked for `DAY_SECONDS` in all, or
    None while it is not known to have (`liveness.observed_since`).
    """

    if answer.found in (CAME, NEVER):
        return answer
    if answer.found != UNREAD:
        return first(answer, now, every)
    if answer.retry_at is not None:
        later = max(answer.retry_at, now + timedelta(minutes=1))
        return replace(kept, next_check_at=utc.seconds(later))
    failures = kept.failures + 1
    since = kept.error_since or utc.seconds(now)
    error = answer.error or composed.check_error("broken", "Valkama failed to read it")
    twice_gone = answer.gone and _load(kept.error).get("gone") is True
    a_day = worked_since is not None and utc.parse(since).timestamp() <= worked_since
    if twice_gone or (failures >= MOST_FAILURES and a_day):
        why = error.text if twice_gone else f"{error.text}, for a day"
        return never(
            "unreadable",
            f"it can no longer be read: {why}",
            error=error.message(),
            since=since,
            gone=twice_gone,
        )
    pause = min(_FIRST_PAUSE * 2 ** min(failures - 1, 10), _LONGEST_PAUSE)
    return replace(
        kept,
        next_check_at=utc.seconds(now + timedelta(minutes=pause)),
        error=_dump(error, gone=answer.gone),
        error_since=since,
        failures=failures,
    )


def arrived(kept: Checked, outcome: composed.Text, note: str | None) -> Checked:
    """The row of work whose condition came and which the owner is asked about first."""

    came = {**outcome.message(), "text": outcome.text}
    return replace(kept, seen=model.dumps({"came": came, "note": note}), next_check_at=None)


def arrival(kept: Checked) -> tuple[composed.Text, str | None] | None:
    """What `arrived` kept, or None on a row whose condition has not come."""

    stored = _load(kept.seen)
    came = stored.get("came")
    if not isinstance(came, dict):
        return None
    note = stored.get("note")
    outcome = composed.Text(str(came["key"]), came["values"], str(came["text"]))
    return outcome, None if note is None else str(note)


def record(kept: Checked) -> dict[str, object] | None:
    """How the checks went, as a reader sees it; None for a condition nothing checks."""

    if kept.next_check_at is None:
        return None
    return {
        "at": kept.checked_at,
        "next_at": kept.next_check_at,
        **_shown("seen", _load(kept.seen)),
        **_shown("error", _load(kept.error)),
        "error_since": kept.error_since,
    }


def _shown(name: str, stored: Mapping[str, object]) -> dict[str, object]:
    """A stored text in English, and by its key and values; both null where there is none."""

    message = {"key": stored["key"], "values": stored["values"]} if "key" in stored else None
    return {name: stored.get("text"), f"{name}_message": message}
