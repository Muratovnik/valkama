"""Calendar days for one Volumes read, including the days outside it that pace uses."""

from __future__ import annotations

import re
from bisect import bisect_right
from datetime import date, timedelta
from typing import NamedTuple

from . import model, usage

_MINUTE = 60_000_000
_DAY = 1440 * _MINUTE
_MAX_OFFSETS = 256
_LAST_MINUTE = (date(9999, 1, 1) - usage.EPOCH.date()).days * 1440
_CHANGE = re.compile(r"(0|[1-9][0-9]{0,9}):(-?[0-9]{1,3})")
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


class Calendar(NamedTuple):
    """UTC instants in microseconds and the minutes east of UTC from each one on."""

    instants: tuple[int, ...]
    offsets: tuple[int, ...]

    def offset(self, moment: int) -> int:
        return self.offsets[max(0, bisect_right(self.instants, moment) - 1)]

    def instant(self, local: int) -> int:
        """First occurrence of a wall time, or the end of a gap that skips midnight."""

        for i, offset in enumerate(self.offsets):
            candidate = local - offset * _MINUTE
            if i:
                candidate = max(self.instants[i], candidate)
            if i + 1 == len(self.instants) or candidate < self.instants[i + 1]:
                if candidate + offset * _MINUTE >= local + _DAY:
                    raise model.PlanningError("day_offsets skips a requested date")
                return candidate
        raise AssertionError("a calendar must start at the epoch")


def _calendar(text: str) -> Calendar:
    if len(text) > 16 * _MAX_OFFSETS or text.count(",") >= _MAX_OFFSETS:
        raise model.PlanningError(f"day_offsets takes at most {_MAX_OFFSETS} entries")
    instants: list[int] = []
    offsets: list[int] = []
    for pair in text.split(","):
        match = _CHANGE.fullmatch(pair)
        if not match:
            raise model.PlanningError("day_offsets must be a list of minute:offset pairs")
        minute, offset = map(int, match.groups())
        moment = minute * _MINUTE
        if abs(offset) > usage.MAX_OFFSET_MINUTES or minute >= _LAST_MINUTE:
            raise model.PlanningError("day_offsets contains a minute or offset out of range")
        if not instants and moment != 0:
            raise model.PlanningError("day_offsets must begin at minute zero")
        if instants and (moment <= instants[-1] or offset == offsets[-1]):
            raise model.PlanningError("day_offsets must list changes in increasing order")
        instants.append(moment)
        offsets.append(offset)
    return Calendar(tuple(instants), tuple(offsets))


class Period(NamedTuple):
    """Bounds in the caller's wall time, expressed as microseconds from local 1970-01-01."""

    begins: int
    ends: int
    utc_offset: int
    calendar: Calendar

    def local(self, moment: int) -> int:
        return moment + self.calendar.offset(moment) * _MINUTE

    def holds(self, moment: int) -> bool:
        # A clock can move back across midnight. Test the date of the event itself.
        return self.begins <= self.local(moment) < self.ends

    def day(self, moment: int) -> date:
        return usage.EPOCH.date() + timedelta(days=self.local(moment) // _DAY)

    def days(self) -> list[str]:
        # A change across the date line can skip a whole date. Include a repeated day once.
        covered: set[int] = set()
        starts = self.calendar.instants
        for i, offset in enumerate(self.calendar.offsets):
            shift = offset * _MINUTE
            start = max(self.begins, starts[i] + shift)
            end = self.ends
            if i + 1 < len(starts):
                end = min(end, starts[i + 1] + shift)
            if start < end:
                covered.update(range(start // _DAY, (end - 1) // _DAY + 1))
        return [(usage.EPOCH.date() + timedelta(days=i)).isoformat() for i in sorted(covered)]

    def answer(self) -> dict:
        def stamp(value: int) -> str:
            moment = self.calendar.instant(value)
            return usage.at(moment, usage.caller_zone(self.calendar.offset(moment)))

        return {"from": stamp(self.begins), "to": stamp(self.ends), "utc_offset": self.utc_offset}


def period(start: str, end: str, utc_offset: int, day_offsets: str | None = None) -> Period:
    """A fixed offset also accepts timestamps. A changing calendar counts whole local days."""

    try:
        if day_offsets is None:
            begins, ends = usage.period(start, end, utc_offset=utc_offset)
            shift = utc_offset * _MINUTE
            return Period(begins + shift, ends + shift, utc_offset, Calendar((0,), (utc_offset,)))
        if not _DATE.fullmatch(start) or not _DATE.fullmatch(end):
            raise model.PlanningError("day_offsets requires dates for from and to")
        calendar = _calendar(day_offsets)
        # Count calendar labels for the step limit, even across a 25-hour day.
        begins, ends = usage.period(start, end)
        first = calendar.instant(begins)
        usage.check_range(first, calendar.instant(ends))
        if calendar.offset(first) != utc_offset:
            raise model.PlanningError("day_offsets disagrees with utc_offset at from")
        return Period(begins, ends, utc_offset, calendar)
    except usage.UsageQueryError as error:
        raise model.PlanningError(str(error)) from error
