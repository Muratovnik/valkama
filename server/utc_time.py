"""UTC clock formats shared with hooks that must not load datetime."""

import time

PREFIX = "%Y-%m-%dT%H:%M:%S"
SECONDS = PREFIX + "Z"
SQL_NOW = f"strftime('{SECONDS}','now')"
SQL_MILLISECONDS = "%Y-%m-%dT%H:%M:%fZ"


def prefix(seconds: float) -> str:
    """Whole seconds without a suffix, sorting before any fraction or Z."""

    return time.strftime(PREFIX, time.gmtime(seconds))


def timestamp(nanoseconds: int) -> str:
    """Milliseconds for execution events, truncated without a float round trip."""

    seconds, rest = divmod(nanoseconds, 1_000_000_000)
    return prefix(seconds) + f".{rest // 1_000_000:03d}Z"
