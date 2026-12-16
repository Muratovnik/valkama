import ntpath


def reserved_segment(name: str) -> bool:
    # isreserved splits off a drive first, so a:b would otherwise pass.
    return ":" in name or "/" in name or "\\" in name or ntpath.isreserved(name)
