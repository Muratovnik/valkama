"""Hand a work item's address to the desktop app installed on this machine.

An agent client's chat keeps a link only for ordinary schemes and opens it in the
default browser, so a click reaches the listener through a new tab. The listener
starts the app with the card's route and returns a fallback link for opening the card
in the browser. This module owns the desktop launch and the fallback page.

It also knows what the app was built from. `launcher install` publishes the server
and the web build, but the window is a separate artifact, and its version does not
move with its sources, so an app built long ago reads as current. `packed_sources`
compares the build stamp with the `desktop/` sources of the release the launcher
pins, for `launcher status` and `doctor` to say when the two drifted apart.
"""

from __future__ import annotations

import base64
import hashlib
import html
import json
import os
import re
import sys
from pathlib import Path

from .. import processes
from . import configuration, url_schemes

#: The scheme the installer registers with the program it installed
#: (`desktop/build/installer.nsh`); `windows/tray.ps1` reads the same registration.
_SCHEME = "valkama"

#: The argument `desktop/open_path.js` reads. It carries the card's route rather than
#: `/open/<number>`: the app's own navigation carries the same fetch metadata as an
#: address opened from outside, so loading the short address would start the app again.
_OPEN_PATH_SWITCH = "--open-path="
#: Starts the app with its tray icon alone, no window (`desktop/main.js`).
_ICON_SWITCH = "--tray"

#: The word after `/open/` that names the panel of open questions rather than an item.
#: Every reference ends in `-<number>`, so none can be spelled this way.
QUESTIONS = "questions"

#: The one thing an item's address may ask of the page besides opening the card: to go on
#: to the card's waiting question. The page takes it out of the address as it obeys it.
REVEAL_QUESTION = "reveal=question"
QUESTION_ID = r"[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"

_MESSAGES = {
    "en": {
        "requested": "Sent {reference} to the Valkama app",
        "questions": "Sent your request to open pending questions to the Valkama app",
        "fallback": "If the app cannot show it, use this tab.",
        "here": "Open it here instead",
    },
    "ru": {
        "requested": "Ссылка на {reference} передана приложению Valkama",
        "questions": "Запрос на открытие вопросов передан приложению Valkama",
        "fallback": "Если нужная страница не открылась в приложении, откройте её в этой вкладке.",
        "here": "Открыть здесь, в браузере",
    },
}

# The address bar keeps the browser's copy, so a reload, a duplicated tab or a restored
# session shows the card instead of starting the app again.
_SCRIPT = "history.replaceState(null, '', document.querySelector('a').getAttribute('href'));"

# The literals are written by web/scripts/sync-tokens.mjs from tokens.css: a page that
# loads none of the app's files resolves no custom property of it.
_STYLE = """
:root { color-scheme: dark; --ground: #030405; --text: #ececec; --muted: #c4c4c4; --link: #7cacf8; }
html, body { height: 100%; margin: 0; }
body {
  display: grid; place-items: center; padding: 32px; box-sizing: border-box;
  background: var(--ground); color: var(--text);
  font: 400 14px/1.5 'Segoe UI', system-ui, sans-serif;
}
main { width: min(560px, 100%); display: grid; gap: 12px; }
.brand { margin: 0 0 12px; font-size: 13px; font-weight: 600; color: var(--muted); }
h1 { margin: 0; font-size: 16px; font-weight: 600; line-height: 1.35; }
p { margin: 0; color: var(--muted); }
a { color: var(--link); }
"""


def installed_path() -> str | None:
    """The installed app, or None where this host has none: elsewhere it is never looked for.

    The installer registers `valkama:` links with the path it installed to, so the
    path follows a renamed package or product instead of a copy of its folder name.
    Only a program in a folder directly under this user's `%LOCALAPPDATA%\\Programs`,
    where the per-user installer puts it, counts: a registration naming anything else
    is not this app, and a process that moved `LOCALAPPDATA` reaches no real install.
    """

    if sys.platform != "win32":
        return None
    local = os.environ.get("LOCALAPPDATA")
    command = url_schemes.user_open_command(_SCHEME)
    match = re.fullmatch(r'"([^"]+\.exe)" "%1"', command or "", re.IGNORECASE)
    if not local or not match or not os.path.isabs(found := match[1]):
        return None
    folder = os.path.dirname(os.path.dirname(os.path.abspath(found)))
    if os.path.normcase(folder) != os.path.normcase(
        os.path.abspath(os.path.join(local, "Programs"))
    ):
        return None
    return found if os.path.isfile(found) else None


def open_card(location: str, *, port: int) -> bool:
    """Start the app on a card's route; whether it was started.

    A listener on another port than the one the app is told about, such as a second
    `serve --port`, keeps its links to itself: a window that is already open belongs
    to the other listener and would look the route up in the wrong store.

    `ELECTRON_RUN_AS_NODE` goes because a listener may have been started from a VS Code
    terminal, which exports it, and it makes an Electron executable run as plain Node.
    The app's own directory is the working directory, since it can outlive the pinned
    release this process runs from. A child that starts and then fails is not seen here.
    """

    return _start(f"{_OPEN_PATH_SWITCH}{location}", port)


def show_icon(*, port: int) -> bool:
    """Start the app hidden, for its tray icon; whether it was started. A running app
    is handed the same word and changes nothing."""

    return _start(_ICON_SWITCH, port)


def _start(argument: str, port: int) -> bool:
    if port != configuration.listener_port():
        return False
    app = installed_path()
    if app is None:
        return False
    environment = {k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"}
    environment["VALKAMA_PORT"] = str(port)
    try:
        processes.start_detached(
            [app, argument],
            cwd=os.path.dirname(app),
            env=environment,
        )
    except OSError:
        return False
    return True


def _language(accept_language: str | None) -> str:
    """The rule the web app falls back on when it has no stored language."""

    languages = (accept_language or "").split(",")
    return "ru" if any(item.strip().lower().startswith("ru") for item in languages) else "en"


def question_order(request_id: str | None) -> str:
    """Keep the legacy address only for callers that supplied no identity."""
    if request_id is None:
        return REVEAL_QUESTION
    if not re.fullmatch(QUESTION_ID, request_id):
        raise ValueError("expected a full question ID")
    return f"{REVEAL_QUESTION}&request_id={request_id}"


def handoff_page(
    reference: str,
    accept_language: str | None,
    *,
    reveal_question: bool = False,
    request_id: str | None = None,
) -> tuple[bytes, str]:
    """The page answered for what the app was started on, and its content policy.

    `reference` is an item's reference, or `QUESTIONS` for the panel. `reveal_question`
    says the address asked for the card's question, so opening it here asks the same.
    """

    language = _language(accept_language)
    text = _MESSAGES[language]
    name = html.escape(reference)
    heading = (
        text["questions"] if reference == QUESTIONS else text["requested"].format(reference=name)
    )
    order = html.escape(f"&{question_order(request_id)}") if reveal_question else ""
    page = f"""<!doctype html>
<html lang="{language}">
<head>
<meta charset="utf-8">
<title>Valkama</title>
<style>{_STYLE}</style>
</head>
<body>
<main>
<p class="brand">Valkama</p>
<h1>{heading}</h1>
<p>{text["fallback"]}</p>
<p><a href="/open/{name}?in=browser{order}">{text["here"]}</a></p>
</main>
<script>{_SCRIPT}</script>
</body>
</html>
"""
    digest = base64.b64encode(hashlib.sha256(_SCRIPT.encode("utf-8")).digest()).decode("ascii")
    policy = f"default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-{digest}'"
    return page.encode("utf-8"), policy


#: What to do when the app and the release differ, in one wording for both readers.
REINSTALL = (
    "Install the desktop app from the commit the launcher pins: run"
    " `windows/install-desktop.ps1 -Build` in a source checkout at that commit, or run"
    " that release's Valkama-Setup-<version>.exe. If the app is the newer of the two,"
    " `valkama launcher install` from its commit pins the matching release instead."
)


def _release_digests(release: Path) -> dict[str, str]:
    desktop = release / "desktop"
    manifest = json.loads((desktop / "package.json").read_bytes())
    build = manifest.get("build") if isinstance(manifest, dict) else None
    files = build.get("files") if isinstance(build, dict) else None
    if not isinstance(files, list) or "package.json" not in files:
        raise ValueError("expected build.files including package.json")
    digests = {}
    for name in files:
        if not isinstance(name, str) or not re.fullmatch(r"[\w.-]+(?:/[\w.-]+)*", name):
            raise ValueError("expected a literal desktop file name")
        source = (desktop / name).resolve()
        if not source.is_relative_to(desktop.resolve()):
            raise ValueError("file outside desktop")
        digests[name] = hashlib.sha256(source.read_bytes()).hexdigest()
    return digests


def _build_digests(app: Path) -> dict[str, str]:
    resources = app.parent / "resources"
    stamp = json.loads((resources / "desktop-sources.json").read_bytes())
    files = stamp.get("files") if isinstance(stamp, dict) else None
    if (
        not isinstance(files, dict)
        or not files
        or not all(
            isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value)
            for value in files.values()
        )
    ):
        raise ValueError("invalid desktop build stamp")
    with (resources / "app.asar").open("rb") as archive:
        if hashlib.file_digest(archive, "sha256").hexdigest() != stamp.get("archive"):
            raise ValueError("app.asar does not match its build stamp")
    return files


def packed_sources(release: Path | None) -> dict[str, object]:
    """Whether the installed app packs the `desktop/` sources of `release`; reads only.

    `state` is `unsupported` off Windows, `absent` with no app installed, `no-release`
    when the launcher pins none, `current`, `differs` (with the paths in `differs`), or
    `unreadable` when either side cannot be read, with the reason in `detail`.
    """

    if sys.platform != "win32":
        return {"state": "unsupported"}
    app = installed_path()
    if app is None:
        return {"state": "absent"}
    if release is None:
        return {"app": app, "state": "no-release", "fix": "Run `valkama launcher install`."}
    return compare_sources(release, Path(app))


def compare_sources(release: Path, app: Path) -> dict[str, object]:
    """Compare the archive beside a staged or installed executable with one source tree."""

    reading: dict[str, object] = {"app": str(app), "release": str(release)}
    try:
        packed = _build_digests(app)
    except (OSError, ValueError, RecursionError) as error:
        detail = f"the desktop build cannot be verified: {error}"
        return {**reading, "state": "unreadable", "detail": detail, "fix": REINSTALL}
    try:
        expected = _release_digests(release)
    except (OSError, ValueError, RecursionError) as error:
        detail = f"the release's desktop sources cannot be read: {error}"
        return {**reading, "state": "unreadable", "detail": detail, "fix": REINSTALL}
    differs = sorted(
        name for name in packed.keys() | expected.keys() if packed.get(name) != expected.get(name)
    )
    if not differs:
        return {**reading, "state": "current"}
    return {**reading, "state": "differs", "differs": differs, "fix": REINSTALL}


__all__ = [
    "QUESTIONS",
    "QUESTION_ID",
    "REINSTALL",
    "REVEAL_QUESTION",
    "compare_sources",
    "handoff_page",
    "installed_path",
    "open_card",
    "packed_sources",
    "question_order",
    "show_icon",
]
