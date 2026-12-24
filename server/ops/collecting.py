"""The owner's switch for collecting all day: the autostart entry that loads the server at login.

A listener started at login holds the port and loads the server on the first connection,
so until then nothing reads usage or quota. With collecting on, the same autostart entry
carries one more word (`launcher.COLLECT_FLAG`) and the server loads at once. The entry
is the whole setting: nothing else records it, so `valkama launcher autostart status`
and this switch cannot disagree.

Only a listener the managed launcher started may change the entry. One run from a
checkout, or by a test, names no launcher, and writing the entry from it would change
what this person's login does.
"""

from __future__ import annotations

import os
from collections.abc import Mapping

from .. import launcher
from . import configuration

#: The states of the entry this switch may write over; `foreign` is another program's.
_OURS = frozenset({"disabled", "enabled", "stale"})


class CollectingError(ValueError):
    """The switch cannot be read as asked, or cannot be changed here."""


def _directory() -> str | None:
    return os.environ.get(launcher.LAUNCHER_ENV) or None


def read() -> dict[str, object]:
    """Whether the server loads at login, and whether this listener may change that."""

    directory = _directory()
    if directory is None:
        return {"available": False, "on": False, "autostart": "unmanaged"}
    found = launcher.autostart_status(directory)
    state = str(found["state"])
    return {
        "available": state in _OURS,
        "on": state in {"enabled", "stale"} and found["collect"] is True,
        "autostart": state,
    }


def write(payload: Mapping[str, object]) -> dict[str, object]:
    """Switch collecting. Off returns the entry to loading on the first connection."""

    if set(payload) != {"on"} or not isinstance(payload["on"], bool):
        raise CollectingError("expected {on: true or false}")
    directory = _directory()
    if directory is None:
        raise CollectingError("only a listener the managed launcher started can change autostart")
    # Off never creates an entry: with none there is nothing to turn back.
    if payload["on"] or read()["on"]:
        launcher.enable_autostart(
            directory, port=configuration.listener_port(), collect=payload["on"]
        )
    return read()


__all__ = ["CollectingError", "read", "write"]
