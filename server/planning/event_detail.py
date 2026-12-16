STATE_KEY_SQL = "substr(e.detail || ':', 1, instr(e.detail || ':', ':') - 1)"


def event_parts(detail: str) -> tuple[str, str]:
    key, _, rest = detail.partition(":")
    return key, rest.removeprefix(" ")
