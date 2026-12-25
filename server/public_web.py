"""One GET of a public address, for the conditions work waits on.

The address comes from an agent, and may come from a page the agent read, so it must not
reach what only this machine can: the listener on the loopback, a router, a service of the
local network, a cloud's metadata address.

- **Where it may go.** Only `https`, and only a host whose every address, as the name
  resolves now, is public (`_public`). The connection is made to the very address that was
  checked, so a name that resolves otherwise a moment later leads nowhere else. A redirect is
  followed by the same rules, each hop checked anew.
- **What it says of us.** The client's name, the same in every request of Valkama's, and
  nothing else: no key, no cookie, no credentials in the address, no proxy of the environment.
- **How much it takes.** A time limit over the whole of one address, its redirects included,
  and a limit on the body, past which nothing is read.
"""

from __future__ import annotations

import http.client
import ipaddress
import re
import socket
import ssl
import time
from collections.abc import Mapping
from dataclasses import dataclass
from urllib import parse

USER_AGENT = "valkama"
TIMEOUT_SECONDS = 20.0
#: The most hops of one address, and the most bytes of its body unless a caller says.
_MOST_REDIRECTS = 5
MOST_BYTES = 1024 * 1024
_REDIRECTS = frozenset({301, 302, 303, 307, 308})
#: The IPv6 range that stands for IPv4 addresses on a network without them.
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_UNSAFE = re.compile(r"[\x00-\x20\x7f\\]")
#: What stays as written in a path and a query; the rest is percent-encoded.
_SAFE = "/%:@!$&'()*+,;=~-._?"


class WebError(Exception):
    """An address that was not read, by the name of why (`key`) and its one detail."""

    def __init__(self, key: str, detail: object = None) -> None:
        super().__init__(f"{key}: {detail}" if detail is not None else key)
        self.key = key
        self.detail = detail


@dataclass(frozen=True)
class Reply:
    """What an address answered. Header names are lower case."""

    status: int
    headers: Mapping[str, str]
    body: bytes


def _public(address: str) -> bool:
    """Whether an address belongs to the public internet, by the address it stands for."""

    found = ipaddress.ip_address(address.partition("%")[0])
    if isinstance(found, ipaddress.IPv6Address):
        inner = found.ipv4_mapped or found.sixtofour
        if found in _NAT64:
            inner = ipaddress.IPv4Address(int(found) & 0xFFFFFFFF)
        elif found.teredo is not None:
            inner = found.teredo[1]
        if inner is not None:
            return _public(str(inner))
    return found.is_global and not found.is_multicast and not found.is_reserved


def _resolve(host: str, port: int) -> list[str]:
    """Every address the name has now, in the order the system would try them."""

    found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(str(row[4][0]) for row in found))


class _Pinned(http.client.HTTPSConnection):
    """A connection to one of the addresses that were checked, under the host's own name."""

    def __init__(self, host: str, port: int, addresses: list[str], timeout: float) -> None:
        # The default context verifies the certificate and the host name.
        self._checked = ssl.create_default_context()
        self._addresses = addresses
        super().__init__(host, port, timeout=timeout, context=self._checked)

    def connect(self) -> None:
        failure: OSError | None = None
        for address in self._addresses:
            try:
                plain = socket.create_connection((address, self.port), self.timeout)
            except OSError as error:
                failure = error
                continue
            try:
                self.sock = self._checked.wrap_socket(plain, server_hostname=self.host)
            except BaseException:
                plain.close()
                raise
            return
        raise failure if failure is not None else OSError("the name has no address")


def _exchange(
    host: str,
    port: int,
    addresses: list[str],
    target: str,
    headers: Mapping[str, str],
    deadline: float,
    limit: int,
) -> Reply:
    """One request and its answer, by `deadline` of the monotonic clock."""

    connection = _Pinned(host, port, addresses, _left(deadline))
    try:
        connection.request("GET", target, headers={"User-Agent": USER_AGENT, **headers})
        response = connection.getresponse()
        named = {name.lower(): value for name, value in response.getheaders()}
        body = bytearray()
        if response.status not in _REDIRECTS:
            # A chunk at a time: the socket's limit is on one wait, and a site may send for ever.
            while chunk := response.read1(65_536):
                body += chunk
                if len(body) > limit:
                    raise WebError("large", limit)
                left = _left(deadline)
                if connection.sock is not None:
                    connection.sock.settimeout(left)
        return Reply(response.status, named, bytes(body))
    finally:
        connection.close()


def _left(deadline: float) -> float:
    left = deadline - time.monotonic()
    if left <= 0:
        raise TimeoutError
    return left


def split(url: str) -> tuple[str, int, str]:
    """The host, the port and the request target of an address, refused (`WebError`) when it
    is not a plain `https` address: what a call names, before anything is read."""

    if _UNSAFE.search(url):
        raise WebError("address", "it holds a space, a backslash or a control character")
    try:
        parts = parse.urlsplit(url)
        host, port = parts.hostname or "", parts.port or 443
        host = host if ":" in host else host.encode("idna").decode("ascii")
    except ValueError as error:
        raise WebError("address", "it cannot be read") from error
    if parts.scheme != "https" or not host:
        raise WebError("address", "only https is read")
    if parts.username is not None or parts.password is not None:
        raise WebError("address", "it carries credentials")
    target = parse.quote(parts.path or "/", safe=_SAFE)
    if parts.query:
        target += "?" + parse.quote(parts.query, safe=_SAFE)
    return host, port, target


def get(
    url: str,
    headers: Mapping[str, str] | None = None,
    *,
    limit: int = MOST_BYTES,
    timeout: float = TIMEOUT_SECONDS,
) -> Reply:
    """What a public address answers, its redirects followed, or a `WebError`: `address`,
    `private`, `redirects`, `timeout`, `network` or `large`."""

    deadline = time.monotonic() + timeout
    for _hop in range(_MOST_REDIRECTS + 1):
        host, port, target = split(url)
        try:
            addresses = _resolve(host, port)
            if not addresses or not all(_public(address) for address in addresses):
                raise WebError("private", host)
            reply = _exchange(host, port, addresses, target, headers or {}, deadline, limit)
        except TimeoutError as error:
            raise WebError("timeout") from error
        except (OSError, http.client.HTTPException, UnicodeError) as error:
            raise WebError("network", type(error).__name__) from error
        if reply.status not in _REDIRECTS:
            return reply
        url = parse.urljoin(url, reply.headers.get("location", ""))
    raise WebError("redirects", _MOST_REDIRECTS)
