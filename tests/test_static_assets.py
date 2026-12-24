"""Tests for immutable hashed static-asset response policy."""

from __future__ import annotations

import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from server import http_surface, static_assets
from server.platform import modules as platform_modules

#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("web/dist",)


class StaticAssetTests(unittest.TestCase):
    def test_identity_json_preserves_both_stored_encodings(self) -> None:
        value = {"z": [1, True], "a": "é"}
        self.assertEqual('{"a":"é","z":[1,true]}', static_assets.canonical_json(value))
        self.assertEqual(
            r'{"a":"\u00e9","z":[1,true]}', static_assets.canonical_json(value, ensure_ascii=True)
        )

    def test_every_file_type_the_build_ships_is_served_with_its_type(self) -> None:
        # A type missing here is sent as application/octet-stream: a font the
        # browser may refuse, a licence notice it offers to download.
        dist = Path(__file__).resolve().parent.parent / "web" / "dist"
        shipped = {path.suffix for path in dist.rglob("*") if path.is_file()}
        self.assertTrue(shipped)
        self.assertEqual(set(), shipped - set(http_surface.CONTENT_TYPES))

    def test_runtime_identity_ignores_files_outside_the_backend(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "server").mkdir()
            (root / "server" / "service.py").write_text("VALUE = 1\n", encoding="utf-8")
            (root / "valkama.py").write_text("from server import service\n", encoding="utf-8")
            (root / "VERSION").write_text("1.0.2\n", encoding="utf-8")
            original = static_assets.runtime_identity(root, root / "web" / "dist")
            stamp = static_assets.source_stamp(root)
            watch = static_assets.SourceWatch(root, interval=0)
            for relative in (
                ".private/evidence.py",
                "tmp/candidate/server/service.py",
                "web/node_modules/dependency/build.py",
                "desktop/node_modules/dependency/build.py",
                "tests/fixtures.py",
                "windows/release.py",
            ):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("UNRELATED = True\n", encoding="utf-8")
            self.assertEqual(original, static_assets.runtime_identity(root, root / "web" / "dist"))
            self.assertEqual(stamp, static_assets.source_stamp(root))
            self.assertFalse(watch.drifted())

    def test_runtime_snapshot_keeps_old_bytes_when_dist_is_rebuilt(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            dist = os.path.join(directory, "dist")
            os.makedirs(os.path.join(dist, "assets"))
            index = os.path.join(dist, "index.html")
            with open(index, "wb") as handle:
                handle.write(b"<html>old __VALKAMA_STATIC_SHA256__</html>")
            with open(os.path.join(dist, "assets", "app.js"), "wb") as handle:
                handle.write(b"old-js")

            snapshot = static_assets.capture_runtime_snapshot(
                source_root=directory,
                dist_dir=dist,
            )
            with open(index, "wb") as handle:
                handle.write(b"<html>new</html>")
            with open(os.path.join(dist, "assets", "app.js"), "wb") as handle:
                handle.write(b"new-js")

            handler = object.__new__(http_surface.Handler)
            handler._host_validated = True
            handler.headers = {}
            handler.wfile = io.BytesIO()
            captured: dict[str, object] = {"headers": {}}
            handler.send_response = lambda code: captured.update(code=code)
            handler.send_header = lambda name, value: captured["headers"].__setitem__(name, value)
            handler.end_headers = lambda: None
            handler.path = "/index.html"
            handler.server = SimpleNamespace(runtime_snapshot=snapshot)
            with mock.patch.object(http_surface, "DIST_DIR", dist):
                handler.do_GET()

            self.assertEqual(200, captured["code"])
            digest = snapshot.identity["static"]["sha256"]
            self.assertEqual(f"<html>old {digest}</html>".encode(), handler.wfile.getvalue())
            self.assertEqual(
                str(len(handler.wfile.getvalue())), captured["headers"]["Content-Length"]
            )

    def test_runtime_snapshot_keeps_hashed_asset_etag_after_rebuild(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            dist = os.path.join(directory, "dist")
            assets = os.path.join(dist, "assets")
            os.makedirs(assets)
            path = os.path.join(assets, "app.js")
            with open(path, "wb") as handle:
                handle.write(b"old-js")
            snapshot = static_assets.capture_runtime_snapshot(directory, dist)
            first = snapshot.assets["assets/app.js"]
            with open(path, "wb") as handle:
                handle.write(b"new-js")

            def request(if_none_match: str | None = None) -> tuple[int, dict[str, str], bytes]:
                handler = object.__new__(http_surface.Handler)
                handler._host_validated = True
                handler.headers = {"If-None-Match": if_none_match} if if_none_match else {}
                handler.wfile = io.BytesIO()
                captured: dict[str, object] = {"headers": {}}
                handler.send_response = lambda code: captured.update(code=code)
                handler.send_header = lambda name, value: captured["headers"].__setitem__(
                    name, value
                )
                handler.end_headers = lambda: None
                handler.path = "/assets/app.js"
                handler.server = SimpleNamespace(runtime_snapshot=snapshot)
                with mock.patch.object(http_surface, "DIST_DIR", dist):
                    handler.do_GET()
                return int(captured["code"]), captured["headers"], handler.wfile.getvalue()

            code, headers, body = request()
            self.assertEqual(200, code)
            self.assertEqual(first.body, body)
            cached_code, cached_headers, cached_body = request(headers["ETag"])
            self.assertEqual(304, cached_code)
            self.assertEqual(headers["ETag"], cached_headers["ETag"])
            self.assertEqual(b"", cached_body)

    def test_runtime_identity_changes_when_static_bytes_change(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            dist = os.path.join(directory, "dist")
            os.makedirs(dist)
            index = os.path.join(dist, "index.html")
            with open(index, "wb") as handle:
                handle.write(b"old")
            first = static_assets.runtime_identity(directory, dist)
            with open(index, "wb") as handle:
                handle.write(b"new")
            second = static_assets.runtime_identity(directory, dist)
            self.assertNotEqual(first["identity"], second["identity"])

    def test_runtime_identity_changes_when_backend_source_changes(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            dist = os.path.join(directory, "dist")
            os.makedirs(dist)
            source = os.path.join(directory, "backend.py")
            with open(source, "wb") as handle:
                handle.write(b"VALUE = 'old'\n")
            first = static_assets.runtime_identity(source, dist)
            with open(source, "wb") as handle:
                handle.write(b"VALUE = 'new'\n")
            second = static_assets.runtime_identity(source, dist)
            self.assertNotEqual(first["identity"], second["identity"])

    def test_hashed_asset_policy_returns_immutable_strong_etag_and_304(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "app-a1b2c3.js")
            with open(path, "wb") as handle:
                handle.write(b"console.log('stable');")
            result = static_assets.hashed_asset_policy(path, if_none_match=None)
            self.assertEqual("public, max-age=31536000, immutable", result["cache_control"])
            self.assertTrue(result["etag"].startswith('"'))
            self.assertTrue(result["etag"].endswith('"'))
            self.assertFalse(result["not_modified"])
            cached = static_assets.hashed_asset_policy(path, if_none_match=result["etag"])
            self.assertTrue(cached["not_modified"])
            self.assertEqual(result["etag"], cached["etag"])

    def test_http_handler_serves_hashed_assets_with_immutable_etag_and_304(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            assets = os.path.join(directory, "assets")
            os.makedirs(assets)
            path = os.path.join(assets, "index-contenthash.js")
            with open(path, "wb") as handle:
                handle.write(b"console.log('stable');")

            def request(
                if_none_match: str | None = None,
            ) -> tuple[int, dict[str, str], bytes, bytes | None]:
                handler = object.__new__(http_surface.Handler)
                handler._host_validated = True
                handler.headers = {"If-None-Match": if_none_match} if if_none_match else {}
                handler.wfile = io.BytesIO()
                captured: dict[str, object] = {"headers": {}}
                handler.send_response = lambda code: captured.update(code=code)
                handler.send_header = lambda name, value: captured["headers"].__setitem__(
                    name, value
                )
                handler.end_headers = lambda: None
                handler.path = "/assets/index-contenthash.js"
                with (
                    mock.patch.object(http_surface, "DIST_DIR", directory),
                    mock.patch.object(
                        static_assets,
                        "hashed_asset_policy",
                        wraps=static_assets.hashed_asset_policy,
                    ) as policy,
                ):
                    handler.do_GET()
                representation = policy.call_args.kwargs.get("representation")
                return (
                    int(captured["code"]),
                    captured["headers"],
                    handler.wfile.getvalue(),
                    representation,
                )

            code, headers, body, representation = request()
            self.assertEqual(200, code)
            self.assertEqual(b"console.log('stable');", body)
            self.assertEqual(body, representation)
            self.assertEqual("public, max-age=31536000, immutable", headers["Cache-Control"])
            self.assertRegex(headers["ETag"], r'^"[0-9a-f]{64}"$')

            cached_code, cached_headers, cached_body, cached_representation = request(
                headers["ETag"]
            )
            self.assertEqual(304, cached_code)
            self.assertEqual(headers["ETag"], cached_headers["ETag"])
            self.assertEqual(b"", cached_body)
            self.assertEqual(body, cached_representation)

    def test_etag_changes_when_representation_bytes_change_with_same_stat_identity(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "app-a1b2c3.js")
            with open(path, "wb") as handle:
                handle.write(b"aaaaaaaaaaaaaaaaaaaa")
            original_stat = os.stat(path)
            first = static_assets.hashed_asset_policy(path, file_stat=original_stat)
            with open(path, "wb") as handle:
                handle.write(b"bbbbbbbbbbbbbbbbbbbb")
            os.utime(path, ns=(original_stat.st_atime_ns, original_stat.st_mtime_ns))
            second = static_assets.hashed_asset_policy(path, file_stat=original_stat)
            self.assertNotEqual(first["etag"], second["etag"])
            self.assertFalse(
                static_assets.hashed_asset_policy(
                    path, file_stat=original_stat, if_none_match=first["etag"]
                )["not_modified"]
            )

    def test_an_address_that_names_no_page_gets_the_shell_with_404(self) -> None:
        # A person who types or follows a dead address gets the app, which says
        # what is missing and offers a way back; the status still says the
        # address names nothing. What the page itself fetches keeps a plain
        # 404, so a missing script never arrives as HTML.
        with tempfile.TemporaryDirectory() as directory:
            dist = os.path.join(directory, "dist")
            os.makedirs(os.path.join(dist, "assets"))
            with open(os.path.join(dist, "index.html"), "wb") as handle:
                handle.write(b"<html>shell</html>")
            with open(os.path.join(dist, "assets", "app.js"), "wb") as handle:
                handle.write(b"js")
            snapshot = static_assets.capture_runtime_snapshot(directory, dist)

            def request(path: str) -> tuple[int, str, bytes]:
                handler = object.__new__(http_surface.Handler)
                handler._host_validated = True
                handler.headers = {}
                handler.wfile = io.BytesIO()
                captured: dict[str, object] = {"headers": {}}
                handler.send_response = lambda code: captured.update(code=code)
                handler.send_header = lambda name, value: captured["headers"].__setitem__(
                    name, value
                )
                handler.end_headers = lambda: None
                handler.path = path
                handler.server = SimpleNamespace(runtime_snapshot=snapshot)
                with mock.patch.object(http_surface, "DIST_DIR", dist):
                    handler.do_GET()
                headers = captured["headers"]
                return int(captured["code"]), str(headers["Content-Type"]), handler.wfile.getvalue()

            for path in (
                "/modules/whatever",
                "/foo/bar",
                "/modules/analytics",
                "/nowhere/",
                "/docs",
                "/doc/",
                "/doc/plan",
            ):
                with self.subTest(path=path):
                    self.assertEqual(
                        (404, "text/html; charset=utf-8", b"<html>shell</html>"), request(path)
                    )
            for path in ("/assets/missing.js", "/missing.css", "/assets/chunk"):
                with self.subTest(path=path):
                    code, content_type, body = request(path)
                    self.assertEqual((404, "text/plain"), (code, content_type))
                    self.assertNotIn(b"<html", body)
            # Every module the build declares opens by a direct link, in both scopes.
            for module_id in sorted(platform_modules.module_ids()):
                for scope in ("global", "project/demo"):
                    with self.subTest(module=module_id, scope=scope):
                        self.assertEqual(
                            (200, "text/html; charset=utf-8", b"<html>shell</html>"),
                            request(f"/modules/{module_id}/{scope}"),
                        )
            # The page of one document: what it names is read and refused by its own route.
            # The limits page is one of its own as well.
            for path in (
                "/doc",
                "/doc?project=demo&path=docs%2Fplan.md",
                "/doc?path=..%2Fa.md",
                "/limits",
                "/limits?mini",
            ):
                with self.subTest(path=path):
                    self.assertEqual(
                        (200, "text/html; charset=utf-8", b"<html>shell</html>"), request(path)
                    )
            self.assertEqual(
                (200, b"js"), (request("/assets/app.js")[0], request("/assets/app.js")[2])
            )


if __name__ == "__main__":
    unittest.main()
