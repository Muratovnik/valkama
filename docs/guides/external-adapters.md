# External adapters

An adapter is a service written to be reached by Valkama. It answers three
calls, over HTTP under a namespaced prefix so it stays free to serve anything
else on the same port:

```text
GET  {base}/valkama/v1/manifest   its own manifest, which is how discovery finds it
GET  {base}/valkama/v1/health     {"status": "ready" | "degraded" | "unavailable"}
POST {base}/valkama/v1/invoke     {"capability_id": ..., "payload": {...}}
```

or as a process, one JSON request on stdin and one answer on stdout:

```text
{"call": "manifest"}
{"call": "health"}
{"call": "invoke", "capability_id": ..., "payload": {...}}
```

or, if it is already an MCP server, as tools — `valkama.manifest`,
`valkama.health`, and one named for each capability it declares. There is no
second protocol to implement: a tool is how an MCP server offers anything, and
a tool whose name is not a Valkama capability is simply not one, so a
general-purpose server can serve Valkama without becoming only that. Valkama
opens a session per call and owns no process between them.

Invocation payloads travel in the HTTP request body or on stdin. Keep
sensitive data out of command arguments because other processes can read them.

No module calls an installed adapter yet: today the contract is what an adapter
is checked, declared and health-reported against.

## The manifest

**A manifest names the adapter and nothing else.** It has exactly four fields,
all required:

```json
{
  "contract_version": "valkama-adapter",
  "adapter_id": "example-notes",
  "version": "1.0.0",
  "capabilities": ["notes.search", "notes.open"]
}
```

`version` is a semantic version, and each capability is a dotted lowercase id
the adapter chooses for an operation it answers. A manifest carrying any other
field is refused with that field's name rather than read in part, and so is a
path or an argv anywhere in it. Where an adapter lives is therefore something
you supply — which is also the only order that works, since the destination is
how the manifest gets fetched. Installing pairs the two in a record under
`~/.valkama/adapters/`.

## Adapters and backends

This is not what a *backend* does. Phoenix, Langfuse and Jaeger are other
people's products with their own APIs; Valkama reaches one through a provider
written on this side that knows that product's shape. Asking a backend to
answer the three calls above would be asking it to become a Valkama plugin.

## Checking and installing an adapter

`adapter check` takes a destination through `--at`, `--command`, `--mcp`, or a
record supplied with `--record`. It validates the manifest, checks health and
compares the adapter's identity with the declaration.

The `Refusals` check asks for an undeclared capability. Over HTTP and CLI it
also sends a list as the payload for a declared capability, if there is one.
MCP tool arguments must be an object, so MCP gets only the first probe.

Each probe needs an explicit refusal. A JSON object with a string error, such
as `{"error": "unknown capability"}`, counts in CLI output, an HTTP 2xx
response or an MCP tool result. The check also accepts HTTP 400 or 422 from
`/valkama/v1/invoke`. For MCP, a valid tool result with `"isError": true` or
a JSON-RPC error `-32602` in response to `tools/call` also counts.

Even when health reports `ready`, a probe fails if it times out, returns an
unreadable reply or HTTP 404, or fails during MCP initialization.
Plain text alone cannot confirm an MCP refusal. If `Refusals` reports
`fail`, check the response to the named probe before installing.

Check a maintained adapter at the destination its owner documents, then install
that same destination only after the check passes:

```
python valkama.py adapter check --at http://127.0.0.1:8770
python valkama.py adapter install --at http://127.0.0.1:8770
```

Process and MCP adapters use their owner-supplied command directly:

```
python valkama.py adapter check --command ADAPTER_COMMAND ARG...
python valkama.py adapter install --command ADAPTER_COMMAND ARG...
python valkama.py adapter check --mcp MCP_COMMAND ARG...
python valkama.py adapter install --mcp MCP_COMMAND ARG...
```

Installing writes a record to `~/.valkama/adapters/`, one file per adapter,
holding the manifest and the transport and nothing else. That file is the whole
declaration: no table holds an installed adapter, so `adapter remove` deletes
the file and nothing else. Installing an adapter whose check failed is refused;
`--force` overrides and says so.

## Listing installed adapters

`adapter list` reads the records back and names every file it refuses, with the
reason, and `doctor` asks each installed adapter for its health under
Connections. A record written for the earlier, longer manifest is refused with
the names of the fields this contract does not have; check and install that
adapter again.
