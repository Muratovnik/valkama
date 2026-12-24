"""The reads of the web that take no scenario of their own, asked of the store the others left.

`tests/test_web_contract_fixtures.py` keeps them with its other answers. A read whose answer
tells the machine or the moment it runs on, such as the doctor's report or the tray's state, is
none of them: `web/tests/support/serverKeysUnread.ts` names what its schema declares instead.
"""

from __future__ import annotations

from collections.abc import Callable
from urllib.parse import urlencode

#: The days the usage scenario spent its work on.
_PERIOD = {"from": "2026-11-09", "to": "2026-11-22", "utc_offset": "0"}


def plain_reads(http: Callable[[str], dict], reference: str, goal: str) -> dict[str, dict]:
    """Each answer by its fixture's name: `reference` is the card with work and questions on it,
    `goal` one with open work under it."""

    def usage(path: str, **query: str) -> dict:
        return http(f"/api/analytics/{path}?{urlencode({**_PERIOD, **query})}")

    return {
        "alerts-settings": http("/api/alerts/settings"),
        "analytics-mcp-activity": usage("mcp-activity"),
        "analytics-pauses": usage("pauses"),
        "analytics-timeline": usage("timeline", scope="item", id=reference, width="1000"),
        "analytics-waits": usage("waits", by="work"),
        "cancel-preview": http(f"/api/planning/work-item/cancel-preview?{urlencode({'id': goal})}"),
        "execution-history": http(f"/api/execution/history?{urlencode({'work_item': reference})}"),
        "modules": http("/api/modules"),
        "platform-context": http("/api/platform/context?scope_kind=global"),
        "prices": http("/api/prices"),
        "quota-account-names": http("/api/quota/account-names"),
        "quota-collecting": http("/api/quota/collecting"),
        "quota-settings": http("/api/quota/settings"),
    }
