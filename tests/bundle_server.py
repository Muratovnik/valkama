"""Run `valkama.py` with another web bundle than the committed `web/dist`.

    python tests/bundle_server.py DIST serve --port 0

A development tool, as `tests/isolated.py` is. The server serves one directory,
`static_assets.DIST_DIR`, and the product has no setting for it: an installed
release has one bundle, its own. This names another one before anything reads that
name, so a check of a build does not have to write it over the tracked `web/dist`,
and a bundle of another revision is answered from its server's own address, which
the server's check of the `Origin` header accepts.
"""

from __future__ import annotations

import os
import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import static_assets


def main() -> None:
    dist = os.path.abspath(sys.argv[1])
    if not os.path.isfile(os.path.join(dist, "index.html")):
        sys.exit(f"{dist} has no index.html, so it is not a web bundle")
    # The surfaces bind the name as they are imported, which must come after this.
    if "server.http_surface" in sys.modules or "server.cli" in sys.modules:
        sys.exit("the server was imported before its bundle was named")
    static_assets.DIST_DIR = dist
    program = str(ROOT / "valkama.py")
    sys.argv = [program, *sys.argv[2:]]
    runpy.run_path(program, run_name="__main__")


if __name__ == "__main__":
    main()
