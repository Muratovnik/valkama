"""How long a session can be woken: what its watcher leaves beside the store.

Claude Code ends the watcher (`notify.watch`) at the `timeout` it is registered with, and says
so to nobody. The watcher writes here when it started and that limit, in
`notify/<session>.wakes`, so whoever sets a wait is told until when it can wake the session
(`planning.wakes`). `SessionEnd` removes the file with the session's other places.

A Codex chat is woken where the owner named the program for it, and its watcher (`codex_wake`)
keeps a marker while a turn is armed and while it waits; both are read here too.

The hooks import this, so it imports only `os` at module level.
"""

from __future__ import annotations

import os

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Mapping

SUFFIX = ".wakes"
EXECUTABLE_FILE = "codex-wake-executable"
DAY = 86400
#: The longest `timeout` a registration may name: a JavaScript timer holds 2^31 - 1
#: milliseconds, and one set past that fires at once.
LONGEST = 2_147_483
#: How old a watcher grows before the session's next turn starts a new one in its place: the
#: client counts the `timeout` from the watcher's start, not from when the session went idle.
RENEW_SECONDS = 3600
#: What Claude Code gives a command hook registered with no `timeout`, by its event.
_DEFAULTS = {"UserPromptSubmit": 30}
_DEFAULT = 600

#: What a session's file says of its watcher: it waits, it left (it woke the session, or
#: nothing waited for a day) until the next turn starts another, or its client prints one
#: turn and exits and has none.
WAITS, LEFT, ONE_TURN = "waits", "left", "one-turn"

#: When the watcher started or left, the seconds its client gives it, and which of those.
Wakes = tuple[float, int, str]


def path(state: str, key: str) -> str:
    """The file of the recipient `key` (`marks.recipient_key`) in the hook's directory."""

    return os.path.join(state, key + SUFFIX)


def write(state: str, key: str, at: float, limit: int, mode: str) -> None:
    from .. import atomic_files

    try:
        atomic_files.write(path(state, key), f"v1 {int(at)} {limit} {mode}\n".encode("ascii"),
                           durable=False)  # fmt: skip
    except OSError:
        pass  # without it the answer says less; the watcher itself waits as well


def read(state: str, key: str) -> Wakes | None:
    """What the session's file says, or None: missing, unreadable or of another layout."""

    try:
        with open(path(state, key), "rb") as handle:
            words = handle.read(128).decode("ascii").split()
        if len(words) != 4 or words[0] != "v1" or words[3] not in (WAITS, LEFT, ONE_TURN):
            return None
        return float(words[1]), int(words[2]), words[3]
    except OSError, ValueError:
        return None


def registered_limit(event: object, environ: Mapping[str, str]) -> int:
    """The seconds Claude Code gives a watcher that `event` starts, by the user's settings.

    A registration found nowhere there, such as a project's or a plugin's, is taken to be the
    day the hook contract asked for before it asked for more.
    """

    import json

    home = environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude")
    try:
        with open(os.path.join(home, "settings.json"), encoding="utf-8") as handle:
            groups = json.load(handle)["hooks"][event]
        found = [
            hook.get("timeout", _DEFAULTS.get(str(event), _DEFAULT))
            for group in groups
            for hook in group["hooks"]
            if _is_watch(hook)
        ]
        return min(LONGEST, *(int(seconds) for seconds in found)) if found else DAY
    except OSError, ValueError, KeyError, TypeError, AttributeError:
        return DAY


def _is_watch(hook: dict) -> bool:
    arguments = hook.get("args") or []
    line = " ".join([str(hook.get("command", "")), *(str(word) for word in arguments)])
    return line.replace('"', " ").split()[-3:] == ["hook", "claude", "watch"]


def codex_executable(environ: Mapping[str, str]) -> str | None:
    """The Codex program the owner named for wakes, which enables them; None where none is."""

    configured = environ.get("VALKAMA_CODEX_WAKE_EXECUTABLE")
    if configured is None:
        from ..ops import configuration

        # An older process can share config.json during a launcher update. Only this
        # hook reads this optional one-line file, so an older reader can stay running.
        path = os.path.join(os.path.dirname(configuration.config_path()), EXECUTABLE_FILE)
        try:
            with open(path, "rb") as handle:
                configured = handle.read(4097).decode("utf-8-sig").strip()
        except OSError, UnicodeError:
            return None
    if (
        not configured
        or len(configured) > 4096
        or any(character in configured for character in ("\r", "\n", "\0"))
        or not os.path.isabs(configured)
        or (os.name == "nt" and not configured.lower().endswith(".exe"))
        or not os.path.isfile(configured)
    ):
        return None
    return configured


def codex_marker(base: str, suffix: str) -> str:
    return base + ".codex-" + suffix


def codex_waits(state: str, session: str) -> bool:
    """Whether the hooks armed a wait in this chat, or one stands: neither in a chat that is no
    interactive root one, or whose hooks do not run."""

    base = os.path.join(state, session)
    return any(os.path.exists(codex_marker(base, suffix)) for suffix in ("turn", "idle"))
