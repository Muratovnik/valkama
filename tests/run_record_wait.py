"""Wait for an individual run without taking the machine gate or the record lock."""

from __future__ import annotations

import json
import math
import os
import re
import time
from collections.abc import Callable
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path

from server import atomic_files
from tests import heavy_gate

WAIT_CHUNK = 170
WAIT_TOTAL = 30 * 60
POLL_SECONDS = 5
WAIT_EXPIRED = 124
RUN_LOST = 125

_GATE_STATUS = re.compile(
    rb"^(?:heavy-gate: (?:waiting for room for|admitted) "
    rb"|(?:waiting for the|took the) earlier branches' heavy-test lock )",
    re.MULTILINE,
)


def status_path(out: Path, key: str) -> Path:
    return out / f".wait-{key}.json"


@dataclass
class RunStatus:
    path: Path
    pid: int
    identity: str
    log: Path | None = None
    record: Path | None = None
    step: str | None = None
    tree: dict[str, object] | None = None

    @classmethod
    def create(cls, out: Path, key: str) -> RunStatus:
        path = status_path(out, key)
        out.mkdir(parents=True, exist_ok=True)
        path.touch(exist_ok=False)
        pid = os.getpid()
        status = cls(path, pid, heavy_gate._started(pid))
        status.write()
        return status

    def write(self, code: int | None = None) -> None:
        state = {
            "pid": self.pid,
            "identity": self.identity,
            "log": str(self.log) if self.log is not None else None,
            "record": str(self.record) if self.record is not None else None,
            "step": self.step,
            "tree": self.tree,
            "exit": code,
        }
        atomic_files.write(self.path, (json.dumps(state) + "\n").encode("utf-8"), durable=False)


def _read(path: Path) -> dict:
    try:
        source = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    return json.loads(source) if source else {}


def _queued(log: Path) -> bool:
    try:
        with log.open("rb") as stream:
            length = stream.seek(0, os.SEEK_END)
            stream.seek(max(0, length - 16384))
            text = stream.read()
    except FileNotFoundError:
        return False
    events = list(_GATE_STATUS.finditer(text))
    return bool(events and events[-1].group().startswith((b"waiting", b"heavy-gate: waiting")))


def _record_is_current(status: dict) -> bool:
    try:
        record = _read(Path(status["record"]))
    except ValueError:
        return False
    return record.get("tree") == status["tree"] and any(
        step.get("name") == status["step"] and step.get("exit") == status["exit"]
        for step in record.get("steps", [])
    )


def wait(out: Path, key: str, waited: int, say: Callable[[str], None]) -> int:
    """Return this run's exit code, or return control before a long or queued wait."""

    path = status_path(out, key)
    started = time.monotonic()
    deadline = started + min(WAIT_CHUNK, max(0, WAIT_TOTAL - waited))
    owner: heavy_gate.Watched | None = None
    with ExitStack() as stack:
        while True:
            status = _read(path)
            log = status.get("log")
            code = status.get("exit")
            if code is not None:
                step = status["step"]
                record = status["record"]
                say(f"finished: exit={code}" + (f", step {step}" if step else ""))
                if record and _record_is_current(status):
                    say(f"record: {record}")
                else:
                    say(f"no record for this run; status: {path}")
                return code
            if owner is None and (pid := status.get("pid")) is not None:
                owner = stack.enter_context(heavy_gate.Watched(pid, started=status["identity"]))
            if owner is not None and owner.gone():
                if _read(path).get("exit") is not None:
                    continue
                say(f"run ended without a final status; status: {path}")
                return RUN_LOST
            if log and _queued(Path(log)):
                say(f"run is queued for the machine; status: {path}\ncurrent log: {log}")
                return heavy_gate.EXIT_NO_ROOM
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                spent = min(WAIT_TOTAL, waited + math.ceil(time.monotonic() - started))
                message = (
                    "wait limit reached"
                    if spent >= WAIT_TOTAL
                    else f"still running, repeat with --waited {spent}"
                )
                say(f"{message}; waited {spent} s; status: {path}")
                return WAIT_EXPIRED
            time.sleep(min(POLL_SECONDS, remaining))
