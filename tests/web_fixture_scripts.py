"""The server's reads of what waits for scripts agents registered, for the web's fixtures: a
card with two watches still waiting on scripts the owner switched off, the last of which ran out
of time, and four that ended."""

from __future__ import annotations

import contextlib
from collections.abc import Callable
from typing import Any

from server import store
from server.planning import calls, condition_checks, leases, participation, service, watch_scripts
from server.planning.condition_kind import NEVER, Answer

_SETTER = calls.Identity(
    state=calls.CONFIRMED,
    source=calls.CLAUDE_HOOK,
    session_id="6f1c2a8e-0000-4000-8000-0000000000f9",
    client="claude",
)
#: Each script by its folder, and what its run then says.
_RUNS = (
    ("waits", watch_scripts.Run(10, None, "the disk is at 80 %")),
    ("came", watch_scripts.Run(0, None, "the disk is at 20 %")),
    ("never", watch_scripts.Run(20, None, "the disk was taken out")),
    ("changed", None),
    ("unrun", watch_scripts.idle("2026-01-01T03:04:05Z", off=True)),
    ("stuck", watch_scripts.Run(None, "timeout", "asking the disk")),
)


def script_reads(http: Callable[..., dict], tool: Callable[..., Any], scope: str) -> dict:
    ref = str(tool("create_work_item", space="MAIN", title="Card on scripts")["reference"])
    with contextlib.closing(store.connect()) as conn, calls.bind(_SETTER, "check add"):
        for name, run in _RUNS:
            script = f"C:\\fixture\\{name}\\check.py"
            argv = ["C:\\tools\\python.exe", script, "--least", "50"]
            check = watch_scripts.keep(conn, argv, "C:\\fixture", {script: "one"}, 30, 60)
            service.set_watch(conn, ref, {"on": "script", "check": check})
            conn.commit()
            [checks] = condition_checks.scripts_due(conn, leases.utc_now()).values()
            if run is None:
                found = watch_scripts.altered([script])
            elif isinstance(run, watch_scripts.Run):
                found = watch_scripts.answer(run, 60)
            else:
                found = Answer(NEVER, run)
            condition_checks.settle_script(conn, checks, found, 30)
        # The last of them is long overdue.
        conn.execute(
            "UPDATE work_item_watches SET next_check_at = '2020-01-01T00:00:00Z'"
            " WHERE state = 'waiting' AND check_failures > 0 AND condition = 'script'"
        )
        participation.write_value(conn, None, watch_scripts.SWITCH, participation.OFF)
        conn.commit()
        card = http(f"/api/modules/planning/work-item?{scope}&reference={ref}")
        participation.write_value(conn, None, watch_scripts.SWITCH, None)
        conn.commit()
    return {"card-scripts": card}
