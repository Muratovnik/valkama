"""The subscription quota at a glance: what the desktop app's icon by the clock says.

It is made of the quota's own answer (`quota.read`) and measures nothing itself. An icon
has room for one number, so it names one window, the tightest across accounts, and a few
words for each account beside it.

The tightest is chosen by the page's rule (`tightest` in the web's `quotaFigures.ts`), over
five hours and weeks together: of the windows that still stand and that something reads
now, one read within the last day before one nobody has worked under since (`IN_USE`); of
those, one with a forecast before one without; of those, one that runs out before its reset,
the earliest first, then the one whose forecast ends highest; then the one most spent; and
at the same share a fresh reading before an older one. The two are held to one order of
windows, `web/tests/fixtures/quotaTightness.json`, by a test on each side.

A window's verdict is its forecast in one word: whether what is left lasts to the reset.
"""

from __future__ import annotations

import sqlite3

from .. import utc
from . import quota

#: How long after its latest reading an account still counts as one in use, in seconds. A
#: week spent to 98 % two days ago says nothing of the account work runs on today.
IN_USE = 24 * 3600
#: How much of an id names an account nobody has named, as the page says one.
_ID_START = 8


def _moment(text: str) -> float:
    return utc.parse(text).timestamp()


def _runs_out(window: dict, now: float) -> float | None:
    """When the forecast says the window is spent before its reset; None when it lasts."""

    found, used = window["forecast"], window["latest"]["used_percent"]
    if found is None:
        return None
    if used >= 100:
        return now
    if "low_percent" in found:
        low = found["low_percent"]
        if low < 100:
            return None
        if window["resets_at"] is None:
            return float("inf")
        # The slower pace reaches 100 % that share of the way to the reset.
        left = _moment(window["resets_at"]) - now
        return now + (100 - used) / (low - used) * left
    if found["outcome"] == "spent":
        return now
    return None if found["runs_out_at"] is None else _moment(found["runs_out_at"])


def _verdict(window: dict) -> str:
    found, used = window["forecast"], window["latest"]["used_percent"]
    if used >= 100:
        return "spent"
    if found is None:
        return "unknown"
    if "low_percent" in found:
        if found["low_percent"] >= 100:
            return "runs_out"
        return "may_run_out" if found["high_percent"] >= 100 else "lasts"
    return str(found["outcome"])


def _top(window: dict) -> float:
    """Where the forecast leaves the window at its reset, at its highest."""

    found, used = window["forecast"], float(window["latest"]["used_percent"])
    if found is None:
        return used
    if "high_percent" in found:
        return max(used, float(found["high_percent"]))
    if found["outcome"] != "lasts":
        return 100.0
    ends = found["at_reset_percent"]
    return used if ends is None else max(used, float(ends))


def _tightness(window: dict, now: float) -> tuple[float, ...]:
    """The rule above as a key: the smallest is the tightest."""

    forecast = window["forecast"] is not None
    out = _runs_out(window, now)
    return (
        now - _moment(window["latest"]["at"]) > IN_USE,
        not forecast,
        out is None,
        out if out is not None else 0.0,
        -_top(window) if forecast else 0.0,
        -float(window["latest"]["used_percent"]),
        window["state"] != "fresh",
    )


def _read_now(window: dict, poll: dict) -> bool:
    """Whether something reads the window now: a kind only the poll reads needs the poll on,
    or a reading of it in this span; the rest of its readings are an import's history."""

    if poll["on"] or window["kind"] not in poll["only"]:
        return True
    return any(one["source"] == "poll" for one in window["readings"])


def _label(account: dict) -> str:
    """What names the account in a line: its name, its login, its organization, or an id."""

    unnamed = account["account_uuid"] or account["organization"]
    return str(
        account["name"]
        or account.get("email")
        or account["organization_name"]
        or unnamed[:_ID_START]
    )


def _window(window: dict) -> dict:
    return {
        "kind": window["kind"],
        "model": window["model"],
        "used_percent": window["latest"]["used_percent"],
        "state": window["state"],
        "verdict": _verdict(window),
        "resets_at": window["resets_at"],
    }


def of(answer: dict) -> dict:
    """The glance of one answer of `quota.read`: the tightest window, and each account's
    standing windows, the account of the tightest first."""

    now = _moment(answer["now"])
    ranked: list[tuple[tuple[float, ...], dict, dict]] = []
    accounts: list[tuple[tuple[float, ...], dict]] = []
    for account in answer["accounts"]:
        standing = [
            window
            for window in account["windows"]
            if window["kind"] in quota.SHARE_KINDS
            and (window["resets_at"] is None or _moment(window["resets_at"]) > now)
            and _read_now(window, answer["poll"])
        ]
        if not standing:
            continue
        entry = {
            "account": account["account"],
            "label": _label(account),
            "windows": [_window(window) for window in standing],
        }
        ranks = [_tightness(window, now) for window in standing]
        ranked += [
            (rank, entry, shown) for rank, shown in zip(ranks, entry["windows"], strict=True)
        ]
        accounts.append((min(ranks), entry))
    # `min` and `sorted` keep the answer's order where two stand alike, as the page does.
    tightest = min(ranked, key=lambda one: one[0], default=None)
    return {
        "now": answer["now"],
        "fresh_for_seconds": answer["fresh_for_seconds"],
        "tightest": None
        if tightest is None
        else {"account": tightest[1]["account"], "label": tightest[1]["label"], **tightest[2]},
        "accounts": [entry for _, entry in sorted(accounts, key=lambda one: one[0])],
    }


def read(conn: sqlite3.Connection, utc_offset: int) -> dict:
    """The glance as the windows stand now, its times at `utc_offset` minutes from UTC."""

    return of(quota.read(conn, utc_offset))


__all__ = ["of", "read"]
