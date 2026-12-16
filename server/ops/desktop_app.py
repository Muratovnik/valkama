"""Hand a work item's address to the desktop app installed on this machine.

An agent client's chat keeps a link only for ordinary schemes and opens it in the
default browser, so a click reaches the listener through a new tab. The listener
starts the app with the card's route and returns a fallback link for opening the card
in the browser. This module owns the desktop launch and the fallback page.

It also knows what the app was built from. `launcher install` publishes the server
and the web build, but the window is a separate artifact, and its version does not
move with its sources, so an app built long ago reads as current. `packed_sources`
compares the files it packs with the `desktop/` sources of the release the launcher
pins, for `launcher status` and `doctor` to say when the two drifted apart.
"""

from __future__ import annotations

import base64
import fnmatch
import hashlib
import html
import json
import os
import re
import struct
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
    found = url_schemes.scheme_executable(_SCHEME)
    if not local or not found:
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

    if port != configuration.listener_port():
        return False
    app = installed_path()
    if app is None:
        return False
    environment = {k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"}
    environment["VALKAMA_PORT"] = str(port)
    try:
        processes.start_detached(
            [app, f"{_OPEN_PATH_SWITCH}{location}"],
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


#: The archive electron-builder packs the app's own files into, beside the executable.
_ARCHIVE = ("resources", "app.asar")

#: The keys electron-builder drops from the `package.json` it packs (app-builder-lib's
#: `cleanupPackageJson`, with scripts and keywords removed as it does by default), so the
#: packed manifest is compared with the source one without them.
_BUILD_ONLY_KEYS = frozenset(
    {
        "ava",
        "build",
        "bundleDependencies",
        "contributors",
        "devDependencies",
        "dist",
        "eslintConfig",
        "gitHead",
        "jspm",
        "keywords",
        "nyc",
        "scripts",
        "tags",
        "xo",
    }
)

#: What to do when the app and the release differ, in one wording for both readers.
REINSTALL = (
    "Install the desktop app from the commit the launcher pins: run"
    " `windows/install-desktop.ps1 -Build` in a source checkout at that commit, or run"
    " that release's Valkama-Setup-<version>.exe. If the app is the newer of the two,"
    " `valkama launcher install` from its commit pins the matching release instead."
)


_INVALID_MANIFEST = (ValueError, RecursionError)


class _UnreadableError(ValueError):
    """An archive or a release whose layout this reading cannot follow."""


def _archive_files(archive: Path) -> dict[str, bytes | None]:
    """Every file an asar archive holds, by its path inside the archive.

    The format is a header and the files' bytes after it: four bytes saying four, the
    header's length, then the header as a length-prefixed JSON string whose tree gives
    each file's size and its offset from the end of the header. A file kept outside the
    archive (`unpacked`) is read from the `.unpacked` directory beside it.
    """

    data = archive.read_bytes()
    if len(data) < 16:
        raise _UnreadableError("the archive is shorter than its header")
    marker, header_size, payload, length = struct.unpack_from("<4I", data)
    base = 8 + header_size
    # @electron/asar's inner Pickle holds a length word and the JSON padded
    # to four bytes. Its payload size also determines where the reader starts.
    padded = length + (-length % 4)
    if marker != 4 or header_size != 4 + payload or payload != 4 + padded or base > len(data):
        raise _UnreadableError("the archive's header does not fit the file")
    header = json.loads(data[16 : 16 + length].decode("utf-8"))
    unpacked = archive.with_name(archive.name + ".unpacked")
    files: dict[str, bytes | None] = {}
    pending: list[tuple[str, object]] = [("", header)]
    while pending:
        prefix, node = pending.pop()
        children = node.get("files") if isinstance(node, dict) else None
        if not isinstance(children, dict):
            raise _UnreadableError(f"the archive's entry {prefix or '/'} is not a directory")
        for name, entry in children.items():
            if (
                not isinstance(entry, dict)
                or "link" in entry
                or type(entry.get("unpacked", False)) is not bool
                or ("files" in entry and ("offset" in entry or "size" in entry))
                or name in {"", ".", ".."}
                or any(separator in name for separator in "/\\:")
            ):
                raise _UnreadableError(f"the archive holds an entry it cannot name: {prefix}{name}")
            path = f"{prefix}{name}"
            if "files" in entry:
                pending.append((f"{path}/", entry))
                continue
            size, offset = entry.get("size"), entry.get("offset")
            if type(size) is not int or size < 0:
                raise _UnreadableError(f"the archive does not say how large {path} is")
            if entry.get("unpacked") is True:
                contents = unpacked.joinpath(*path.split("/")).read_bytes()
                # An external file can drift independently of the archive. Report
                # the changed file even when its new bytes match the checkout.
                files[path] = contents if len(contents) == size else None
                continue
            if not isinstance(offset, str) or not offset.isascii() or not offset.isdecimal():
                raise _UnreadableError(f"the archive does not say where {path} is")
            start = base + int(offset)
            if start + size > len(data):
                raise _UnreadableError(f"the archive's {path} lies past its end")
            files[path] = data[start : start + size]
    return files


def _release_files(release: Path) -> dict[str, bytes]:
    """The `desktop/` files a release's own build configuration says the app packs."""

    desktop = release / "desktop"
    manifest = json.loads((desktop / "package.json").read_bytes().decode("utf-8"))
    build = manifest.get("build") if isinstance(manifest, dict) else None
    patterns = build.get("files") if isinstance(build, dict) else None
    if not isinstance(patterns, list) or not all(isinstance(item, str) for item in patterns):
        raise _UnreadableError("the release's desktop/package.json names no files to pack")
    # The installer also compares a checkout, whose node_modules and build
    # outputs can dwarf the app. Literal file lists need no tree traversal.
    sources: list[str] | None = None
    chosen = {"package.json"}
    for pattern in patterns:
        excluded = pattern.startswith("!")
        name = pattern.lstrip("!")
        if any(c in name for c in "*?["):
            if sources is None:
                sources = [
                    path.relative_to(desktop).as_posix()
                    for path in desktop.rglob("*")
                    if path.is_file()
                ]
            matched = {path for path in sources if fnmatch.fnmatchcase(path, name)}
        elif (
            not name
            or ".." in name.split("/")
            or name.startswith("/")
            or "\\" in name
            or ":" in name
        ):
            raise _UnreadableError(f"invalid desktop package path: {name}")
        else:
            matched = {name}
        chosen = chosen - matched if excluded else chosen | matched
    return {path: (desktop / path).read_bytes() for path in chosen}


def _same_manifest(packed: bytes, source: bytes) -> bool:
    """Whether the packed `package.json` is the source one less what the build drops."""

    # JSON has one number type. Wrap numbers in a type JSON cannot express,
    # so 1 and 1.0 compare equal without also equating them to True.
    decoder = json.JSONDecoder(parse_int=lambda n: (int(n),), parse_float=lambda n: (float(n),))
    packed_value = decoder.decode(packed.decode("utf-8"))
    source_value = decoder.decode(source.decode("utf-8"))
    if not isinstance(source_value, dict):
        return False
    kept = {
        key: value
        for key, value in source_value.items()
        if key not in _BUILD_ONLY_KEYS and not key.startswith("_")
    }
    return bool(packed_value == kept)


def packed_sources(release: Path | None) -> dict[str, object]:
    """Whether the installed app packs the `desktop/` sources of `release`; reads only.

    The comparison is of the bytes themselves: each file the release's build
    configuration packs against the same path in the archive, and a file on one side
    only is a difference too. `package.json` is the one file the build rewrites, so it
    is compared as JSON without the keys the build drops. The app's version is not
    asked, because it stays the same across changes to everything it packs.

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
    archive = app.parent.joinpath(*_ARCHIVE)
    try:
        packed = _archive_files(archive)
    except (OSError, ValueError, RecursionError) as error:
        detail = f"the app's {archive.name} cannot be read: {error}"
        return {**reading, "state": "unreadable", "detail": detail, "fix": REINSTALL}
    try:
        expected = _release_files(release)
    except (OSError, ValueError, RecursionError) as error:
        detail = f"the release's desktop sources cannot be read: {error}"
        return {**reading, "state": "unreadable", "detail": detail, "fix": REINSTALL}
    differs = []
    for path in sorted(packed.keys() | expected.keys()):
        contents = packed.get(path)
        if contents is None or path not in expected:
            differs.append(path)
        elif path == "package.json":
            try:
                same = _same_manifest(contents, expected[path])
            except _INVALID_MANIFEST:
                same = False
            if not same:
                differs.append(path)
        elif contents != expected[path]:
            differs.append(path)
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
]
