def human_id_sql(key: str, number: str) -> str:
    """The SQL form of model.human_id for fixed column names, including in cold hooks."""
    return f"{key} || '-' || {number}"


def format_reference(key: str, number: int) -> str:
    return f"{key}-{number}"
