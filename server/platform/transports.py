"""EXT-002 and EXT-004: the two ways an external adapter is reached.

Half of this already existed. `AgentMemoryReferenceProvider.health` has always
made a bounded loopback call — a hard timeout, a byte ceiling, strict UTF-8, a
type check on the body, and a typed diagnostic for every way it can fail — and
that shape is right. What it could not do is be pointed anywhere: the URL was a
class constant, so the one adapter that speaks HTTP was the one adapter nobody
could configure.

So this is that call with the address taken out of the code, plus the four
things §18.2 asks for that a hardcoded loopback URL never had to answer.

**Where it may go.** Plaintext HTTP reaches loopback and nothing else. A remote
host must be `https`. This is not a preference: an adapter carries a credential
by reference, and sending one in the clear to a host on the network is a defect
the owner cannot see. Loopback is exempt because the packet does not leave the
machine, and refusing it would mean every locally-run tool — Phoenix on 6006,
Jaeger on 16686 — needed a certificate to be usable.

**Where it may not go.** A redirect is not followed. `urllib` follows by
default, and a redirect is an instruction from the very party being probed:
letting a health check be redirected to another host means the answer describes
somewhere the owner never configured, and an `Authorization` header would go
with it.

**What it carries.** A credential is a reference resolved at call time through
the same OPS-002 mechanism the configuration file uses, so a token lives in the
environment and never in a manifest. An unresolved reference is refused rather
than sent, because a header reading `Bearer ${LANGFUSE_SECRET}` authenticates
nothing and produces a 401 that looks like a wrong password.

**How much it will read.** A ceiling in bytes, checked by reading one byte past
it rather than trusting `Content-Length`, which the other side controls.

Nothing here knows what an adapter *is*. It moves bounded JSON to a checked
address and names its failures; `external.py` decides what that means.

`CliTransport` is the same contract over a child process, and the differences
are all about what a process can do that a socket cannot.

**Nothing on the command line.** The request goes on stdin and the answer comes
back on stdout. An argv is readable by every process on the machine, so a
payload there is a payload published and a token there is a token published.

**Nowhere by default.** A child inherits the server's working directory unless
told otherwise, which would make an adapter's relative paths resolve inside the
Valkama checkout. Without a declared directory it runs in an empty temporary one
that is removed afterwards, so an adapter that needs files has to say where.

**No shell, ever.** `shell=False` and an argv array, so nothing in a manifest is
ever parsed as a command line.

**The whole tree.** A timeout terminates the child *and* its children through
`processes.contained`; `subprocess`'s own timeout leaves grandchildren
running with the pipe open, which is how a hung adapter becomes a hung server.
"""

from __future__ import annotations

import contextlib
import http.client
import ipaddress
import json
import os
import queue
import shutil
import subprocess
import tempfile
import threading
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import IO
from urllib import error, parse, request

from .. import processes
from ..ops import configuration

#: Hard ceilings the caller may lower but not raise. A manifest is written by
#: the thing being probed, so a timeout or a body size it declares is a number
#: chosen by the other party; these are the numbers chosen by this one.
MAX_TIMEOUT_MS = 10_000
MAX_PAYLOAD_BYTES = 1_048_576

#: The only schemes an adapter may be reached over. `file` and `ftp` are what
#: `urllib` would otherwise accept from a manifest, and neither is a service.
SCHEMES = ("http", "https")

#: A child process gets longer than a socket does. Starting an interpreter is
#: most of what a small adapter spends, and a health check that timed out on
#: Python's own start-up would report the adapter down for being written in it.
MAX_PROCESS_TIMEOUT_MS = 60_000


class TransportError(Exception):
    """A call that did not produce a usable answer, with a code to report.

    Carries a code rather than only a sentence because the caller turns it into
    a provider diagnostic, and `{"code": ..., "message": ...}` is the shape the
    health contract already speaks.
    """

    def __init__(
        self, code: str, message: str, *, status: int | None = None, rpc_code: int | None = None
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message[:512]
        # An HTTP response or a tools/call error may be evidence of refusal.
        # An initialization error says nothing about the requested tool.
        self.status = status
        self.rpc_code = rpc_code


class _NoRedirect(request.HTTPRedirectHandler):
    """Refuse every redirect rather than follow one.

    The party issuing it is the party under test. See the module docstring.
    """

    # urllib fixes this signature; every argument is required and none is
    # used, because the answer is always the same refusal.
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ARG002
        return None


def http_opener(*, direct: bool):
    """Refuse redirects and optionally bypass proxy settings for a local endpoint."""
    handlers = (request.ProxyHandler({}),) if direct else ()
    return request.build_opener(_NoRedirect, *handlers)


def is_loopback(host: str) -> bool:
    """Whether a host names this machine, by address rather than by spelling.

    `localhost` is accepted by name because it is the spelling every local tool
    prints; everything else has to parse as a loopback address, so a hostname
    that merely begins with `127.` or contains `localhost` does not qualify.
    """

    if host in ("localhost", ""):
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def _checked_header(name: str, value: str) -> str:
    """One resolved header, or a refusal — a line break here is not a header.

    The declared value cannot carry one: a manifest's text is bounded and
    control characters are refused. The *resolved* value can, because it comes
    out of the environment, and `http.client` answers a header value containing
    CR or LF with `ValueError` — which is not a `TransportError`, so it escaped
    the health contract entirely and took a whole registry read with it.
    Refusing it here makes it what it is: an adapter this call cannot be made
    to, reported as one.
    """

    for text, where in ((name, "name"), (value, "value")):
        if any(character in text for character in "\r\n\x00"):
            raise TransportError(
                "transport_header_refused",
                f"the resolved {name} header {where} carries a line break",
            )
    return value


def check_url(url: str) -> parse.ParseResult:
    """The address policy, as a function so the conformance tool can reuse it."""

    try:
        parsed = parse.urlparse(url)
        _ = parsed.port  # urllib validates the port on first access.
    except ValueError as failure:
        raise TransportError("transport_url_invalid", "the adapter address is invalid") from failure
    if parsed.scheme not in SCHEMES:
        raise TransportError("transport_scheme_refused", f"{parsed.scheme or 'no'} is not http(s)")
    if not parsed.hostname:
        raise TransportError("transport_host_missing", "the address names no host")
    if parsed.scheme == "http" and not is_loopback(parsed.hostname):
        raise TransportError(
            "transport_insecure_remote",
            f"plaintext http reaches loopback only; {parsed.hostname} needs https",
        )
    return parsed


@dataclass(frozen=True)
class HttpTransport:
    """One configured address, and the bounds every call to it obeys."""

    base_url: str
    timeout_ms: int = 2_000
    max_payload_bytes: int = 131_072
    #: `{"Authorization": "Bearer ${PHOENIX_TOKEN}"}` — values are references
    #: resolved per call, never stored resolved.
    headers: dict[str, str] = field(default_factory=dict)
    #: A local credential may belong only to the loopback service, never to a system proxy.
    direct: bool = False

    def __post_init__(self) -> None:
        check_url(self.base_url)
        if not 1 <= self.timeout_ms <= MAX_TIMEOUT_MS:
            raise TransportError(
                "transport_timeout_refused", f"timeout must be 1..{MAX_TIMEOUT_MS} ms"
            )
        if not 1 <= self.max_payload_bytes <= MAX_PAYLOAD_BYTES:
            raise TransportError(
                "transport_bound_refused", f"payload bound must be 1..{MAX_PAYLOAD_BYTES} bytes"
            )

    def resolved_headers(self, environ: dict[str, str] | None = None) -> dict[str, str]:
        """Headers with their references expanded, or a refusal naming the gap."""

        resolved = {}
        for name, value in self.headers.items():
            answer = configuration.resolve_reference(value, environ)
            if not answer["resolved"]:
                raise TransportError(
                    "transport_secret_unresolved",
                    f"{name} references {answer['reason'] or 'a value that is not set'}",
                )
            resolved[name] = _checked_header(name, answer["value"])
        return resolved

    def url_for(self, path: str, query: dict[str, str] | None = None) -> str:
        """An address under the configured base, and never above it.

        Joined by concatenation rather than `urljoin`, because `urljoin` treats
        a leading slash as "from the root of the host" and a manifest that
        supplied `/../` would reach a sibling service on the same port.
        """

        if ".." in path:
            raise TransportError("transport_path_refused", "a path may not traverse upward")
        joined = f"{self.base_url.rstrip('/')}/{path.lstrip('/')}"
        if query:
            joined = f"{joined}?{parse.urlencode(query)}"
        check_url(joined)
        return joined

    def get_json(self, path: str, query: dict[str, str] | None = None, **kwargs) -> dict:
        return self._call("GET", path, query=query, **kwargs)

    def post_json(self, path: str, body: dict, **kwargs) -> dict:
        return self._call("POST", path, body=body, **kwargs)

    def _call(
        self,
        method: str,
        path: str,
        *,
        query: dict[str, str] | None = None,
        body: dict | None = None,
        environ: dict[str, str] | None = None,
        opener=None,
    ) -> dict:
        url = self.url_for(path, query)
        headers = {"Accept": "application/json", **self.resolved_headers(environ)}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        # The address is configured rather than literal, which is the whole
        # point of the module, so the scheme audit cannot be satisfied by
        # inspection. It is satisfied by `check_url` instead: the scheme is an
        # allowlist of two, plaintext is refused off loopback, and redirects
        # are refused, so nothing here can be steered to `file:` or elsewhere.
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
        build = opener or http_opener(direct=self.direct)
        try:
            probe = request.Request(url, data=data, headers=headers, method=method)  # noqa: S310
            with build.open(probe, timeout=self.timeout_ms / 1000) as response:
                raw = response.read(self.max_payload_bytes + 1)
        except error.HTTPError as failure:
            # `HTTPError` is also the response, so it holds the socket. Left
            # unclosed it leaks one connection per refused call, and a health
            # sweep against a down adapter is exactly a stream of those.
            failure.close()
            raise TransportError(
                "transport_http_error", f"{failure.code} from the adapter", status=failure.code
            ) from failure
        except (OSError, http.client.HTTPException, ValueError) as failure:
            raise TransportError("transport_unreachable", "the adapter did not answer") from failure
        if len(raw) > self.max_payload_bytes:
            raise TransportError(
                "transport_body_too_large",
                f"the answer exceeded {self.max_payload_bytes} bytes",
            )
        try:
            payload = json.loads(raw.decode("utf-8", errors="strict"))
        except (ValueError, RecursionError) as failure:
            raise TransportError(
                "transport_body_unreadable", "the answer was not UTF-8 JSON"
            ) from failure
        if not isinstance(payload, dict):
            raise TransportError("transport_body_unexpected", "the answer was not an object")
        return payload


@dataclass(frozen=True)
class CliTransport:
    """One configured program, and the bounds every call to it obeys.

    Same three calls as the HTTP side and the same JSON shapes; only the pipe
    differs. The request is written to stdin and the answer read from stdout,
    because argv is readable by every process on the machine.
    """

    command: tuple[str, ...]
    #: Where the child runs. Empty means an empty temporary directory made for
    #: the call and removed after — never the server's own, whose relative
    #: paths lead into the checkout.
    cwd: str = ""
    timeout_ms: int = 5_000
    max_payload_bytes: int = 131_072
    #: `{"TOKEN": "${ADAPTER_TOKEN}"}` — references resolved per call. The child
    #: gets these and nothing else of the server's environment beyond what a
    #: process needs to start.
    environment: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.command or not all(isinstance(item, str) and item for item in self.command):
            raise TransportError("transport_command_refused", "a command is a non-empty argv")
        if not 1 <= self.timeout_ms <= MAX_PROCESS_TIMEOUT_MS:
            raise TransportError(
                "transport_timeout_refused", f"timeout must be 1..{MAX_PROCESS_TIMEOUT_MS} ms"
            )
        if not 1 <= self.max_payload_bytes <= MAX_PAYLOAD_BYTES:
            raise TransportError(
                "transport_bound_refused", f"payload bound must be 1..{MAX_PAYLOAD_BYTES} bytes"
            )
        if self.cwd and not os.path.isdir(self.cwd):
            raise TransportError("transport_cwd_missing", f"{self.cwd} is not a directory")

    def executable(self) -> str:
        """The program, resolved once so a refusal names the program and not the call."""

        first = self.command[0]
        located = first if os.path.isabs(first) else shutil.which(first)
        if not located or not os.path.isfile(located):
            raise TransportError("transport_program_missing", f"{first} is not on PATH")
        return located

    def resolved_environment(self, environ: dict[str, str] | None = None) -> dict[str, str]:
        """The child's environment: what a process needs, plus what was declared.

        Not the server's whole environment. A child that inherited it would
        inherit every credential the server holds, which is the opposite of
        passing one credential by reference.
        """

        source = os.environ if environ is None else environ
        inherited = {
            name: source[name]
            for name in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG")
            if name in source
        }
        for name, value in self.environment.items():
            answer = configuration.resolve_reference(value, environ)
            if not answer["resolved"]:
                raise TransportError(
                    "transport_secret_unresolved",
                    f"{name} references {answer['reason'] or 'a value that is not set'}",
                )
            inherited[name] = answer["value"]
        return inherited

    def run_json(self, body: dict, *, environ: dict[str, str] | None = None) -> dict:
        """One JSON request in, one bounded JSON object out."""

        raw = self.exchange_bytes(json.dumps(body).encode("utf-8"), environ=environ)
        try:
            payload = json.loads(raw.decode("utf-8", errors="strict"))
        except (ValueError, RecursionError) as failure:
            raise TransportError(
                "transport_body_unreadable", "the answer was not UTF-8 JSON"
            ) from failure
        if not isinstance(payload, dict):
            raise TransportError("transport_body_unexpected", "the answer was not an object")
        return payload

    def exchange_bytes(
        self, request_bytes: bytes, *, environ: dict[str, str] | None = None
    ) -> bytes:
        """Write one request and read at most one byte past the ceiling."""

        def exchange(stdin: IO[bytes], stdout: IO[bytes]) -> bytes:
            with contextlib.suppress(BrokenPipeError):
                stdin.write(request_bytes)
                stdin.close()
            raw = stdout.read(self.max_payload_bytes + 1)
            if len(raw) > self.max_payload_bytes:
                raise TransportError(
                    "transport_body_too_large",
                    f"the answer exceeded {self.max_payload_bytes} bytes",
                )
            return raw

        return _communicate(self, exchange, environ=environ)


def _communicate[T](
    transport: CliTransport,
    exchange: Callable[[IO[bytes], IO[bytes]], T],
    *,
    environ: dict[str, str] | None,
) -> T:
    """Bound the whole conversation, including every write and read."""

    try:
        with (
            contextlib.nullcontext(transport.cwd)
            if transport.cwd
            else tempfile.TemporaryDirectory(prefix="valkama-adapter-", ignore_cleanup_errors=True)
        ) as directory:
            return _exchange(transport, directory, exchange, environ)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as failure:
        raise TransportError("transport_unreachable", "the adapter did not answer") from failure


def _exchange[T](
    transport: CliTransport,
    directory: str,
    exchange: Callable[[IO[bytes], IO[bytes]], T],
    environ: dict[str, str] | None,
) -> T:
    located = transport.executable()
    environment = transport.resolved_environment(environ)
    # Start the reader first. If threads are exhausted there is no child
    # waiting on a pipe nobody can service.
    source: queue.SimpleQueue[subprocess.Popen[bytes] | None] = queue.SimpleQueue()
    reply: T | None = None
    failure: Exception | None = None

    def read() -> None:
        nonlocal reply, failure
        child = source.get()
        if child is None:
            return
        try:
            if child.stdin is None or child.stdout is None:
                raise TransportError("transport_unreachable", "the adapter has no pipes")
            with child.stdin as stdin, child.stdout as stdout:
                reply = exchange(stdin, stdout)
        except Exception as error:  # noqa: BLE001 -- relay the failure to the calling thread
            failure = error

    worker = threading.Thread(target=read, daemon=True)
    worker.start()
    try:
        with processes.contained(
            [located, *transport.command[1:]],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=directory,
            env=environment,
            shell=False,
            creationflags=processes.NO_WINDOW,
        ) as child:
            source.put(child)
            worker.join(transport.timeout_ms / 1000)
            if worker.is_alive():
                raise TransportError(
                    "transport_timed_out",
                    f"the adapter did not answer in {transport.timeout_ms} ms",
                )
    finally:
        # Wake a reader still waiting for a failed spawn. On timeout,
        # ending the tree has closed the far ends of both pipes.
        source.put(None)
        worker.join(1)
    if failure is not None:
        raise failure
    if reply is None:
        raise TransportError("transport_unreachable", "the adapter did not answer")
    return reply


#: The handshake version this client opens with. A legacy one on purpose: every
#: server that speaks MCP at all answers it, and the modern era adds nothing a
#: three-call bridge uses. Opening with a version a server has never heard of
#: would make "not an adapter" and "newer than me" the same refusal.
MCP_PROTOCOL = "2025-06-18"

#: The three calls, as the tool names an MCP adapter exposes. Using tools is
#: what makes this MCP rather than a private protocol wearing MCP's clothes:
#: §18.3 asks for the existing client/server standard, and a tool is how a
#: server offers anything.
MCP_MANIFEST_TOOL = "valkama.manifest"
MCP_HEALTH_TOOL = "valkama.health"


@dataclass(frozen=True)
class McpTransport:
    """An MCP server over stdio, asked three questions and let go.

    One session per call, and that is a decision rather than an oversight.
    §18.3 leaves a tool's lifecycle with the tool unless the owner asked
    Valkama to manage it, and a long-lived child is exactly that management: it
    has to be started, watched, restarted and stopped, and every one of those
    is a thing to get wrong on a path whose job is to answer whether something
    is reachable. A handshake per call costs an interpreter start and buys the
    property that nothing here owns a process between calls.

    The framing is JSON-RPC over line-delimited stdio, which is what MCP's
    stdio transport is. Reading is bounded the same way the plain CLI transport
    bounds it, because an adapter is not trusted for being an MCP server.
    """

    command: tuple[str, ...]
    cwd: str = ""
    timeout_ms: int = 15_000
    max_payload_bytes: int = 131_072
    environment: dict[str, str] = field(default_factory=dict)
    #: A conformance probe needs evidence. Unmarked prose can be a
    #: diagnostic for a caller but says nothing about accepting a request.
    require_explicit_refusal: bool = field(default=False, kw_only=True)

    def __post_init__(self) -> None:
        # Constructing it is the validation: the bounds and the argv rules are
        # `CliTransport`'s, and duplicating them here is how two copies drift.
        self._process()

    def _process(self) -> CliTransport:
        return CliTransport(
            command=self.command,
            cwd=self.cwd,
            timeout_ms=self.timeout_ms,
            max_payload_bytes=self.max_payload_bytes,
            environment=self.environment,
        )

    def call_tool(self, name: str, arguments: dict, *, environ=None) -> dict:
        """Handshake, call one tool, and read what it returned."""

        initialized = False

        def dialogue(stdin: IO[bytes], stdout: IO[bytes]) -> dict:
            nonlocal initialized
            messages = _mcp_messages(stdout, self.max_payload_bytes)
            start = {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": MCP_PROTOCOL,
                    "capabilities": {},
                    "clientInfo": {"name": "valkama", "version": "1.0.0"},
                },
            }
            stdin.write((json.dumps(start) + "\n").encode("utf-8"))
            stdin.flush()
            server = _mcp_answer(messages, 1, "initialize")
            if (
                server.get("protocolVersion") != MCP_PROTOCOL
                or not isinstance(server.get("capabilities"), dict)
                or not isinstance(server.get("serverInfo"), dict)
            ):
                raise TransportError("mcp_no_handshake", "incompatible initialize result")
            initialized = True
            # A tool may have effects. Nothing about the call crosses the
            # pipe until initialize succeeds, and the call is never replayed.
            for message in (
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {"name": name, "arguments": arguments},
                },
            ):
                stdin.write((json.dumps(message) + "\n").encode("utf-8"))
            stdin.flush()
            answer = _mcp_result(
                _mcp_answer(messages, 2, name),
                name,
                require_explicit_refusal=self.require_explicit_refusal,
            )
            stdin.close()
            # Charge trailing output to the same budget as the two answers.
            for _ in messages:
                pass
            return answer

        try:
            return _communicate(self._process(), dialogue, environ=environ)
        except TransportError as failure:
            if failure.code == "transport_timed_out" and not initialized:
                raise TransportError(
                    "mcp_no_handshake", f"initialize timed out after {self.timeout_ms} ms"
                ) from failure
            raise


def _mcp_messages(stdout: IO[bytes], limit: int) -> Iterator[dict]:
    """A single byte budget covers both replies, notifications and startup chatter."""

    remaining = limit
    while line := stdout.readline(remaining + 1):
        remaining -= len(line)
        if remaining < 0:
            raise TransportError("transport_body_too_large", f"the answer exceeded {limit} bytes")
        try:
            message = json.loads(line.decode("utf-8", errors="strict"))
        except UnicodeError as failure:
            raise TransportError(
                "mcp_stream_unreadable", "the server's stdout was not UTF-8"
            ) from failure
        except ValueError, RecursionError:
            continue
        if isinstance(message, dict) and "id" in message:
            yield message


def _mcp_answer(messages: Iterator[dict], expected: int, name: str) -> dict:
    """Only the answer to the outstanding request can advance the dialogue."""

    missing = "mcp_no_handshake" if expected == 1 else "mcp_no_answer"
    message = next(messages, {})
    identifier = message.get("id")
    if (
        message.get("jsonrpc") != "2.0"
        or type(identifier) is not int
        or identifier != expected
        or "method" in message
    ):
        raise TransportError(missing, f"the server did not answer {name}")
    if "error" in message:
        error = message["error"]
        if (
            "result" in message
            or not isinstance(error, dict)
            or type(error.get("code")) is not int
            or not isinstance(error.get("message"), str)
        ):
            raise TransportError("mcp_error", f"invalid error from {name}")
        raise TransportError(
            "mcp_error", error["message"][:300], rpc_code=error["code"] if expected == 2 else None
        )
    result = message.get("result")
    if not isinstance(result, dict):
        code = "mcp_no_handshake" if expected == 1 else "mcp_result_unreadable"
        raise TransportError(code, f"{name} returned no result object")
    return result


def _mcp_result(result: dict, name: str, *, require_explicit_refusal: bool) -> dict:
    """Prefer a structured tool result, falling back to a text block."""

    payload = result.get("structuredContent")
    blocks = result.get("content", [])
    if (
        not isinstance(blocks, list)
        or not isinstance(result.get("isError", False), bool)
        or ("structuredContent" in result and not isinstance(payload, dict))
    ):
        raise TransportError("mcp_result_unreadable", f"{name} returned invalid content")
    if payload is None:
        text = next(
            (
                block.get("text")
                for block in blocks
                if isinstance(block, dict) and block.get("type") == "text"
            ),
            None,
        )
        if not isinstance(text, str) or not text.strip():
            raise TransportError("mcp_result_unreadable", f"{name} returned no text")
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as failure:
            if require_explicit_refusal and not result.get("isError"):
                raise TransportError(
                    "mcp_result_unreadable", f"{name} returned text without an error flag"
                ) from failure
            payload = {"error": text}
        except (ValueError, RecursionError) as failure:
            raise TransportError(
                "mcp_result_unreadable", f"{name} exceeded JSON limits"
            ) from failure
    if not isinstance(payload, dict):
        raise TransportError("mcp_result_unexpected", f"{name} did not return an object")
    if result.get("isError"):
        detail = payload.get("error")
        raise TransportError(
            "adapter_refused", detail[:300] if isinstance(detail, str) else f"{name} refused"
        )
    return payload


__all__ = [
    "MAX_PAYLOAD_BYTES",
    "MAX_PROCESS_TIMEOUT_MS",
    "MAX_TIMEOUT_MS",
    "MCP_HEALTH_TOOL",
    "MCP_MANIFEST_TOOL",
    "MCP_PROTOCOL",
    "SCHEMES",
    "CliTransport",
    "HttpTransport",
    "McpTransport",
    "TransportError",
    "check_url",
    "is_loopback",
]
