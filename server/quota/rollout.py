"""The limits the usage reader finds in Codex's rollouts, kept as samples of their account.

Codex writes them with every answer (`telemetry.usage_limits`), so nothing is asked of
anybody and no client has to be set up for it.

A ChatGPT account is its own organization, so its id stands for both: an account known by its
id holds from week to week though its week resets at another time each week. The samples are
kept as `import`, history read from a file, which is what they are and what the store's
tables take. An account that is its own organization has no other source, and that is how a
reader is told where they are from (`source_of`).
"""

from __future__ import annotations

import datetime as dt
import sqlite3
from collections.abc import Iterable

from .. import utc
from ..telemetry.usage_limits import LimitReading
from . import samples

#: The source a reader is told for these samples.
ROLLOUT = "rollout"
_KEPT_AS = "import"


def source_of(source: str, organization: str | None, account_uuid: str | None) -> str:
    """Where a sample is from as a person is told it."""

    return ROLLOUT if source == _KEPT_AS and account_uuid == organization else source


def keep(
    conn: sqlite3.Connection,
    account: str,
    readings: Iterable[LimitReading],
    *,
    now: dt.datetime | None = None,
) -> int:
    """Keep an account's readings in the caller's transaction; how many windows were kept."""

    added = 0
    for reading in readings:
        try:
            windows = tuple(
                samples.Window(kind, used, _iso(resets))
                for kind, (used, resets) in reading["windows"].items()
            )
            added += samples.record(
                conn,
                samples.Reading(
                    _KEPT_AS,
                    _iso(reading["at"]),
                    windows,
                    samples.seat_of(windows),
                    organization=account,
                    account_uuid=account,
                    plan=samples.plan_or_none(reading["plan"]),
                ),
                now=now,
            )
        except samples.SampleError, OverflowError, OSError, ValueError:
            # A clock ahead of this one, or a time no date has: the tokens still count.
            continue
    return added


def _iso(at: float) -> str:
    return utc.milliseconds(dt.datetime.fromtimestamp(at, dt.UTC))
