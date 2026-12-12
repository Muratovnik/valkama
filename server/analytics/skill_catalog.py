"""Read the local skill folders of one project and one client without following links.

Only names and relative installation labels leave this module. A plugin path from an index
is a selector inside the client's own cache. It never authorizes reading another root.
"""

from __future__ import annotations

import json
import os
import re
import stat
import tomllib
from collections.abc import Iterator
from dataclasses import dataclass, field
from itertools import islice
from pathlib import Path

from ..ops.skills import client_home

_MAX_ENTRIES = 512
_MAX_CONFIG = 2 * 1024 * 1024
_MAX_HEADER = 16 * 1024
_PART = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.+-]{0,127}")
_NAME = re.compile(r"[\w][\w.:-]{0,127}")
_NAME_LINE = re.compile(r"""name\s*:\s*(['"]?)([\w][\w.:-]{0,127})\1\s*(?:#.*)?""")
_READ_ERRORS = (OSError, ValueError, RecursionError)


def _mode(path: Path) -> int:
    """Refuse redirects before descending into a directory, including Windows junctions."""

    try:
        info = path.lstat()
    except FileNotFoundError:
        return 0
    if (
        (stat.S_ISREG(info.st_mode) and info.st_nlink != 1)
        or stat.S_ISLNK(info.st_mode)
        or (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    ):
        raise ValueError("linked source")
    return info.st_mode


def directory(path: Path) -> bool:
    if not path.is_absolute() or path.as_posix().startswith("//") or ".." in path.parts:
        raise ValueError("local absolute directory required")
    for folder in (*reversed(path.parents), path):
        mode = _mode(folder)
        if not mode:
            return False
        if not stat.S_ISDIR(mode):
            raise ValueError("expected a directory")
    return True


def _read(path: Path, limit: int) -> bytes | None:
    if not directory(path.parent):
        return None
    mode = _mode(path)
    if not mode:
        return None
    if not stat.S_ISREG(mode):
        raise ValueError("expected a regular file")
    with path.open("rb") as source:
        return source.read(limit + 1)


def settings(path: Path) -> dict:
    data = _read(path, _MAX_CONFIG)
    if data is None:
        return {}
    if len(data) > _MAX_CONFIG:
        raise ValueError("oversized settings")
    text = data.decode("utf-8-sig")
    value = tomllib.loads(text) if path.suffix == ".toml" else json.loads(text)
    if not isinstance(value, dict):
        raise ValueError("expected a settings object")
    return value


def _metadata(data: bytes, folder: str, *, claude: bool) -> tuple[str, str | None]:
    """Keep only simple scalar names and the two Claude invocation restrictions."""

    lines = data[:_MAX_HEADER].decode("utf-8-sig", "replace").splitlines()
    if not lines or lines[0].strip() != "---":
        if claude and _NAME.fullmatch(folder):
            return folder, None
        raise ValueError("missing skill metadata")
    name = None
    flags: dict[str, bool] = {}
    for line in lines[1:]:
        if line.rstrip() == "---":
            if name is None:
                if not claude or not _NAME.fullmatch(folder):
                    break
                name = folder
            manual = flags.get("disable-model-invocation", False)
            model_only = not flags.get("user-invocable", True)
            if manual and model_only:
                return name, "unknown"
            if manual:
                return name, "user-invocable-only"
            if model_only:
                return name, "model-only"
            return name, None
        key, _, value = line.partition(":")
        if claude and key.rstrip() in {"disable-model-invocation", "user-invocable"}:
            flag = value.partition("#")[0].strip().lower()
            if flag not in {"true", "false"} or key.rstrip() in flags:
                raise ValueError("unsupported invocation restriction")
            flags[key.rstrip()] = flag == "true"
        if re.match(r"^name\s*:", line):
            match = _NAME_LINE.fullmatch(line)
            if not match or name is not None:
                break
            name = match[2]
    raise ValueError("unsupported skill name")


@dataclass(frozen=True)
class Installation:
    name: str
    path: Path
    source: str
    location: str
    restriction: str | None = None
    plugin: str | None = None
    uncertain: bool = False


@dataclass
class Catalog:
    client: str
    root: Path
    home: Path = field(init=False)
    partial: bool = False
    entries: list[Installation] = field(default_factory=list)
    _remaining: int = _MAX_ENTRIES

    def __post_init__(self) -> None:
        self.home = client_home(self.client)

    def _folders(self, path: Path) -> Iterator[Path]:
        if self._remaining <= 0:
            self.partial = True
            return
        if not directory(path):
            return
        with os.scandir(path) as entries:
            for entry in entries:
                if self._remaining <= 0:
                    self.partial = True
                    return
                self._remaining -= 1
                if entry.name.startswith("."):
                    continue
                child = Path(entry.path)
                try:
                    if stat.S_ISDIR(_mode(child)):
                        if _PART.fullmatch(child.name):
                            yield child
                        else:
                            self.partial = True
                except _READ_ERRORS:
                    self.partial = True

    def _scan(
        self,
        path: Path,
        source: str,
        base: Path,
        plugin: str | None = None,
        *,
        uncertain: bool = False,
    ) -> None:
        try:
            for folder in self._folders(path):
                skill = folder / "SKILL.md"
                try:
                    data = _read(skill, _MAX_HEADER)
                    if data is None:
                        continue
                    name, restriction = _metadata(data, folder.name, claude=self.client == "claude")
                    if plugin:
                        prefix = plugin.partition("@")[0] + ":"
                        if not name.startswith(prefix):
                            name = prefix + name
                    location = skill.relative_to(base).as_posix()
                    self.entries.append(
                        Installation(name, skill, source, location, restriction, plugin, uncertain)
                    )
                except _READ_ERRORS:
                    self.partial = True
        except _READ_ERRORS:
            self.partial = True

    def _codex_plugins(self) -> None:
        for market in self._folders(self.home / "plugins/cache"):
            for plugin in self._folders(market):
                versions = list(self._folders(plugin))
                key = f"{plugin.name}@{market.name}"
                for version in versions:
                    self._scan(
                        version / "skills", "plugin", self.home, key, uncertain=len(versions) != 1
                    )

    def _claude_plugins(self) -> None:
        plugins = settings(self.home / "plugins/installed_plugins.json").get("plugins", {})
        if not isinstance(plugins, dict):
            raise ValueError("invalid plugin index")
        cache = self.home / "plugins/cache"
        visited = set()
        for key, records in islice(plugins.items(), _MAX_ENTRIES):
            name, _, market = key.partition("@")
            if not (
                _PART.fullmatch(name) and _PART.fullmatch(market) and isinstance(records, list)
            ):
                self.partial = True
                continue
            for record in records:
                if not isinstance(record, dict):
                    self.partial = True
                    continue
                if record.get("scope") != "user":
                    project = record.get("projectPath")
                    if record.get("scope") not in ("project", "local") or not isinstance(
                        project, str
                    ):
                        self.partial = True
                        continue
                    if Path(project) != self.root:
                        continue
                target = record.get("installPath")
                if not isinstance(target, str):
                    self.partial = True
                    continue
                path = Path(target)
                if path.parent != cache / market / name or not _PART.fullmatch(path.name):
                    self.partial = True
                    continue
                if path not in visited:
                    visited.add(path)
                    self._scan(path / "skills", "plugin", self.home, key)
        if len(plugins) > _MAX_ENTRIES:
            self.partial = True

    def discover(self) -> None:
        self._scan(self.home / "skills", "user", self.home)
        if self.client == "codex":
            self._scan(Path.home() / ".agents/skills", "agents", Path.home())
            self._scan(self.home / "skills/.system", "bundled", self.home)
            self._scan(self.root / ".agents/skills", "project", self.root)
        else:
            self._scan(self.root / ".claude/skills", "project", self.root)
        try:
            if self.client == "codex":
                self._codex_plugins()
            else:
                self._claude_plugins()
        except _READ_ERRORS:
            self.partial = True
