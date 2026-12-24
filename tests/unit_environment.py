"""What a step ran in, kept with it: its development environment and the owner's policy.

For two unittest commands, evidence that they used the same linked environment.

A venv's python may itself be a link to the system interpreter. Take the
environment from the launcher path *before* following that last link. Only
inspect the standard isolated layout the worktree helper shares. Never start
a program named by an old record.
"""

from __future__ import annotations

import hashlib
import json
import os
import stat
import sys
import sysconfig
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from pathlib import Path

from server import git_worktrees
from tests import commit_steps
from tests.step_command import unwrapped
from windows import release


def _digest(values: object) -> str:
    return hashlib.sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()


def _file(path: Path) -> str:
    if not stat.S_ISREG(path.stat().st_mode):
        raise ValueError(path)
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def _link(program: Path) -> str:
    """The alias a step went through. Another one after it, to any target, voids the evidence."""

    link = program.parent.parent.lstat()
    return _digest(
        [link.st_dev, link.st_ino, link.st_mtime_ns, getattr(link, "st_birthtime_ns", None)]
    )


def _runtime_files(program: Path) -> list[Path]:
    config = program.parent.parent / "pyvenv.cfg"
    if not config.is_file() or config.stat().st_size > 65536:
        raise ValueError(config)
    settings = {
        key.strip().lower(): value.strip()
        for line in config.read_text(encoding="utf-8").splitlines()
        for key, sep, value in [line.partition("=")]
        if sep
    }
    # The file keeps the version the environment was built on, and a patch
    # upgrade of `home` in place leaves it behind. The runtime digest hashes the
    # interpreter that runs now, so only the minor version must agree here.
    version = settings.get("version", settings.get("version_info", ""))
    if version.split(".")[:2] != [str(sys.version_info.major), str(sys.version_info.minor)]:
        raise ValueError(version)
    if settings.get("include-system-site-packages", "").lower() != "false":
        raise ValueError(config)
    home = Path(settings.get("home", ""))
    base = Path(sys.base_prefix)
    if not home.is_absolute() or not home.samefile(base if os.name == "nt" else base / "bin"):
        raise ValueError(home)
    files = [config, program]
    # The Windows launcher follows home, which may itself be a junction.
    if os.name == "nt":
        files += [
            home / "python.exe",
            home / f"python{sys.version_info.major}{sys.version_info.minor}.dll",
        ]
    return files


def _target(program: Path, files: Sequence[Path]) -> str:
    """A cheap check of both links, including replacement at the same path."""

    def identity(path: Path) -> tuple[str, int, int, int, int]:
        info = path.stat()
        return (
            os.path.normcase(path.resolve(strict=True)),
            info.st_dev,
            info.st_ino,
            info.st_size,
            info.st_mtime_ns,
        )

    return _digest([identity(path) for path in (program.parent.parent, *files)])


def _packages(directory: Path) -> Iterator[tuple[str, str]]:
    # Hash installed files, since a local edit need not bump the version.
    with os.scandir(directory) as entries:
        for item in sorted(entries, key=lambda item: item.name):
            if item.is_symlink() or item.is_junction():
                raise ValueError(item.path)
            if item.is_dir():
                if item.name != "__pycache__":
                    for name, digest in _packages(Path(item.path)):
                        yield f"{item.name}/{name}", digest
                continue
            path = Path(item.path)
            # A path file can load code from outside the environment. The
            # pinned coverage startup hook lives inside it and is hashed too.
            if path.suffix in {".pth", ".egg-link"} and item.name not in {
                "a1_coverage.pth",
                "_virtualenv.pth",
            }:
                raise ValueError(item.path)
            yield item.name, _file(path)


def _snapshot(program: Path) -> dict[str, str]:
    prefix = program.parent.parent
    try:
        link = _link(program)
        files = _runtime_files(program)
        target = _target(program, files)
        # Windows puts the prefix itself on sys.path. Cover that directory
        # as well as its Lib/site-packages instead of guessing its contents.
        if os.name == "nt":
            library = prefix
        elif sys.platlibdir == "lib":
            library = Path(sysconfig.get_path("purelib", scheme="venv", vars={"base": str(prefix)}))
        else:
            return {}
        return {
            "link": link,
            "target": target,
            "runtime": _digest([sys.version, *map(_file, files)]),
            "packages": _digest(list(_packages(library))),
        }
    except OSError, ValueError:
        return {}


def environment_home(program: str) -> str | None:
    """The development environment a program stands in, by its real path, None outside one.

    A worktree links its `.venv` to the main checkout's, and the link goes with the worktree,
    so a record keeps where it led while the step ran.
    """

    path = Path(program)
    prefix = path.parent.parent
    if not path.is_absolute() or prefix.name != ".venv" or not (prefix / "pyvenv.cfg").is_file():
        return None
    return git_worktrees.canonical(prefix)


def mode(environment: Mapping[str, str]) -> str:
    """Keep only a fingerprint of inherited assertion and warning settings."""
    return _digest([environment.get(key, "") for key in ("PYTHONOPTIMIZE", "PYTHONWARNINGS")])


@contextmanager
def observe(
    argv: Sequence[str], cwd: Path, environment: Mapping[str, str]
) -> Iterator[dict[str, object]]:
    """Bind the evidence to this step, even when it joins a much older record."""

    evidence: dict[str, object] = {}
    policy = commit_steps.policy(argv, cwd, environment)
    argv = unwrapped(argv).argv
    if argv and (home := environment_home(argv[0])) is not None:
        evidence["environment_home"] = home
    if policy is not None:
        yield evidence
        if policy == commit_steps.policy(argv, cwd, environment):
            evidence["owner_policy"] = policy
        return
    if not argv or not any(
        Path(word).name in {"unittest", "parallel.py", "affected.py"} for word in argv[1:]
    ):
        yield evidence
        return
    if not os.path.dirname(argv[0]):
        # In a gate, the inner command may still require a PATH search.
        yield {**evidence, "unit_environment": None}
        return
    evidence["unit_mode"] = mode(environment)
    program = cwd / argv[0]
    prefix = program.parent.parent
    if prefix.name != ".venv" or program != release.environment_interpreter(prefix).executable:
        yield evidence
        return
    # Only the normal project invocation has an import path we can account
    # for. A different site policy or external search path is not evidence.
    if any(environment.get(key) for key in ("PYTHONHOME", "PYTHONPATH", "PYTHONUSERBASE")):
        yield {**evidence, "unit_environment": None}
        return
    before = _snapshot(program)
    yield evidence
    # An explicit failed observation must not fall back to a path match.
    evidence["unit_environment"] = before if before and before == _snapshot(program) else None


def _stands(program: str, entry: Mapping[str, object], target: str) -> bool:
    """Whether the environment a step ran in is there as it was, by the digest of its place.

    Looked for where the step reached it, where that led, and in the environment of this
    process, which a worktree shares. The digest names the place, so none can stand in.
    """

    places = [Path(program), Path(sys.executable)]
    if isinstance(home := entry.get("environment_home"), str):
        places.append(release.environment_interpreter(Path(home)).executable)
    for place in places:
        try:
            if _target(place, _runtime_files(place)) == target:
                return True
        except OSError, ValueError:
            continue
    return False


def program_key(
    program: str | None, entry: Mapping[str, object], options: Sequence[str]
) -> str | None:
    """Only matching observations of an environment that still stands cross interpreter paths.

    The path a step started its interpreter by may be gone with its worktree or lead
    elsewhere since, which says nothing of the step: `observe` found the alias unchanged
    from its start to its end. What must stand is the environment, wherever it is reached.
    """

    if program is None:
        return None
    if "unit_environment" not in entry:
        return "path:" + _digest([program, options]) if options else program
    proof = entry["unit_environment"]
    if not isinstance(proof, dict) or set(proof) != {"link", "target", "runtime", "packages"}:
        return None
    if not all(isinstance(value, str) and len(value) == 64 for value in proof.values()):
        return None
    if not os.path.isabs(program) or not _stands(program, entry, proof["target"]):
        return None
    return "venv:" + _digest([proof["target"], proof["runtime"], proof["packages"], options])
