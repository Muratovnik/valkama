"""The Analytics boundary: its reads, its one write and its refusals, with no transport.

Like Planning's and Memory's, every function takes a connection, a path and the parsed
query or body and returns `(status, body)`; the HTTP surface adds the framing. No MCP
tool reads or writes this but one: the numbers would cost an agent context, as the
per-item read's would, and a use is counted by the page a person opened. The one is
`read_context_usage` (`tools`), which answers what the context read here answers, held
to a length (`context.MAX_CHARACTERS`).

A list travels as one parameter with its values separated by commas, because a repeated
parameter is refused everywhere (`query_params`).
"""

from __future__ import annotations

import datetime as dt
import sqlite3
import time
from collections.abc import Callable, Mapping

from .. import query_params, utc
from ..quota import accounts
from . import (
    context,
    mcp_activity,
    pauses,
    quota,
    quota_glance,
    skill_profile,
    timeline,
    usage,
    uses,
    waits,
    workers,
)

ANALYTICS_API_INTERFACE = "valkama-analytics-api"
USAGE_PATH = "/api/analytics/usage"
MCP_ACTIVITY_PATH = "/api/analytics/mcp-activity"
#: Each account's subscription quota windows as they stand now.
QUOTA_PATH = "/api/analytics/quota"
#: One past window of one account: the latest of a kind that reset at or before a moment.
QUOTA_WINDOW_PATH = "/api/analytics/quota/window"
#: The tightest window and a few words for each account: what the app's tray icon says.
QUOTA_GLANCE_PATH = "/api/analytics/quota/glance"
#: How often each analytics surface was opened: read by `GET`, counted by `POST`.
USES_PATH = "/api/analytics/uses"
#: How much of the prompt cache requests read after pauses of each length (`pauses`).
PAUSES_PATH = "/api/analytics/pauses"
#: What agent work's context held over a period (`context`).
CONTEXT_PATH = "/api/analytics/context"
SKILL_PROFILE_PATH = "/api/analytics/skill-profile"
TIMELINE_PATH = "/api/analytics/timeline"
WAITS_PATH = "/api/analytics/waits"

_PARAMETERS = frozenset(
    {
        "from",
        "to",
        "step",
        "utc_offset",
        "group_by",
        "environment_detail",
        "compare",
        "none",
        "space",
        "listing",
        "work_item_scope",
        *usage.DIMENSIONS,
    }
)


class AnalyticsHttpError(query_params.HttpError):
    pass


def error_response(error: BaseException) -> tuple[int, dict]:
    """A refusal in the envelope the neighbouring reads answer with."""

    if isinstance(error, AnalyticsHttpError):
        return error.response()
    if isinstance(error, context.ItemNotFoundError):
        return 404, {"error": {"code": "not_found", "message": str(error)}}
    if isinstance(error, (usage.UsageQueryError, uses.UseError)):
        return 400, {"error": {"code": "invalid_request", "message": str(error)}}
    raise error


_first = AnalyticsHttpError.first


def _list(parameters: Mapping[str, list[str]], name: str) -> list[str]:
    value = _first(parameters, name)
    return [] if value is None else value.split(",")


def _refuse_unknown(parameters: Mapping[str, list[str]], known: frozenset[str]) -> None:
    unknown = sorted(set(parameters) - known)
    if unknown:
        raise AnalyticsHttpError(400, "invalid_request", f"{unknown[0]} is not a parameter")


def _offset(parameters: Mapping[str, list[str]]) -> int:
    value = _first(parameters, "utc_offset")
    if value is None:
        return 0
    try:
        return int(value, 10)
    except ValueError as error:
        raise AnalyticsHttpError(
            400, "invalid_request", "utc_offset must be a whole number of minutes"
        ) from error


def _switch(parameters: Mapping[str, list[str]], name: str) -> bool:
    value = _first(parameters, name)
    if value is None or value == "false":
        return False
    if value == "true":
        return True
    raise AnalyticsHttpError(400, "invalid_request", f"{name} must be true or false")


def _dimension_filters(parameters: Mapping[str, list[str]]) -> dict[str, list[str]]:
    return {
        dimension: _list(parameters, dimension)
        for dimension in usage.DIMENSIONS
        if _first(parameters, dimension) is not None
    }


def read_skill_profile(
    conn: sqlite3.Connection, parameters: Mapping[str, list[str]]
) -> tuple[int, dict]:
    """The same-origin read of a registered project's local skill configuration."""

    _refuse_unknown(parameters, frozenset({"project"}))
    project = query_params.required(parameters, "project", error=AnalyticsHttpError)
    result = skill_profile.profile(conn, project)
    if result is None:
        raise AnalyticsHttpError(404, "profile_unavailable", "No local profile for this project")
    return 200, {"interface_version": ANALYTICS_API_INTERFACE, "profile": result}


def _usage(
    conn: sqlite3.Connection,
    parameters: Mapping[str, list[str]],
    checkpoint: Callable[[], None] | None,
    *,
    share_segments: bool,
) -> dict:
    """What agent work spent in a period: `from`, `to`, `step`, `utc_offset`, `group_by`,
    a filter per dimension, `none`, `compare`, `space`, the one space it is narrowed to,
    named as the other reads that take a space name it, and `listing`, each skill's share of
    the skill listing beside the rows grouped by `context_source`. `work_item_scope` `item`
    keeps a `work_item` filter to the items named, without what stands under them."""

    _refuse_unknown(parameters, _PARAMETERS)
    request = usage.query(
        start=query_params.required(parameters, "from", error=AnalyticsHttpError),
        end=query_params.required(parameters, "to", error=AnalyticsHttpError),
        step=_first(parameters, "step") or "day",
        utc_offset=_offset(parameters),
        group_by=_list(parameters, "group_by"),
        filters=_dimension_filters(parameters),
        none=_list(parameters, "none"),
        compare=_switch(parameters, "compare"),
        space=_first(parameters, "space"),
        listing=_switch(parameters, "listing"),
        environment_detail=_first(parameters, "environment_detail"),
        work_item_scope=_first(parameters, "work_item_scope"),
    )
    return {
        "interface_version": ANALYTICS_API_INTERFACE,
        "usage": usage.read(conn, request, checkpoint=checkpoint, share_segments=share_segments),
    }


def _mcp_activity(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    known = frozenset({"from", "to", "utc_offset", "space", "none", *mcp_activity.FILTERS})
    _refuse_unknown(parameters, known)
    none = _list(parameters, "none")
    for dimension in none:
        if dimension not in mcp_activity.FILTERS:
            raise usage.UsageQueryError(f"none takes no {dimension} for MCP activity")
    request = usage.query(
        start=query_params.required(parameters, "from", error=AnalyticsHttpError),
        end=query_params.required(parameters, "to", error=AnalyticsHttpError),
        utc_offset=_offset(parameters),
        filters=_dimension_filters(parameters),
        none=none,
        space=_first(parameters, "space"),
    )
    return {
        "interface_version": ANALYTICS_API_INTERFACE,
        "activity": mcp_activity.read(conn, request),
    }


def _uses(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    """How often each analytics surface was opened on the days from `from` up to `to`."""

    _refuse_unknown(parameters, frozenset({"from", "to"}))
    return {
        "interface_version": ANALYTICS_API_INTERFACE,
        "uses": uses.read(
            conn,
            query_params.required(parameters, "from", error=AnalyticsHttpError),
            query_params.required(parameters, "to", error=AnalyticsHttpError),
        ),
    }


def _quota(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    """Each account's quota windows now, its times at `utc_offset`; given `from`, the start
    of a page's period, each window of a share with the windows before it since then."""

    _refuse_unknown(parameters, frozenset({"utc_offset", "from"}))
    period_from = None if _first(parameters, "from") is None else _time(parameters, "from")
    return {
        "interface_version": ANALYTICS_API_INTERFACE,
        "quota": quota.read(conn, _offset(parameters), period_from=period_from),
    }


def _quota_glance(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    """The quota at a glance, its times at `utc_offset`."""

    _refuse_unknown(parameters, frozenset({"utc_offset"}))
    return {
        "interface_version": ANALYTICS_API_INTERFACE,
        "quota_glance": quota_glance.read(conn, _offset(parameters)),
    }


#: How long one read of the pauses parses transcripts before it answers how far it got: well
#: inside the browser's wait for an answer, which is 15 seconds and starts when the page asks. On
#: a page opened cold the ask waited up to 7 seconds behind the page's other reads before it
#: reached this server, and 8 seconds here then ran past the browser's wait.
PAUSES_BUDGET_SECONDS = 4.0


def _timeline(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    _refuse_unknown(
        parameters,
        frozenset(
            {
                "scope",
                "id",
                "from",
                "to",
                "utc_offset",
                "width",
                "space",
                "project",
                "agent",
                "call",
            }
        ),
    )
    width = _first(parameters, "width")
    try:
        points = timeline.DEFAULT_WIDTH if width is None else int(width)
    except ValueError as error:
        raise usage.UsageQueryError("width must be a whole number") from error
    request = timeline.query(
        scope=query_params.required(parameters, "scope", error=AnalyticsHttpError),
        references=_list(parameters, "id"),
        start=query_params.required(parameters, "from", error=AnalyticsHttpError),
        end=query_params.required(parameters, "to", error=AnalyticsHttpError),
        utc_offset=_offset(parameters),
        width=points,
        space=_first(parameters, "space"),
        project=_first(parameters, "project"),
        focused_agent=(_first(parameters, "agent") or "") if "agent" in parameters else None,
        focused_call=_first(parameters, "call"),
    )
    return {"interface_version": ANALYTICS_API_INTERFACE, "timeline": timeline.read(conn, request)}


def _waits(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    _refuse_unknown(
        parameters,
        frozenset(
            {
                "scope",
                "id",
                "from",
                "to",
                "utc_offset",
                "space",
                "by",
                "limit",
                "none",
                "client",
                *usage.DIMENSIONS,
            }
        ),
    )
    initial_limit = _first(parameters, "limit")
    try:
        limit = waits.DEFAULT_LIMIT if initial_limit is None else int(initial_limit)
    except ValueError as error:
        raise usage.UsageQueryError("limit must be a whole number") from error
    period = usage.query(
        start=query_params.required(parameters, "from", error=AnalyticsHttpError),
        end=query_params.required(parameters, "to", error=AnalyticsHttpError),
        utc_offset=_offset(parameters),
        filters=_dimension_filters(parameters),
        none=_list(parameters, "none"),
        space=_first(parameters, "space"),
    )
    request = waits.query(
        period,
        scope=_first(parameters, "scope"),
        references=_list(parameters, "id"),
        by=_first(parameters, "by") or waits.DEFAULT_BY,
        limit=limit,
        clients=_list(parameters, "client"),
    )
    return {"interface_version": ANALYTICS_API_INTERFACE, "waits": waits.read(conn, request)}


def _pauses(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> tuple[int, dict]:
    """The pauses before model requests over `from` to `to`, a date at `utc_offset` or a time
    with its offset as the usage read takes them, read in whole hours (`pauses`); `project`
    narrows it to the runs with work in that project, as the usage read places work, and
    `space` to those with work the space holds, named and refused as the usage read names it.

    A read that has not parsed every run's transcript within `PAUSES_BUDGET_SECONDS` answers 202
    with how many runs it read and how many are left (`reading`); what it read is kept, so the
    same read asked again goes on from there and in the end answers 200 with the report.
    """

    _refuse_unknown(parameters, frozenset({"from", "to", "utc_offset", "project", "space"}))
    period = usage.query(
        start=query_params.required(parameters, "from", error=AnalyticsHttpError),
        end=query_params.required(parameters, "to", error=AnalyticsHttpError),
        utc_offset=_offset(parameters),
    )
    project = _first(parameters, "project")
    space = _first(parameters, "space")
    until = time.monotonic() + PAUSES_BUDGET_SECONDS
    try:
        report = pauses.read(
            conn,
            start=period.start / 1e6,
            end=period.end / 1e6,
            project=project,
            space=space,
            until=until,
        )
    except pauses.UnfinishedError as unfinished:
        reading = {"runs_read": unfinished.read, "runs_left": unfinished.left}
        return 202, {"interface_version": ANALYTICS_API_INTERFACE, "reading": reading}
    return 200, {"interface_version": ANALYTICS_API_INTERFACE, "pauses": report}


def _context(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    """What agent work's context held over `from` to `to`, each a date in UTC or a time with
    its offset, by default the 30 days up to now; `item`, `session`, `by` and `limit` as the
    command `valkama usage context` takes them, and the same answer as its `--json`."""

    _refuse_unknown(parameters, frozenset({"from", "to", "item", "session", "by", "limit"}))
    limit = _first(parameters, "limit")
    try:
        count = None if limit is None else int(limit, 10)
    except ValueError as error:
        raise AnalyticsHttpError(
            400, "invalid_request", f"limit must be a whole number from 1 to {context.MAX_LIMIT}"
        ) from error
    request = context.query(
        since=_first(parameters, "from"),
        until=_first(parameters, "to"),
        item=_first(parameters, "item"),
        session=_first(parameters, "session"),
        by=_first(parameters, "by"),
        limit=count,
    )
    return {"interface_version": ANALYTICS_API_INTERFACE, "context": context.read(conn, request)}


#: The longest model name a window of one model's week is asked for by.
_MODEL_LENGTH = 64


def close() -> None:
    """Stop what the reads keep running past an answer: the pools of processes they read with."""

    pauses.READER.close()
    workers.WORKERS.close()


def _time(parameters: Mapping[str, list[str]], name: str) -> dt.datetime:
    """The parameter `name`, required, as a time with its offset."""

    text = query_params.required(parameters, name, error=AnalyticsHttpError)
    refusal = f"{name} must be a time with its offset"
    try:
        moment = utc.parse(text)
    except ValueError as error:
        raise AnalyticsHttpError(400, "invalid_request", refusal) from error
    if moment.tzinfo is None:
        raise AnalyticsHttpError(400, "invalid_request", refusal)
    return moment


def _quota_window(conn: sqlite3.Connection, parameters: Mapping[str, list[str]]) -> dict:
    """One past window of `account`, of `kind` and, for a model's week, `model`: the latest
    that reset at or before `before`, its times at `utc_offset`."""

    _refuse_unknown(parameters, frozenset({"utc_offset", "account", "kind", "model", "before"}))
    account = query_params.required(parameters, "account", error=AnalyticsHttpError)
    if not accounts.is_account_key(account):
        raise AnalyticsHttpError(400, "invalid_request", "account must be an account's key")
    kind = query_params.required(parameters, "kind", error=AnalyticsHttpError)
    if kind not in quota.SHARE_KINDS:
        raise AnalyticsHttpError(
            400, "invalid_request", f"kind must be one of {', '.join(quota.SHARE_KINDS)}"
        )
    model = _first(parameters, "model")
    if (kind == "week_model") != (model is not None):
        raise AnalyticsHttpError(
            400, "invalid_request", "model is given for a model's week and for no other kind"
        )
    if model is not None and len(model) > _MODEL_LENGTH:
        raise AnalyticsHttpError(
            400, "invalid_request", f"model must be at most {_MODEL_LENGTH} characters"
        )
    return {
        "interface_version": ANALYTICS_API_INTERFACE,
        "quota_window": quota.past(
            conn,
            _offset(parameters),
            account=account,
            kind=kind,
            model=model,
            before=_time(parameters, "before"),
        ),
    }


#: Each read by its path: its answer, or its status and answer where it can be other than 200.
_READS: dict[
    str, Callable[[sqlite3.Connection, Mapping[str, list[str]]], dict | tuple[int, dict]]
] = {
    CONTEXT_PATH: _context,
    MCP_ACTIVITY_PATH: _mcp_activity,
    PAUSES_PATH: _pauses,
    QUOTA_PATH: _quota,
    QUOTA_WINDOW_PATH: _quota_window,
    QUOTA_GLANCE_PATH: _quota_glance,
    TIMELINE_PATH: _timeline,
    USES_PATH: _uses,
    WAITS_PATH: _waits,
}


def handle_get(
    conn: sqlite3.Connection,
    path: str,
    parameters: Mapping[str, list[str]],
    *,
    checkpoint: Callable[[], None] | None = None,
    share_segments: bool = False,
) -> tuple[int, dict] | None:
    """Answer one read, or return None when the path is not ours."""

    if path == USAGE_PATH:
        return 200, _usage(conn, parameters, checkpoint, share_segments=share_segments)
    reader = _READS.get(path)
    if reader is None:
        return None
    answer = reader(conn, parameters)
    return answer if isinstance(answer, tuple) else (200, answer)


READ_PATHS = tuple(sorted((*_READS, USAGE_PATH)))
WRITE_PATHS = (USES_PATH,)


def _use(payload: Mapping[str, object]) -> tuple[str, int]:
    """The kind and the offset of one use, as `{"kind": ..., "utc_offset": ...}` states them."""

    if set(payload) != {"kind", "utc_offset"}:
        raise AnalyticsHttpError(
            400, "invalid_request", "a use is an object of kind and utc_offset alone"
        )
    kind, offset = payload["kind"], payload["utc_offset"]
    if not isinstance(kind, str):
        raise AnalyticsHttpError(400, "invalid_request", "kind must be a string")
    # A JSON `true` arrives as an `int` too, and is no number of minutes.
    if not isinstance(offset, int) or isinstance(offset, bool):
        raise AnalyticsHttpError(
            400, "invalid_request", "utc_offset must be a whole number of minutes"
        )
    return kind, offset


def handle_post(
    conn: sqlite3.Connection, path: str, payload: Mapping[str, object]
) -> tuple[int, dict] | None:
    """Count one use, committed when this returns, or return None when the path is not ours."""

    if path != USES_PATH:
        return None
    kind, offset = _use(payload)
    return 200, {
        "interface_version": ANALYTICS_API_INTERFACE,
        "use": uses.record(conn, kind, offset),
    }


__all__ = [
    "ANALYTICS_API_INTERFACE",
    "CONTEXT_PATH",
    "MCP_ACTIVITY_PATH",
    "PAUSES_PATH",
    "QUOTA_GLANCE_PATH",
    "QUOTA_PATH",
    "QUOTA_WINDOW_PATH",
    "READ_PATHS",
    "SKILL_PROFILE_PATH",
    "USAGE_PATH",
    "USES_PATH",
    "WRITE_PATHS",
    "AnalyticsHttpError",
    "close",
    "error_response",
    "handle_get",
    "handle_post",
    "read_skill_profile",
]
