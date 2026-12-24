"""The limits Codex writes into a rollout, read as the usage reader passes them.

Every `token_count` of a rollout names under `rate_limits` how much of each limit of the
account is spent (`primary` and `secondary`: `used_percent`, `window_minutes` and `resets_at`
in Unix seconds) and the account's plan. `note` gives what changed since the record before.

A window is told by its length alone, five hours or a week: which of the two Codex puts
first differs by plan. A limit of one model's own (`limit_id` other than `codex`) is none of
the kinds a reader of quota compares, and is left out.

The account is the one that created the thread, as for the thread's tokens. Nothing here
knows how a reading is stored: whoever starts the reader hands it a `Keep`
(`quota.rollout.keep`), since the usage rows are read by Quota and never read it.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Mapping
from typing import TypedDict

#: What a rollout's memo holds of the account's quota: each window as last read, there as soon
#: as the rollout is read at all, whose account it is, and the readings since the memo was last
#: taken from, which whoever reads the chunk takes out.
LIMITS = "limits"
ACCOUNT = "account"
READINGS = "readings"

_KINDS = {300: "five_hour", 10080: "week"}
#: The limit of the account itself.
_ACCOUNT_LIMIT = "codex"
#: A window's reset is worked out anew for each answer, and may wander by a few seconds.
_SAME_RESET_SECONDS = 60


class LimitReading(TypedDict):
    """One record's limits: when, each window's percent spent and reset by its kind, the plan."""

    at: float
    windows: dict[str, tuple[float, int]]
    plan: str | None


#: Keeps an account's readings in the caller's transaction.
type Keep = Callable[[sqlite3.Connection, str, list[LimitReading]], object]


def note(at: float, payload: Mapping[str, object], held: dict[str, list]) -> LimitReading | None:
    """The reading a `token_count` gives where any window of it changed since `held`.

    `held` is each window as last read, by kind, carried from one record to the next.
    """

    limits = payload.get("rate_limits")
    if not isinstance(limits, Mapping) or limits.get("limit_id") not in (None, _ACCOUNT_LIMIT):
        return None
    windows: dict[str, tuple[float, int]] = {}
    for name in ("primary", "secondary"):
        found = _window(limits.get(name))
        if found is None:
            continue
        kind, used, resets = found
        former = held.get(kind)
        if former is not None and abs(former[1] - resets) <= _SAME_RESET_SECONDS:
            resets = former[1]
        windows[kind] = used, resets
    if all(held.get(kind) == list(window) for kind, window in windows.items()):
        return None
    held.update({kind: list(window) for kind, window in windows.items()})
    plan = limits.get("plan_type")
    return {"at": at, "windows": windows, "plan": plan if isinstance(plan, str) else None}


def _window(stated: object) -> tuple[str, float, int] | None:
    if not isinstance(stated, Mapping):
        return None
    minutes, used, resets = (
        stated.get(name) for name in ("window_minutes", "used_percent", "resets_at")
    )
    kind = _KINDS.get(minutes) if isinstance(minutes, int) else None
    if kind is None or isinstance(used, bool) or not isinstance(used, int | float):
        return None
    if isinstance(resets, bool) or not isinstance(resets, int):
        return None
    return kind, used, resets
