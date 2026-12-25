"""When a quota window of the account one session works under resets.

The samples of every account stand side by side in the store, and the newest of a window may
be another account's, so a session is told its own account's reset or nothing:

1. Its own newest reading names the account (`seats.account_samples`), unless its usage rows
   say it has worked for another organization since: it changed login.
2. With no such reading, the organization its usage rows name, where every reading of the last
   week that counts for that organization is of one account.
3. Otherwise the account is not known, and the answer is why.

The reset is the latest any reading of that account names for the window: a session that has
been quiet since the last window still reports the old one.
"""

from __future__ import annotations

import datetime as dt
import sqlite3
from dataclasses import dataclass

from .. import utc
from . import accounts, names, seats

#: How far back a reading may name the account: a week and the rounding of its seat.
_SINCE = dt.timedelta(days=7, minutes=5)
#: The windows a session is told of. The week is always read: it names the seat.
WINDOWS = ("five_hour", "week")
#: How much of an id names an account nobody has named, as the page says one.
_ID_START = 8


@dataclass(frozen=True)
class Reset:
    """The account, as the owner reads it, and when its window resets, as the store writes a
    time."""

    account: str
    at: str


def of_session(
    conn: sqlite3.Connection, session_id: str, window: str, now: dt.datetime
) -> Reset | str:
    """The reset of `window` for the account `session_id` works under at `now`, or why it is
    not known, in words that follow "the store does not say when it resets:"."""

    at = utc.milliseconds(now)
    read = seats.account_samples(conn, utc.milliseconds(now - _SINCE), WINDOWS, until=at)
    working = accounts.organization_at(conn, session_id, at)
    mine = next((one for one in reversed(read) if one.session_id == session_id), None)
    if mine is not None and working is not None:
        then = accounts.organization_at(conn, session_id, mine.at)
        if then is not None and then != working:
            mine = None
    if mine is not None:
        account = mine.account
    elif working is None:
        return "it does not know which account this session works under"
    else:
        found = {one.account.key: one.account for one in read if one.organization == working}
        if len(found) != 1:
            return (
                "no quota reading of the last week is of this session's organization"
                if not found
                else f"this session's organization has {len(found)} accounts with quota"
                " readings, and none of them is the session's own"
            )
        [account] = found.values()
    said = _name(conn, account)
    resets = [
        one.resets_at
        for one in read
        if one.kind == window and one.resets_at is not None and one.account.key == account.key
    ]
    if not resets:
        return f"no reading of this session's account, {said}, names it"
    return Reset(said, max(resets))


def _name(conn: sqlite3.Connection, account: accounts.Account) -> str:
    """The owner's name for the account, else for its organization, else the start of its id."""

    keys = names.keys_of(account)
    given = names.names_of(conn, keys)
    unnamed = (account.account_uuid or account.organization)[:_ID_START]
    return next((given[key] for key in keys if key in given), unnamed)


__all__ = ["WINDOWS", "Reset", "of_session"]
