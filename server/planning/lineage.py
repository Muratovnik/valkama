"""Only fixed SQL fragments enter these expressions. UNION stops cycles by identity."""

from collections.abc import Callable, Iterable, Iterator, Mapping


def down(name: str, seed: str, condition: str = "", *, roots: bool = False) -> str:
    columns = "root, id" if roots else "id"
    root = "u.root, " if roots else ""
    return (
        f"{name}({columns}) AS ({seed}"  # noqa: S608 - fixed SQL fragments, values bound separately
        f" UNION SELECT {root}w.work_item_id FROM {name} u JOIN work_items w ON w.parent_id=u.id"
        f"{condition})"
    )


def under(parameter: str = "?") -> str:
    return down("under", "SELECT work_item_id FROM work_items WHERE parent_id = " + parameter)  # noqa: S608 - fixed SQL fragments, values bound separately


def up(name: str, seed: str, condition: str = "") -> str:
    return (
        f"{name}(id) AS ({seed}"  # noqa: S608 - fixed SQL fragments, values bound separately
        f" UNION SELECT w.parent_id FROM {name} u JOIN work_items w ON w.work_item_id=u.id"
        f" WHERE w.parent_id IS NOT NULL{condition})"
    )


def descendants(root: str, children: Mapping[str, Iterable[str]]) -> set[str]:
    seen = {root}
    pending = [root]
    while pending:
        for child in children.get(pending.pop(), ()):
            if child not in seen:
                pending.append(child)
                seen.add(child)
    seen.remove(root)
    return seen


def ancestors(identity: str, parent: Callable[[str], str | None]) -> Iterator[str]:
    seen = {identity}
    while (above := parent(identity)) is not None and above not in seen:
        seen.add(above)
        yield above
        identity = above
