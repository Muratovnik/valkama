"""One GET of a public address: where it may go, what it says of us and how much it takes.

The expectations are the rule for the conditions of the world outside: `https` alone, no
address of this machine or its network whatever name or redirect leads there, decided by what
the name resolves to and not by how it is spelled, no key and no cookie, 20 seconds and a
limit on the body. The network is replaced at two places, the resolver and the socket.
"""

from __future__ import annotations

import io
import unittest
from unittest import mock

from server import public_web

PUBLIC = "93.184.216.34"


class Site:
    """Names and what they resolve to, and an answer for each address asked."""

    def __init__(self, names: dict[str, list[str]], pages: dict[str, public_web.Reply]) -> None:
        self.names, self.pages = names, pages
        self.asked: list[tuple[str, list[str], dict[str, str]]] = []

    def resolve(self, host: str, _port: int) -> list[str]:
        return self.names[host]

    def exchange(
        self,
        host: str,
        port: int,
        addresses: list[str],
        target: str,
        headers: dict[str, str],
        _deadline: float,
        _limit: int,
    ) -> public_web.Reply:
        assert port == 443
        self.asked.append((f"{host}{target}", addresses, dict(headers)))
        return self.pages[f"{host}{target}"]


def ok(body: bytes = b"here") -> public_web.Reply:
    return public_web.Reply(200, {}, body)


def moved(to: str, status: int = 302) -> public_web.Reply:
    return public_web.Reply(status, {"location": to}, b"")


class PublicWebTests(unittest.TestCase):
    def site(self, names: dict[str, list[str]], pages: dict[str, public_web.Reply]) -> Site:
        site = Site(names, pages)
        self.enterContext(mock.patch.object(public_web, "_resolve", site.resolve))
        self.enterContext(mock.patch.object(public_web, "_exchange", site.exchange))
        return site

    def refused(self, url: str) -> str:
        with self.assertRaises(public_web.WebError) as caught:
            public_web.get(url)
        return caught.exception.key

    def test_an_address_of_this_machine_or_its_network_is_never_asked(self) -> None:
        for address in (
            *("127.0.0.1", "0.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.1", "100.64.0.1"),
            *("169.254.169.254", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1%4"),
            *("fc00::7", "ff02::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::"),
        ):
            with self.subTest(address=address):
                site = self.site({"site.example": [address]}, {"site.example/": ok()})
                self.assertEqual("private", self.refused("https://site.example/"))
                self.assertEqual([], site.asked)

    def test_one_private_address_among_public_ones_refuses_the_name(self) -> None:
        site = self.site({"site.example": [PUBLIC, "10.0.0.1"]}, {"site.example/": ok()})
        self.assertEqual("private", self.refused("https://site.example/"))
        self.assertEqual([], site.asked)

    def test_a_public_address_is_read_over_either_protocol(self) -> None:
        for address in (PUBLIC, "2606:2800:220:1:248:1893:25c8:1946", f"64:ff9b::{PUBLIC}"):
            with self.subTest(address=address):
                self.site({"site.example": [address]}, {"site.example/a?b=1": ok()})
                self.assertEqual(ok(), public_web.get("https://site.example/a?b=1"))

    def test_a_redirect_is_followed_by_the_same_rules(self) -> None:
        names = {"site.example": [PUBLIC], "next.example": [PUBLIC], "inner.example": ["10.0.0.1"]}
        pages = {
            "site.example/on": moved("https://next.example/there", 301),
            "next.example/there": moved("/end"),
            "next.example/end": ok(),
            "site.example/in": moved("https://inner.example/"),
            "site.example/plain": moved("http://next.example/end"),
            "site.example/round": moved("/round"),
        }
        site = self.site(names, pages)
        self.assertEqual(ok(), public_web.get("https://site.example/on"))
        asked = len(site.asked)
        self.assertEqual("private", self.refused("https://site.example/in"))
        self.assertEqual(asked + 1, len(site.asked), "the private host was asked")
        self.assertEqual("address", self.refused("https://site.example/plain"))
        self.assertEqual("redirects", self.refused("https://site.example/round"))

    def test_an_address_that_is_not_plain_https_is_refused_unread(self) -> None:
        site = self.site({}, {})
        for url in (
            *("http://site.example/", "file:///etc/hosts", "https:///nowhere", "site.example"),
            *("https://me:key@site.example/", "https://site.example/a b", "https://[::1"),
            *("https://site.example\\@inner.example/", "https://site.example:99999/"),
        ):
            with self.subTest(url=url):
                self.assertEqual("address", self.refused(url))
        self.assertEqual([], site.asked)

    def test_an_address_in_another_script_is_asked_by_its_ascii_form(self) -> None:
        site = self.site({"xn--e1afmkfd.xn--p1ai": [PUBLIC]}, {})
        site.pages["xn--e1afmkfd.xn--p1ai/%D0%BA?q=%D0%B6%20"] = ok()
        self.assertEqual(ok(), public_web.get("https://пример.рф/к?q=ж%20"))


class _Socket:
    """A socket that has the answer ready and keeps what was sent."""

    def __init__(self, answer: bytes) -> None:
        self.sent = b""
        self._answer = answer

    def sendall(self, data: bytes) -> None:
        self.sent += data

    def makefile(self, *_args: object, **_kwargs: object) -> io.BufferedReader:
        return io.BufferedReader(io.BytesIO(self._answer))

    def settimeout(self, _seconds: float) -> None:
        pass

    def close(self) -> None:
        pass


class ExchangeTests(unittest.TestCase):
    """The request itself, over a socket of the test's own."""

    def setUp(self) -> None:
        self.reached: list[tuple[str, int]] = []
        self.enterContext(mock.patch.object(public_web, "_resolve", lambda *_args: [PUBLIC]))

    def answer(self, body: bytes) -> _Socket:
        socket = _Socket(b"HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n" % len(body) + body)

        def connect(place: tuple[str, int], _timeout: float) -> _Socket:
            self.reached.append(place)
            return socket

        self.named: list[str] = []

        def wrap(_context: object, plain: _Socket, *, server_hostname: str) -> _Socket:
            self.named.append(server_hostname)
            return plain

        self.enterContext(mock.patch.object(public_web.socket, "create_connection", connect))
        self.enterContext(mock.patch("ssl.SSLContext.wrap_socket", wrap))
        return socket

    def test_it_connects_to_the_address_it_checked_and_says_only_its_name(self) -> None:
        socket = self.answer(b"here")
        self.assertEqual(b"here", public_web.get("https://site.example/a", {"Accept": "*/*"}).body)
        self.assertEqual(([(PUBLIC, 443)], ["site.example"]), (self.reached, self.named))
        first, *lines = socket.sent.decode("ascii").strip().split("\r\n")
        self.assertEqual("GET /a HTTP/1.1", first)
        self.assertEqual(
            {
                "Host": "site.example",
                "Accept-Encoding": "identity",
                "User-Agent": "valkama",
                "Accept": "*/*",
            },
            dict(line.split(": ", 1) for line in lines),
        )

    def test_a_body_past_the_limit_and_one_past_the_time_are_not_read(self) -> None:
        self.answer(b"x" * 100)
        for more, key in (({"limit": 99}, "large"), ({"timeout": 0.0}, "timeout")):
            with self.subTest(key=key), self.assertRaises(public_web.WebError) as caught:
                public_web.get("https://site.example/", **more)
            self.assertEqual(key, caught.exception.key)
        self.assertEqual(100, len(public_web.get("https://site.example/", limit=100).body))

    def test_a_network_that_fails_says_nothing_of_what_it_said(self) -> None:
        def fails(*_args: object) -> None:
            raise OSError("no route to 10.0.0.1 for somebody")

        with (
            mock.patch.object(public_web.socket, "create_connection", fails),
            self.assertRaises(public_web.WebError) as caught,
        ):
            public_web.get("https://site.example/")
        self.assertEqual(("network", "OSError"), (caught.exception.key, caught.exception.detail))


if __name__ == "__main__":
    unittest.main()
