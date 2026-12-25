import re

STATE_KEY_SQL = "substr(e.detail || ':', 1, instr(e.detail || ':', ':') - 1)"


def event_parts(detail: str) -> tuple[str, str]:
    key, _, rest = detail.partition(":")
    return key, rest.removeprefix(" ")


# A historical decision could end a wait without an answer. Compare the call
# that asked, so a later question in the same discussion can still wait. The
# former batch wrote comments before decisions. Only rows without call ids
# need the clocks, which order different seconds unambiguously.
ENDED_WAIT_SQL = """
CASE WHEN {row}.awaits_reply AND {row}.reply_to_request IS NULL THEN (
    SELECT e.action = 'comment_resolved' AND
        CASE WHEN e.call_id IS NOT NULL AND {row}.call_id IS NOT NULL
             THEN e.call_id >= {row}.call_id
             ELSE rtrim(e.created_at, 'Z') >= rtrim({row}.created_at, 'Z')
        END
    FROM work_item_events e
    WHERE e.work_item_id = {row}.work_item_id
      AND e.action IN ('comment_resolved', 'comment_reopened')
      AND (e.detail = CAST(coalesce({row}.reply_to, {row}.id) AS TEXT)
           OR e.detail LIKE coalesce({row}.reply_to, {row}.id) || ': %')
    ORDER BY e.id DESC LIMIT 1
) END
"""


#: The characters of a step's id an event names it by: unique in a list of 100.
STEP_ID = 8
#: What stands between the count of a `checklist_replaced` detail and the ids of the
#: steps an agent added during the work (`step_authors`): `5, added 1a2b3c4d 5e6f7a8b`.
ADDED = ", added "
_STEPS_ADDED = re.compile(rf"^(\d+){ADDED}([0-9a-f]{{8}}(?: [0-9a-f]{{8}})*)")


def steps_added(detail: str) -> tuple[list[str], str]:
    """The steps a `checklist_replaced` detail names as added, and the detail without them,
    as a person reads it."""

    found = _STEPS_ADDED.match(detail)
    if found is None:
        return [], detail
    return found[2].split(" "), found[1] + detail[found.end() :]
