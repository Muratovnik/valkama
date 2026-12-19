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
