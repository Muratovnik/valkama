import re
from dataclasses import dataclass

#: Anything a blockquote or a list item puts before a block on its line.
_CONTAINER = r"[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*"
_FENCE_OPEN = re.compile(rf"^{_CONTAINER}(?P<run>`{{3,}}|~{{3,}})(?P<info>.*)$")
_FENCE_CLOSE = re.compile(r"^[ \t]*(?:>[ \t]*)*(?P<run>`{3,}|~{3,})[ \t]*$")


@dataclass(slots=True)
class Fence:
    mark: str = ""

    def consume(self, line: str) -> bool:
        if self.mark:
            close = _FENCE_CLOSE.match(line)
            if close and close["run"].startswith(self.mark):
                self.mark = ""
            return True
        opening = _FENCE_OPEN.match(line)
        if opening and (opening["run"][0] == "~" or "`" not in opening["info"]):
            self.mark = opening["run"]
            return True
        return False
