"""The Valkama skill, installed where each client finds its user's skills.

The skill is the procedure an agent follows around the planning tools, and it
has to match the tools the client actually runs. Those come from the release
the launcher pins, so the skill does too: the files are copied from that
release's `server/skill/valkama`, and a `launcher install` that pins another
release refreshes every copy installed here. A checkout's own edits reach
agents the way its code does, through the next install.

Each client keeps its user's skills in a directory it reads by itself, and
neither needs its configuration touched for a skill there: Claude Code reads
`~/.claude/skills` (under `CLAUDE_CONFIG_DIR` when that is set), and Codex reads
`~/.agents/skills`, the user location its `~/.codex/skills` predecessor is kept
beside for compatibility. This writes only there, never `~/.claude.json` or
`~/.codex/config.toml`, the same rule `setup` keeps for registrations.

A copy is Valkama's only while it can prove it: a manifest beside the files
records each one's digest. A directory without the manifest is somebody else's
skill and is left alone; a managed file edited by hand is drifted and is not
overwritten or removed without `force`. Removing a copy removes the files the
manifest names and nothing else.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

from .. import atomic_files, git_worktrees, launcher
from ..path_names import reserved_segment

SKILL_NAME = "valkama"

#: The skill's place inside a release or a checkout.
SOURCE_PARTS = ("server", "skill", SKILL_NAME)

#: The file that makes an installed copy Valkama's.
MANIFEST_NAME = ".valkama-skill.json"
SCHEMA_VERSION = 1

CLIENTS = ("claude", "codex")
CLIENT_TITLES = {"claude": "Claude Code", "codex": "Codex"}

#: What an installed copy can be. `outdated` is a managed copy of another
#: release's skill; `drifted` one whose files no longer match their manifest;
#: `unmanaged` a directory of that name Valkama did not write.
STATES = ("missing", "installed", "outdated", "drifted", "unmanaged")


class SkillError(RuntimeError):
    """The skill cannot be installed from here, or a client was misnamed."""


@dataclass(frozen=True)
class Skill:
    """The skill a copy is compared with: where it comes from, and its files."""

    origin: str
    directory: str
    revision: str | None
    files: dict[str, bytes] = field(default_factory=dict)

    def digests(self) -> dict[str, str]:
        return {name: _digest(data) for name, data in sorted(self.files.items())}

    def described(self) -> dict[str, object]:
        return {
            "origin": self.origin,
            "directory": self.directory,
            "revision": self.revision,
            "files": sorted(self.files),
        }


#: What `uninstall` compares with: no files, so every managed copy is removable.
_NOTHING = Skill(origin="none", directory="", revision=None)


def client_home(client: str) -> Path:
    """The directory whose presence says the client is set up for this user."""

    if client == "claude":
        configured = os.environ.get("CLAUDE_CONFIG_DIR")
        return Path(configured).expanduser() if configured else Path.home() / ".claude"
    if client == "codex":
        configured = os.environ.get("CODEX_HOME")
        return Path(configured).expanduser() if configured else Path.home() / ".codex"
    raise SkillError(f"unknown client {client!r}; expected one of {', '.join(CLIENTS)}")


def target(client: str) -> Path:
    """Where the client looks for this user's copy of the skill."""

    if client == "claude":
        return client_home("claude") / "skills" / SKILL_NAME
    if client == "codex":
        return Path.home() / ".agents" / "skills" / SKILL_NAME
    raise SkillError(f"unknown client {client!r}; expected one of {', '.join(CLIENTS)}")


def detected() -> list[str]:
    """The clients this user has: those whose own directory exists."""

    return [client for client in CLIENTS if client_home(client).is_dir()]


def source(launcher_directory: str | None = None) -> Skill:
    """The skill of the release the launcher pins, or of this code when none is.

    `origin` says which: `pinned` when the launcher names a release that is
    there, `running` otherwise — a development run, or no launcher at all.
    """

    try:
        state = launcher.status(launcher_directory)
    except launcher.LauncherError:
        state = {}
    script = state.get("source_script")
    revision = state.get("revision")
    if state.get("state") == "installed" and state.get("source_available") and script:
        origin, root = "pinned", Path(str(script)).parent
    else:
        origin, root, revision = "running", launcher.source_script().parent, None
    directory = root.joinpath(*SOURCE_PARTS)
    return Skill(
        origin=origin,
        directory=str(directory),
        revision=revision if isinstance(revision, str) else None,
        files=_files(directory),
    )


def _files(directory: Path) -> dict[str, bytes]:
    """Every file of the skill, by its path inside the skill, as stored."""

    if not (directory / "SKILL.md").is_file():
        return {}
    return {
        path.relative_to(directory).as_posix(): path.read_bytes()
        for path in sorted(directory.rglob("*"))
        if path.is_file() and "__pycache__" not in path.relative_to(directory).parts
    }


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _linked(path: Path) -> bool:
    return git_worktrees.is_reparse_point(path)


def _owned(path: Path, name: str) -> bool:
    """Manifest names are relative POSIX paths even on Windows. Never follow a link."""

    if not name or name.casefold() == MANIFEST_NAME.casefold() or "\\" in name:
        return False
    current = path
    for part in name.split("/"):
        if part in {"", ".", ".."} or reserved_segment(part):
            return False
        current /= part
        if _linked(current):
            return False
    return True


@dataclass
class _Inspection:
    """The bytes that justified taking ownership, including the manifest itself."""

    original: dict[str, bytes | None] = field(default_factory=dict)
    recorded: dict[str, str] = field(default_factory=dict)
    problem: str | None = None


def _manifest(
    path: Path, inspection: _Inspection
) -> tuple[dict[str, object] | None, dict[str, str], str | None]:
    """The manifest of a copy, the digests it records, and why it is unusable if it is."""

    if _linked(path) or _linked(path / MANIFEST_NAME):
        return None, {}, "the copy or its manifest is a link"
    try:
        raw = atomic_files.contents(path / MANIFEST_NAME)
        inspection.original[MANIFEST_NAME] = raw
        if raw is None:
            return None, {}, None
        document = json.loads(raw.decode("utf-8"))
    except (OSError, ValueError, RecursionError) as error:
        return None, {}, f"its manifest cannot be read: {error}"
    if not isinstance(document, dict):
        return None, {}, "its manifest is not a JSON object"
    version = document.get("schema_version")
    files = document.get("files")
    if (
        type(version) is not int
        or version != SCHEMA_VERSION
        or document.get("skill") != SKILL_NAME
        or not isinstance(files, dict)
        or "SKILL.md" not in files
        or not all(
            isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest) and _owned(path, name)
            for name, digest in files.items()
        )
    ):
        return None, {}, "its manifest is not one this build wrote"
    return document, files, None


def _contents(path: Path) -> set[str]:
    """Every file in a copy but its manifest, by its path inside the copy."""

    return {
        candidate.relative_to(path).as_posix()
        for candidate in path.rglob("*")
        if candidate.is_file() and candidate.name != MANIFEST_NAME
    }


def status(client: str, skill: Skill) -> dict[str, object]:
    """One client's copy, compared with its manifest and with `skill`."""

    return _inspect(client, skill, _Inspection())


def _inspect(client: str, skill: Skill, inspection: _Inspection) -> dict[str, object]:
    path = target(client)
    answer: dict[str, object] = {
        "client": client,
        "path": str(path),
        "detected": client_home(client).is_dir(),
        "revision": None,
        "source_revision": skill.revision,
        "detail": None,
    }

    def unsafe(state: str, reason: str) -> dict[str, object]:
        inspection.problem = reason
        return {
            **answer,
            "state": state,
            "detail": reason,
            "fix": (
                "Move the existing skill aside without following any links. "
                f"Then run valkama skill install --client {client}."
            ),
        }

    if _linked(path):
        return unsafe("unmanaged", "it is a link, which is never followed")
    if path.exists() and not path.is_dir():
        return unsafe("unmanaged", "the target is not a directory")
    if not path.is_dir() or not any(path.iterdir()):
        return {**answer, "state": "missing"}
    manifest, recorded, problem = _manifest(path, inspection)
    inspection.recorded = recorded
    if problem:
        return unsafe("drifted", problem)
    if not all(_owned(path, name) for name in skill.files):
        return unsafe("drifted" if manifest else "unmanaged", "unsafe skill path")
    if manifest is None:
        detail = "it has no Valkama manifest, so another tool or a person wrote it"
        return {**answer, "state": "unmanaged", "detail": detail}
    answer["revision"] = manifest.get("revision")
    problems = []
    for name, digest in sorted(recorded.items()):
        file = path / name
        if not file.is_file():
            problems.append(f"{name} is missing")
        else:
            contents = file.read_bytes()
            inspection.original[name] = contents
            if _digest(contents) != digest:
                problems.append(f"{name} was edited")
    problems.extend(f"{name} was added" for name in sorted(_contents(path) - set(recorded)))
    if problems:
        return {**answer, "state": "drifted", "detail": "; ".join(problems)}
    return {**answer, "state": "installed" if skill.digests() == recorded else "outdated"}


def _chosen(clients: list[str] | None) -> list[str]:
    if clients is None:
        return detected()
    for client in clients:
        target(client)  # refuses an unknown name
    return list(dict.fromkeys(clients))


def install(
    clients: list[str] | None = None,
    *,
    force: bool = False,
    launcher_directory: str | None = None,
) -> dict[str, object]:
    """Write the skill for each client named, or for each one this user has.

    Idempotent: a copy that already matches is left as it is. A drifted or
    unmanaged one is refused without `force`; with it, the skill's files are
    written over it and anything else in the directory stays and is named.
    """

    skill = source(launcher_directory)
    if not skill.files:
        raise SkillError(f"there is no skill at {skill.directory}")
    return {
        "skill": skill.described(),
        "clients": [_install_one(client, skill, force=force) for client in _chosen(clients)],
    }


def _install_one(client: str, skill: Skill, *, force: bool) -> dict[str, object]:
    inspection = _Inspection()
    current = _inspect(client, skill, inspection)
    state = current["state"]
    if state == "installed":
        return {**current, "action": "unchanged"}
    if inspection.problem:
        return {**current, "action": "refused"}
    if state in ("drifted", "unmanaged") and not force:
        return {
            **current,
            "action": "refused",
            "fix": f"valkama skill install --client {client} --force",
        }
    path = Path(str(current["path"]))
    previous = inspection.recorded
    if not all(_owned(path, name) for name in skill.files):
        return {**current, "action": "refused", "detail": "unsafe skill path"}
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "skill": SKILL_NAME,
        "revision": skill.revision,
        "origin": skill.origin,
        "files": skill.digests(),
    }
    updates: dict[str, bytes | None] = dict(sorted(skill.files.items()))
    for name in sorted(previous.keys() - skill.files.keys()):
        updates[name] = None
    updates[MANIFEST_NAME] = (
        json.dumps(manifest, ensure_ascii=False, indent=1, sort_keys=True) + "\n"
    ).encode()
    try:
        _publish(path, inspection, updates, force=force)
    except atomic_files.ChangeConflictError as error:
        return {**current, "action": "refused", "detail": str(error)}
    foreign = sorted(_contents(path) - set(skill.files))
    return {
        **status(client, skill),
        "action": "installed" if state == "missing" else "replaced",
        **({"foreign": foreign} if foreign else {}),
    }


def uninstall(clients: list[str] | None = None, *, force: bool = False) -> dict[str, object]:
    """Remove the files Valkama wrote, and the directory once nothing else is in it.

    Every client is considered when none is named, because a client may have
    been removed after the skill was installed for it. An unmanaged directory is
    never removed: nothing proves it is Valkama's to remove.
    """

    results = []
    for client in _chosen(clients) if clients is not None else list(CLIENTS):
        inspection = _Inspection()
        current = _inspect(client, _NOTHING, inspection)
        state = current["state"]
        if state == "missing":
            results.append({**current, "action": "unchanged"})
            continue
        if state == "unmanaged" or (state == "drifted" and not force):
            results.append({**current, "action": "refused"})
            continue
        path = Path(str(current["path"]))
        if inspection.problem or inspection.original.get(MANIFEST_NAME) is None:
            results.append({**current, "action": "refused"})
            continue
        updates = dict.fromkeys([*sorted(inspection.recorded), MANIFEST_NAME])
        try:
            _publish(path, inspection, updates, force=force)
        except atomic_files.ChangeConflictError as error:
            results.append({**current, "action": "refused", "detail": str(error)})
            continue
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()
        results.append({**status(client, _NOTHING), "action": "removed"})
    return {"clients": results}


def refresh(launcher_directory: str | None = None) -> list[dict[str, object]]:
    """After a launcher install: bring every copy Valkama manages to the pinned skill.

    Only copies that are Valkama's and unedited move; a missing, drifted or
    unmanaged one is left as it is, because installing for a client is a
    decision `skill install` makes, not a side effect of pinning a release.
    """

    skill = source(launcher_directory)
    if not skill.files:
        return []
    return [
        _install_one(client, skill, force=False)
        for client in CLIENTS
        if status(client, skill)["state"] in ("installed", "outdated")
    ]


def report(launcher_directory: str | None = None) -> dict[str, object]:
    """Every client's copy, read only, with the skill they are compared with."""

    skill = source(launcher_directory)
    return {"skill": skill.described(), "clients": copies(skill)}


def copies(skill: Skill | None = None) -> list[dict[str, object]]:
    """Every client's copy, read only: what `skill status` and the doctor show."""

    compared = skill if skill is not None else source()
    return [status(client, compared) for client in CLIENTS]


def _publish(
    path: Path, inspection: _Inspection, updates: dict[str, bytes | None], *, force: bool
) -> None:
    def replace(file: Path, before: bytes | None, after: bytes | None) -> bool:
        name = file.relative_to(path).as_posix()
        if _linked(path) or (_linked(file) if name == MANIFEST_NAME else not _owned(path, name)):
            raise atomic_files.ChangeConflictError(f"unsafe skill path: {file}")
        return atomic_files.replace_checked(file, before, after)

    changes = []
    for name, data in updates.items():
        before = inspection.original.get(name)
        # A forced install may take over an unmanaged file, but never a link.
        if (
            force
            and name != MANIFEST_NAME
            and name not in inspection.recorded
            and _owned(path, name)
            and not _linked(path)
        ):
            before = atomic_files.contents(path / name)
        changes.append((path / name, before, data))
    created: set[Path] = set()
    removed: set[Path] = set()
    for file, _, replacement in changes:
        parent = file.parent
        while parent != path:
            if replacement is None:
                removed.add(parent)
            elif not parent.exists():
                created.add(parent)
            parent = parent.parent
    try:
        atomic_files.write_group(changes, replace)
    except BaseException:
        _prune_empty(created)
        raise
    _prune_empty(removed)


def _prune_empty(directories: set[Path]) -> None:
    """Prune only parents of managed files. rmdir never removes a concurrent addition."""

    for directory in sorted(directories, key=lambda candidate: len(candidate.parts), reverse=True):
        with contextlib.suppress(OSError):
            if not _linked(directory):
                directory.rmdir()
