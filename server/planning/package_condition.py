"""The condition `package`: a stable version of a package on npm or PyPI.

The registry's own list of versions is read, not the version it installs by default: a new
major line is often out for days before that name moves to it. A version before its release
is not stable, and one whose files PyPI's authors all withdrew is not out.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from urllib import parse

from . import composed, model, outside_reads, versions
from .condition_kind import (
    FAR,
    NOT_YET,
    TAG,
    Answer,
    Outside,
    Params,
    Usage,
    Wait,
    came,
    minutes,
    one_of,
    outside,
    text,
)
from .outside_reads import Reader

_NAMES = {
    "npm": re.compile(r"(?:@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*", re.IGNORECASE),
    "pypi": re.compile(r"[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?", re.IGNORECASE),
}
NAME_LIMIT = 214
VERSION_LIMIT = 64
_EVERY = 360


def _parse(entry: Mapping[str, object]) -> dict[str, object]:
    registry = model.enum_field(entry.get("registry"), frozenset(_NAMES), "watch.registry")
    name = text(entry, "name", NAME_LIMIT)
    if _NAMES[registry].fullmatch(name) is None:
        raise model.PlanningError(f"{TAG} {name} is no name of a package on {registry}")
    bound = one_of(entry, ("at_least", "newer_than"), "a package")
    version = text(entry, bound, VERSION_LIMIT)
    if versions.read(version, npm=registry == "npm") is None:
        raise model.PlanningError(f"{TAG} {version} is no version: send one such as 27.0.0")
    return {
        "registry": registry,
        "name": name,
        "version": version,
        "newer": bound == "newer_than",
        "every": minutes(entry, _EVERY),
    }


def _listed(params: Params, reader: Reader) -> list[str]:
    """Every version the registry lists that somebody can install."""

    name = parse.quote(str(params["name"]), safe="@")
    if params["registry"] == "npm":
        found = reader.document(
            f"https://registry.npmjs.org/{name}", "application/vnd.npm.install-v1+json"
        )
        listed = found.get("versions") if isinstance(found, dict) else None
    else:
        found = reader.document(f"https://pypi.org/pypi/{name}/json", "application/json")
        listed = found.get("releases") if isinstance(found, dict) else None
        if isinstance(listed, dict):
            listed = {version: files for version, files in listed.items() if _installable(files)}
    if not isinstance(listed, dict):
        raise outside_reads.unread("shape", "the answer is not what it should be")
    return [str(version) for version in listed]


def _installable(files: object) -> bool:
    return isinstance(files, list) and any(
        isinstance(file, dict) and not file.get("yanked") for file in files
    )


def _look(wait: Wait, reader: Reader) -> Answer:
    params, npm = wait.params, wait.params["registry"] == "npm"
    stable = [
        (read, version)
        for version in _listed(params, reader)
        if len(version) <= VERSION_LIMIT
        and (read := versions.read(version, npm=npm)) is not None
        and read.stable
    ]
    if not stable:
        return Answer(NOT_YET, seen=composed.seen("none", "no stable version"))
    newest, version = max(stable)
    bound = versions.read(str(params["version"]), npm=npm)
    if bound is None or newest < bound or (params["newer"] and newest == bound):
        return Answer(NOT_YET, seen=composed.seen("version", version, version=version))
    registry, name = str(params["registry"]), str(params["name"])
    url = (
        f"https://www.npmjs.com/package/{name}/v/{version}"
        if npm
        else f"https://pypi.org/project/{name}/{version}/"
    )
    return came(
        "published",
        f"{name} {version} is on {REGISTRY_NAMES[registry]}: {url}",
        registry=registry,
        name=name,
        version=version,
        url=url,
    )


REGISTRY_NAMES = {"npm": "npm", "pypi": "PyPI"}


def _said(params: Params) -> composed.Text:
    registry, name, version = (str(params[key]) for key in ("registry", "name", "version"))
    bound = f"newer than {version}" if params["newer"] else f"{version} or newer"
    return composed.watch(
        "package",
        f"when {REGISTRY_NAMES[registry]} has {name} {bound}",
        registry=registry,
        name=name,
        version=version,
        newer=bool(params["newer"]),
    )


KIND = outside(
    "package",
    frozenset({"registry", "name", "at_least", "newer_than"}),
    Outside(_parse, _look),
    _said,
    lambda _params: FAR,
    (
        Usage(
            "`registry` (`npm` or `pypi`), `name`, `at_least` or `newer_than`",
            "a stable version not below `at_least`, or above `newer_than`, is published",
        ),
    ),
)
