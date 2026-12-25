"""The condition `http`: a public page appeared, or its text or a field of its JSON came to
what is waited for.

One comparison a condition: `exists`, `contains`, `equals`, `at_least` or `changed`. The
text of an HTML page is what stands between its tags, scripts and styles left out; a page
that draws itself by a script holds none of what a person sees there, which the start of
the text in the answer that sets the condition shows.

A page a site puts in front of robots is not the page: it is one that could not be read,
whatever status it came with. For `exists` an answer 404 or 410 says "not yet"; for every
other comparison the page was there as the condition was set, and has gone.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import re
from collections.abc import Mapping
from html.parser import HTMLParser

from .. import public_web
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
    outside,
    text,
)
from .outside_reads import Reader

URL_LIMIT = 1000
TEXT_LIMIT = 300
#: The most characters of a value of the page a card or an outcome shows.
_SHOWN = 80
_TESTS = ("exists", "contains", "equals", "at_least", "changed")
_EVERY = 60
#: What the title of a page that asks whether a robot reads it begins with or holds.
_ROBOT_TITLE = re.compile(
    r"just a moment|attention required|checking your browser|are you (?:a )?(?:human|robot)"
    r"|verify(?:ing)? (?:that )?you are (?:a )?human|captcha|ddos-guard|access denied"
    r"|вы не робот|проверка браузера",
    re.IGNORECASE,
)
#: What the markup of such a page carries whatever its title.
_ROBOT_MARKUP = ("_cf_chl_opt", "captcha-delivery.com", "px-captcha", "awsWafCookieDomainList")


def _parse(entry: Mapping[str, object]) -> dict[str, object]:
    url = text(entry, "url", URL_LIMIT)
    try:
        public_web.split(url)
    except public_web.WebError as error:
        raise model.PlanningError(f"{TAG} url is a public https address: {error.detail}") from error
    given = [name for name in _TESTS if name in entry]
    if len(given) > 1:
        raise model.PlanningError(f"{TAG} http takes one of {', '.join(_TESTS)}")
    test = given[0] if given else "exists"
    if test in ("exists", "changed") and given and entry[test] is not True:
        raise model.PlanningError(f"{TAG} {test} is true, or left out")
    field = entry.get("field")
    if field is not None:
        field = model.text_field(field, "watch.field", limit=TEXT_LIMIT)
        if not field.startswith("/"):
            raise model.PlanningError(f"{TAG} field is a JSON Pointer, such as /info/version")
        if test == "exists":
            raise model.PlanningError(f"{TAG} exists waits for the page; compare the field")
    elif test == "changed":
        raise model.PlanningError(f"{TAG} changed goes with field: a page's text changes itself")
    found = {"url": url, "test": test, "field": field, "every": minutes(entry, _EVERY)}
    if test in ("exists", "changed"):
        return {**found, "value": None}
    value = _plain(entry[test])
    model.text_field(value, f"watch.{test}", limit=TEXT_LIMIT)
    if test == "at_least" and versions.read(value) is None:
        raise model.PlanningError(f"{TAG} {value} is no number and no version")
    # A number is compared as one, and a text by the parts of a version: 3.25 is under 3.5,
    # and release 3.25 is after 3.5.
    return {**found, "value": value, "number": _is_number(entry[test])}


def _is_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _plain(value: object) -> str:
    """A value as it is compared: a text as it is, anything else as JSON writes it."""

    return (
        value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, sort_keys=True)
    )


# -- reading a page ------------------------------------------------------------------------------


class _Words(HTMLParser):
    """The title of an HTML page, and the text between its tags."""

    _SILENT = frozenset({"script", "style", "template", "noscript"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title: list[str] = []
        self.words: list[str] = []
        self._silent = 0
        self._titled = False

    def handle_starttag(self, tag: str, _attributes: list[tuple[str, str | None]]) -> None:
        self._silent += tag in self._SILENT
        self._titled = tag == "title" or self._titled

    def handle_endtag(self, tag: str) -> None:
        self._silent = max(0, self._silent - (tag in self._SILENT))
        self._titled = self._titled and tag != "title"

    def handle_data(self, data: str) -> None:
        if not self._silent:
            (self.title if self._titled else self.words).append(data)


_CHARSET = re.compile(r"charset=\"?([A-Za-z0-9._-]+)", re.IGNORECASE)


def _read(reply: public_web.Reply) -> tuple[str, str]:
    """The title and the text of a page, on one line each; one for robots is not read."""

    kind = reply.headers.get("content-type", "")
    named = _CHARSET.search(kind)
    try:
        written = reply.body.decode(named[1] if named else "utf-8", "replace")
    except LookupError:
        written = reply.body.decode("utf-8", "replace")
    title, said = "", written
    if "html" in kind.lower() or written.lstrip()[:15].lower().startswith(
        ("<!doctype html", "<html")
    ):
        words = _Words()
        words.feed(written)
        words.close()
        title, said = " ".join("".join(words.title).split()), " ".join(words.words)
        if _ROBOT_TITLE.search(title) or any(mark in written for mark in _ROBOT_MARKUP):
            raise _robot()
    return title, " ".join(said.split())


def _robot() -> outside_reads.UnreadError:
    return outside_reads.unread("robot", "the site showed a page for robots instead")


def _field(reply: public_web.Reply, pointer: str) -> object:
    """The value a JSON Pointer names (RFC 6901)."""

    try:
        found = json.loads(reply.body)
    except (ValueError, RecursionError) as error:
        raise outside_reads.unread("not_json", "the answer is not JSON") from error
    for part in pointer.split("/")[1:]:
        key = part.replace("~1", "/").replace("~0", "~")
        if isinstance(found, dict) and key in found:
            found = found[key]
        elif (
            isinstance(found, list)
            and re.fullmatch(r"0|[1-9]\d{0,8}", key)
            and int(key) < len(found)
        ):
            found = found[int(key)]
        else:
            raise outside_reads.unread("no_field", f"it has no field {pointer}", field=pointer)
    return found


def _open(wait: Wait, reader: Reader) -> public_web.Reply:
    """The page, or `UnreadError`; for `exists` an answer that it is not there is one too."""

    accept = "application/json" if wait.params["field"] else "*/*"
    reply = reader.page(str(wait.params["url"]), accept)
    if reply.headers.get("cf-mitigated") == "challenge":
        raise _robot()
    if reply.status != 200:
        gone = reply.status in outside_reads.GONE and wait.params["test"] != "exists"
        raise outside_reads.status_error(reply.status, gone=gone)
    return reply


def _start(params: Params, reader: Reader) -> Params:
    """`changed` is measured from the value the field has as the condition is set."""

    if params["test"] != "changed":
        return params
    value = _plain(_field(_open(Wait(params, ""), reader), str(params["field"])))
    return {**params, "value": _shown(value), "digest": _digest(value)}


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _shown(value: str) -> str:
    line = " ".join("".join(one if one.isprintable() else " " for one in value).split())
    return line if len(line) <= _SHOWN else line[: _SHOWN - 1] + "\u2026"


def _there(wait: Wait, reader: Reader) -> Answer:
    """`exists`: a page that answers 404 or 410 is not there yet."""

    try:
        reply = _open(wait, reader)
    except outside_reads.UnreadError as error:
        why = error.answer.error
        status = why.values["status"] if why is not None and why.key == "status" else None
        if status not in (404, 410):
            raise
        return Answer(
            NOT_YET, seen=composed.seen("missing", f"no page yet ({status})", status=status)
        )
    title, _text = _read(reply)
    return _came(wait.params, _shown(title) or None)


def _look(wait: Wait, reader: Reader) -> Answer:
    params, test = wait.params, str(wait.params["test"])
    if test == "exists":
        return _there(wait, reader)
    reply = _open(wait, reader)
    if params["field"] is None:
        title, said = _read(reply)
        named, number = _shown(title or said), False
        seen = composed.seen("page", f"the page answers: {named}", title=named)
        preview = " \u00b7 ".join(part for part in ("200", title, said[:TEXT_LIMIT]) if part)
    else:
        found = _field(reply, str(params["field"]))
        said, number = _plain(found), _is_number(found)
        seen = composed.seen("value", _shown(said) or '""', value=_shown(said))
        preview = f"200 \u00b7 {params['field']}: {said[:TEXT_LIMIT]}"
    if _holds(params, test, said, number=number):
        return _came(params, None if params["field"] is None else _shown(said))
    return Answer(NOT_YET, seen=seen, preview=preview)


def _holds(params: Params, test: str, said: str, *, number: bool) -> bool:
    if test == "changed":
        return _digest(said) != params["digest"]
    wanted = str(params["value"])
    if test == "contains":
        return " ".join(wanted.split()) in " ".join(said.split())
    if test == "equals":
        return said.strip() == wanted.strip()
    if number or params["number"]:
        with contextlib.suppress(ValueError):
            return float(said) >= float(wanted)
    found, least = versions.read(said), versions.read(wanted)
    if found is None or least is None:
        raise outside_reads.unread(
            "no_version", f"{_shown(said)} is no number and no version", value=_shown(said)
        )
    return found >= least


def _came(params: Params, value: str | None) -> Answer:
    url, test = str(params["url"]), str(params["test"])
    return came(
        "page",
        f"{_HELD[test]}: {url}",
        note=value,
        url=url,
        test=test,
        field=params["field"],
        value=value,
    )


_HELD = {
    "exists": "the page is there",
    "contains": "the page has the text waited for",
    "equals": "the page has the value waited for",
    "at_least": "the page has reached the value waited for",
    "changed": "the field of the page changed",
}


def _said(params: Params) -> composed.Text:
    url, test, field, value = (params[key] for key in ("url", "test", "field", "value"))
    what = f"{field} of {url}" if field else str(url)
    waits = {
        "exists": f"when {url} is there",
        "contains": f"when {what} contains \u00ab{value}\u00bb",
        "equals": f"when {what} is \u00ab{value}\u00bb",
        "at_least": f"when {what} is {value} or more",
        "changed": f"when {what} is no longer \u00ab{value}\u00bb",
    }
    return composed.watch("page", waits[str(test)], url=url, test=test, field=field, value=value)


KIND = outside(
    "http",
    frozenset({"url", "field", *_TESTS}),
    Outside(_parse, _look, _start),
    _said,
    lambda _params: FAR,
    (
        Usage("`url`", "the public `https` page answers 200; 404 and 410 mean not yet"),
        Usage(
            "`url`, `contains`, `equals` or `at_least`, and `field` for JSON",
            "the page's text, or the value at the JSON Pointer in `field`, contains or equals"
            " that, or is a number or version not below it",
        ),
        Usage("`url`, `field`, `changed: true`", "the value at `field` is no longer what it was"),
    ),
)
