"""The local skill switches in effect at a registered project root.

This snapshot never starts either client or reads usage. A client may impose further
restrictions at launch, and a cache alone cannot establish plugin activation.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from collections.abc import Callable
from pathlib import Path

from ..ops.skills import CLIENTS
from ..projects import project_registry, scopes
from .skill_catalog import Catalog, Installation, directory, settings

_State = tuple[str, str]
_Resolver = Callable[[Installation], _State]
_UNKNOWN = ("unknown", "unknown")
_DEFAULT = ("on", "default")
_ERRORS = (OSError, ValueError, RuntimeError)


def _mapping(data: dict, key: str) -> dict:
    value = data.get(key, {})
    if not isinstance(value, dict):
        raise ValueError("invalid setting")
    return value


def _switch(enabled: object, rule: str) -> _State:
    if not isinstance(enabled, bool):
        return _UNKNOWN
    return ("on" if enabled else "off", rule)


def _claude(catalog: Catalog) -> _Resolver:
    layers = [
        ("local", settings(catalog.root / ".claude/settings.local.json")),
        ("project", settings(catalog.root / ".claude/settings.json")),
        ("user", settings(catalog.home / "settings.json")),
    ]
    switches = [(scope, _mapping(data, "skillOverrides")) for scope, data in layers]
    plugins = [(scope, _mapping(data, "enabledPlugins")) for scope, data in layers]
    personal = {item.path.parent.name for item in catalog.entries if item.source == "user"}
    names = Counter(
        item.name
        for item in catalog.entries
        if not (item.source == "project" and item.path.parent.name in personal)
    )

    def resolve(item: Installation) -> _State:
        if item.source == "project" and item.path.parent.name in personal:
            return ("shadowed", "personal")
        if names[item.name] > 1:
            return _UNKNOWN
        restriction = (item.restriction, "metadata") if item.restriction else _DEFAULT
        if item.plugin:
            for scope, enabled in plugins:
                if item.plugin in enabled:
                    gate = _switch(enabled[item.plugin], scope)
                    return restriction if gate[0] == "on" and item.restriction else gate
            return _UNKNOWN
        for scope, overrides in switches:
            if item.name in overrides:
                mode = overrides[item.name]
                if mode in ("on", "off", "name-only", "user-invocable-only"):
                    return mode, scope
                return _UNKNOWN
        return restriction

    return resolve


def _codex(catalog: Catalog) -> _Resolver:
    user = settings(catalog.home / "config.toml")
    trust = next(
        (
            _mapping(user["projects"], path).get("trust_level")
            for path in _mapping(user, "projects")
            if Path(path) == catalog.root
        ),
        None,
    )
    project = {} if trust == "untrusted" else settings(catalog.root / ".codex/config.toml")
    layers = [("project", project), ("user", user)]
    plugins = [(scope, _mapping(data, "plugins")) for scope, data in layers]
    bundled = [(scope, _mapping(_mapping(data, "skills"), "bundled")) for scope, data in layers]

    # Per-skill selectors are user or session settings. Only bundled and plugin switches
    # here admit a trusted project's config.toml. No session is running for this read.
    selectors = _mapping(user, "skills").get("config", [])
    if not isinstance(selectors, list):
        raise ValueError("invalid skill selectors")
    rules: dict[str | Path, tuple[int, _State]] = {}
    for index, row in enumerate(selectors):
        if not isinstance(row, dict) or ("path" in row) == ("name" in row):
            raise ValueError("one selector required")
        selector = row.get("name", row.get("path"))
        if not isinstance(selector, str) or not selector:
            raise ValueError("invalid selector")
        key: str | Path = selector
        if "path" in row:
            key = Path(selector)
            if not key.is_absolute():
                raise ValueError("absolute selector required")
        rules[key] = (index, _switch(row.get("enabled"), "path" if "path" in row else "name"))

    def configured(scope: str, enabled: object) -> _State:
        if scope == "project" and trust != "trusted":
            return _UNKNOWN
        return _switch(enabled, scope)

    def resolve(item: Installation) -> _State:
        gate = _DEFAULT
        if item.source == "project" and trust == "untrusted":
            return _UNKNOWN
        if item.source == "bundled":
            for scope, options in bundled:
                if "enabled" in options:
                    gate = configured(scope, options["enabled"])
                    break
        if item.plugin:
            if item.uncertain:
                return _UNKNOWN
            gate = _UNKNOWN
            for key in (item.plugin, "_default"):
                for scope, options in plugins:
                    option = _mapping(options, key)
                    if "enabled" in option:
                        gate = configured(scope, option["enabled"])
                        break
                else:
                    continue
                break
        if gate[0] != "on":
            return gate
        default = (-1, gate)
        return max(rules.get(item.path, default), rules.get(item.name, default))[1]

    return resolve


def _client(client: str, root: Path) -> dict:
    answer: dict = {"client": client, "status": "unavailable", "entries": []}
    try:
        catalog = Catalog(client, root)
        if not directory(catalog.home):
            answer["status"] = "absent"
            return answer
        catalog.discover()
    except _ERRORS:
        return answer
    try:
        resolve = _codex(catalog) if client == "codex" else _claude(catalog)
    except _ERRORS:
        resolve = None
    for item in catalog.entries:
        try:
            state, rule = _UNKNOWN if resolve is None else resolve(item)
        except ValueError:
            state, rule = _UNKNOWN
        answer["entries"].append(
            {
                "name": item.name,
                "source": item.source,
                "location": item.location,
                "plugin": item.plugin,
                "state": state,
                "rule": rule,
            }
        )
    if resolve is not None:
        answer["status"] = "partial" if catalog.partial else "ready"
    return answer


def profile(conn: sqlite3.Connection, project: str) -> dict | None:
    """Only a project bound to this store may select a directory."""

    identity = scopes.identity_in(conn)
    listing = project_registry.read_registry()
    if not identity or listing["status"] != "available":
        return None
    for entry in listing["projects"]:
        if entry["project_id"] != project or not project_registry.home_space(entry, identity):
            continue
        root = Path(entry["canonical_root"])
        try:
            if not directory(root):
                return None
        except _ERRORS:
            return None
        return {"project": project, "clients": [_client(client, root) for client in CLIENTS]}
    return None
