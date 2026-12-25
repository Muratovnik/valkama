# Local HTTP security

Valkama's listener serves the UI and its API on the loopback interface only. This
guide says what it serves, which requests it accepts, and what that boundary
protects and does not.

## What the listener serves

The Python side serves `web/dist` plus the module and Planning APIs.
`GET /api/modules` is the module list this build declares in code, and
`GET /api/platform/context` the store's identity and the project directory with
each project's binding state, which the shell reads before any module renders.
No endpoint serves integration definitions or loads third-party browser code.

## Browser writes and the installation token

The listener accepts only the exact authority `127.0.0.1:<bound-port>`. Browser
writes bootstrap a fresh process-scoped session credential and send it in
`X-Valkama-Session`; the UI keeps it only in memory and retries one write after
a server restart. The bootstrap and every write with that credential must carry
`Sec-Fetch-Site: same-origin`, which a browser adds to its own same-origin
requests and a plain HTTP client does not, so a local script that just asks is
refused (`fetch_metadata_refused`); the trust boundary is stated in
[the connection contract](../connection-contract.md#call-identity). Originless `/api/ingest` adapters instead read the persistent
installation bearer from `~/.valkama/installation-token`. These credentials are
not interchangeable, never belong in URLs, cookies, browser storage, argv, or
environment variables, and every write must be an explicitly framed UTF-8 JSON
object. Vite development is the only extra browser origin and must be enabled by
the exact `--development-origin http://127.0.0.1:5173` flag shown in
[Building the web UI](development.md#building-the-web-ui).

## Pictures

A picture is sent with `POST /api/images?item=<reference>` as the bytes of the
file, under the same browser credential as any write, and read back with
`GET /api/images/<sha256>`, which, like the bootstrap, answers only a request with
`Sec-Fetch-Site: same-origin`. The server decides by the first bytes whether it is
a PNG, JPEG, WebP or GIF, refuses anything else (415) and anything over 10 MB
(413), and answers a read with that type, `X-Content-Type-Options: nosniff` and
`Content-Security-Policy: default-src 'none'; sandbox`. The server neither logs
the bytes nor sends them anywhere by itself; an agent that reads a picture with
`read_work_item_image` hands it to its client and so to its model provider (see
[the connection contract](../connection-contract.md#pictures-on-an-item)).

## Frames

Every page the listener answers, the app's own and the document page alike, carries
`Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`: no
site, Valkama included, may show one in a frame, where another page could be laid
over a click.

## The display hook

`POST /api/hooks/message-display`, Claude Code's display hook, writes nothing and
takes neither credential: it answers a local process, and refuses any request with
`Origin` or `Sec-Fetch-Site`, which a browser cannot leave out. See
[the hook contract](../hook-contract.md#work-item-numbers-as-links-on-the-screen).

## Whose write it is

A Planning write that passes the browser credential is the owner's: its call is
recorded as `confirmed` with source `browser` and no agent session, and when the
request names no `author` it is signed `user`, so a claim, a checklist tick or a
comment made by hand reads as the owner's. `/api/ingest` is not such a write.
How agent calls are identified is in
[the connection contract](../connection-contract.md#call-identity).

## What the boundary protects

The token file is atomically created with the restrictive file mode supported
by the Python standard library. This boundary protects the loopback web surface
from hostile sites and DNS rebinding; it does not isolate malicious native code
already running as the same OS user, which can read the same user-owned runtime
files and process memory.

## Session transcripts

`GET /api/session-transcript` accepts a local session identity and an optional
child identity. It requires the listener's own host and a same-origin browser
fetch. The server resolves the file and checks its identity on each read.
A page cursor or detail token does not grant access to a different session.
The endpoint accepts no file path. Responses are marked `no-store`.

The Agents tab requests `progress=tools` for visible subagents when **Subagent
tool activity** is on. This local preference defaults to on. The server requires
active records for the child and its parent. It checks the source identities,
reads a bounded tail of the child's journal and returns at most three tool
names with optional descriptions. Tool results, commands and message bodies
stay out of the preview. Descriptions themselves can contain secrets. Switching
off previews leaves explicit conversation reads available.

A card asks for `progress=signal` for the session at work on it, or for the subagent
that holds it. The answer has the time the journal was last written, whether that is
too long ago for work to be going on, and the name of the latest tool. It carries no
description, so this preference does not switch it off.

The viewer reads bounded windows of the original JSONL file. It does not
import the journal into the planning store or log message bodies. A page
carries the opening of each message and the text of an answer that ended a
turn, up to 120 KiB. A call carries its description. A call of a client's own
tool that takes none carries what it was about instead: a file's path from the
session's folder, the words looked for or an address without its query. Commands,
other arguments and output are read only when the call is opened. With
`replies=1` the answer lists where the person spoke in the whole journal, with
the opening of each message and of the answer to it. With `find=<words>` it
lists which messages of the person and of the agent hold the words, each by a
cursor and without its text. Tool output is not searched, and neither the
words nor the matches are kept. The existing transcript
archive and its retention policy are separate. Visible messages and tool output
are private, untrusted text and can still include secrets. Same-origin checks do
not protect against another process running as the same operating system user.

## Sharing a reproduction

Use the [review exercise](planning.md#review-exercise) to reproduce a problem
without sharing live planning data. Exports omit connection settings and archived
transcripts, but task titles, comments and answers are still private text.
Backups are recovery files, unsuitable for attaching to an issue.

The commit viewer reads an explicitly attached revision from a registered
repository. It requests a single listed file at a time. Binary patches return
no text. Some common credential files and credential patterns are withheld.
This cannot recognize arbitrary confidential data. Review a selected quotation
before submitting it as feedback.

For a security issue use the private advisory route in
[Contributing](../../CONTRIBUTING.md#reporting-a-bug). Keep credentials and
private repository content out of the report.
