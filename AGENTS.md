# Valkama repository instructions

This is an independent Git repository holding one product, Valkama, and it ships
on its own.

What must hold in every session lives in this file. The deep halves live one
topic per file under `.agents/rules/`, and the pointers below say when a topic
stops being optional.

A machine may carry a local overlay as `AGENTS.local.md`. It is not tracked
here, it never contradicts this file, and its absence changes nothing: this file
is complete on its own.

- Read `README.md`, and the guide in `docs/guides/` for the tool, before
  changing a tool. `CONTRIBUTING.md` states the same gates for a human
  contributor.
- `DESIGN.md` is about 100 KB: find the passage by its component, token or
  `**Label:**` and read that passage; read a whole section of it only when your
  change is to that section's rules.
- `server/skill/valkama` is the skill clients install to work the planning
  tools. A change to what a planning tool does updates it in the same change;
  `tests/test_skill_content.py` checks only that the tools it names exist, and
  `tests/test_planning_retired_words.py` that it names no retired word.
- Preserve supported external MCP handshake and tool schemas. One exception
  stands: Valkama 3.0 breaks them for the work model — its kinds, categories
  and item record fields, the scope `tree`, `acceptance`, the computed order of
  work and its queue (`rank` retired, `within`, `label`, `project`, the
  session's space, `queue_order`, `withheld`, `lapsed_claim`,
  `by_previous_holder`), a close that ends its item's requests (`expired_reason`
  `item_completed` and `item_cancelled`, `[item_closed]`, `purpose`), the
  guards a creation or a move meets (`new_item`, `blocker` with a stated reason
  only, `checklist`, `summary` and `review_question` entering review,
  `question`, `children`), a question with a purpose (`owner_only`,
  `not_asker`, `[purpose]`; withdrawing review's returns its item to `ready`),
  or one a write waiting for the owner carries, a goal an agent proposes, a
  task it files in accepted goals and a task a label's rule accepts, which may
  wait for the owner or be accepted at once (`waits_for_owner`, `agent`,
  `label_rule`), a second write of a point that waits (`[participation]`),
  the queue where the owner hands out work by hand (`queue_off`),
  a decision that recommends an answer in every required field and may come
  back answered by it (`[decision]`), a launch that no longer moves its item
  to review, a cancel of a goal or stage with open work under it (`cancel_list`, `cancels`), a parent cleared only by
  `move_out` and never under an unaccepted goal (`[parent]`), work put off
  only by `defer` and brought back by itself (`deferred`, `returned`,
  `brought_back`), work
  the owner is asked whether to do or take up again (`acceptance_question`),
  a cancel of work outside the agent's own or that other sessions do, which
  waits for the owner or for those sessions (`waits_for_owner`,
  `waits_for_sessions`, `consent`, `[consent]`),
  an agent's change of a goal's or stage's steps, its confirmation or its
  put-off, which may wait for the owner (`checklist_reason`, `clarifies`,
  `close_with_waiting`),
  the step's text alone as the detail of an expired step's
  `checklist_released`, and the retired words
  refused on input — for spaces and projects — the registry formats 2 and 4, a
  space without `project_id`, an optional `space` on `create_work_item`, the
  scope `space` and the module levels — and for reading an item by parts — the
  arguments and answer of `get_work_item`, `section` among them, the `verbose`
  answer of a write, the `work_item` of `claim_ready_work_item`, and the
  handshake text about reading — and for commits — the ref kind `commit`,
  commits among an item's refs, `kind=commit` and `space` on `GET /api/ref`,
  and the handshake text about commits — and for the directory of spaces —
  a `work_item_count` that is `null` for a space whose store could not be
  read — and a finished item's `closed_at`, when it last entered its finished
  state — as
  `docs/decisions/0014-work-model-breaks-the-planning-schemas.md` records. It
  covers nothing else and no later change. Preserve existing
  local data through a verified backup, one forward-only migration, and a
  tested restore path. A migrated store has one runtime schema: never add a
  dual-read, dual-write, alias, or compatibility data layer.
- This server is dual-era: one process serves revision 2026-07-28 and the
  `initialize` handshake it replaced, choosing from how the client opens. The
  mechanics live in `docs/connection-contract.md`; the rule that lives here is
  about the legacy door. Modern-only was tried and reverted in the same
  afternoon — Claude Code opened with `initialize` at the time and could not
  fall forward, so the board vanished from every agent session on the next
  restart. `LEGACY_PROTOCOLS` may only be emptied once the clients in use stop
  sending `initialize`, which is verified by restarting them, not by reading a
  changelog.
- Every schema or destructive data operation requires a tested backup and
  rollback path.
- `store.STORE_SCHEMA_VERSION` is a ratchet, not a release number. Raise it by
  one in the same commit that changes the store's declaration (a table, column,
  index, trigger or `CHECK`) or what an existing row means. A build opens a store
  only at its own number and reads one at that number without bringing it up, so
  one number names one declaration, and a build refuses a store of another one
  instead of misreading it or failing on its first read. It is read before the
  first write, so it governs a server that was spawned old. Under the launcher a
  running session follows the pin through its stdio front, `mcp_front`, which
  stops the old release before the new one opens the store. A process with no
  front that went stale while it ran still holds its connection, and
  `static_assets.SourceWatch` is what warns about that one.
  `tests/test_store_schema_pin.py` pins the fresh store's
  declaration to the version it belongs to: a change to that declaration without
  a raise fails it, and the commit that makes the raise moves the pin there.
Before adding a `subprocess.run`, read `.agents/rules/subprocess-encoding.md`.
On Windows `text=True` swallows decode failures, so subprocess text goes through
`processes.run_text` — bytes in, decoded with a named codec and error policy —
and a source guard holds every decoding call to naming both.

The top level is five owned directories, one entry point, and the configuration
a repository root has to carry — `server/`, `web/`, `desktop/`, `windows/`,
`tests/`, plus `docs/` and the `.agents/rules/` this file routes to.
`docs/guides/repository-layout.md` states what each owns. A new file at the
top level needs an argument for why it belongs to none of them; the usual
answer is that it belongs to `windows/`, which holds what exists only because
the host is Windows — the tray script, the icon, the generator that renders it,
and the installer.

The server lives in `server/`, split into domain and surfaces. Domain modules
answer questions about the store and know nothing about who asked: `store`,
`sessions`, `session_open`, `federation`, `refs`, `released`, `documents`, `runner`, `processes`,
`git_worktrees`, `static_assets`, `watchers`, `app_shell`, `ui_state`, plus the
`planning/`, `executions/`, `platform/`, `store_identity/`, `memory/`,
`projects/`, `alerts/`, `ops/` and `telemetry/` subpackages. The four
surfaces own no domain rule: `mcp_surface`, `mcp_front`, `http_surface` and
`cli`. `on_demand` holds the port before `http_surface` is loaded, and imports
only the standard library until a connection needs the server.

`store` keeps what only it can own — the schema, the ratchet, the store's own
path, and the order a store is brought up in, read top to bottom in `connect()`.
The mechanics each step needs sit beside it: `store_adoption` moves a directory
an earlier generation wrote, `store_backups` makes and verifies the recovery
point, `store_lock` serializes the processes doing any of it, `store_rename` carries a
store off the former product name, and `store_steps` runs a migration as named
steps and postconditions in one transaction and reports each with its time. Those
five take what they need as arguments, because a second answer to "where is the store" is the failure the
one configuration resolution exists to end.

Planning is the domain the Board era left behind, and it lives in `planning/`:
one space, its workflow, its work items and the links between them. `board.py`,
`launches.py` and `graph.py` are gone — the first two replaced by
`planning/service.py` and `executions/`, and the third by a projection every
view takes from one read model rather than a second fetch. `planning/service.py`
writes and `planning/read_model.py` shapes what a caller sees; the dependency
runs that way only.

A write there reads its item through `service._row_for_write`, which takes the
write lock before it reads, so nothing lands between the decision and the write
and a revision is compared only when the caller names one. Read first and locked
second, four agents reporting on one item were refused for revisions they never
named, and a merge dropped a step added in between. The write still names the
revision it read, in the `WHERE` clause of the one UPDATE `service._write`
issues, which is why it takes the row rather than the id: that clause is the
backstop for a row read outside the lock. `tests/test_planning_concurrency.py`
drives both with two connections, and it is what proves them.

One attempt at a work item is `executions/`: its own tables, its lifecycle, the
Git baseline it started from, and one driver per agent client. A driver owns that
client end to end — the command line, whether the identity is assigned or
observed, which effort values it takes, where its structured result arrives — so
nothing else branches on a client name. `runner` keeps process shape only: it spawns, polls and stops, and knows
nothing about what any of that means for the work.

Imports run one way and this is the invariant to protect: a surface may import
domain, domain may never import a surface, and no surface imports another. `cli`
is the single exception by construction — choosing between the MCP and HTTP
surfaces is what it is for. The stdio front imports neither: it runs the server
as a child process, and `valkama.py` decides whether a process is the front.

Read a shared mutable singleton through its own module, never by binding it:
`runner.RUNNER`, not `from .runner import RUNNER`. A test that swaps one in
has to reach every reader, and `from X import
Y` gives each importer a private copy that the swap cannot see.

`valkama.py` is the source entry-point shim and stays at the repository root.
Agent clients must register the service-owned command installed by
`python valkama.py launcher install`; the user-facing command path is stable and
contains no checkout path. That command runs a pinned release — one commit
copied out of the checkout — so edits here reach client sessions and the live
store only at the next `launcher install`, and then at once: every running
session that has a stdio front switches to the new release within seconds.
No session migrates the store as it opens it: a build refuses a store at any
schema but its own. Installing a commit that raises the store schema therefore
stops every session at its next open of the store, and a store Valkama 2.9 left
needs `valkama migrate work-model` once, run with every session stopped; it takes
the verified recovery point `pre3.0` first. A store Valkama 3.0 left needs
`valkama migrate 3.1` the same way, after the recovery point `pre3.1`; a later raise
of the 3.1 line appends its step to `store.LINE_3_1_STEPS`, which both commands take.
Treat that install and that command as one migration and give them the same backup
and rollback. Only the
managed launcher shim records the current release entry point and interpreter.
The desktop installer and tray may keep their
own service-owned install records. Moving the repository therefore requires one
launcher reinstall and, for the desktop app, one rebuild/reinstall — not edits in
every client and project configuration. Tests mirror the package under `tests/`,
and they import from the module that owns what they exercise rather than through
one facade.

Planning owns the work loop, including execution and exact session context.
Memory and Settings supply its supporting capabilities, and Analytics is where a
person reads the usage and quota of agent work: time, tokens, an API-price
estimate, subscription quota. Volumes is where a person reads how much work
stands in each state, what it took and what is left. The module list is code:
`server/platform/modules.py` declares the six modules, so adding one is a code
change and nothing at runtime turns one on or off. `GET /api/modules` and the
MCP tool `list_platform_modules` answer from that list without reading the
store. Analytics holds the id of a retired flow-metrics module, and only the id
came back: the flow metrics with their portfolio and compare read models, and the
Improvements, Skills management and Sessions monitoring screens, must not return
to the list. `tests/test_work_focus_migration.py` holds the new declarations, Analytics's,
Agent decisions' and Volumes', to none of the old one's read models, events, actions or
capability. Removing those screens does not remove session identity, work-item history, execution links or
installed client skills and settings.

The extension registry (services, connections, assignments, grants, actions,
packages, relations) is gone from the code. An external adapter is a record
under `~/.valkama/adapters/` held to `platform/adapter_contract.py`: a manifest
of exactly four fields and a transport the owner supplies. Schema 9 dropped the
registry's tables, the module rows (`platform_modules`) with their audit
(`platform_registry_audit`), and `integration_settings`; a fresh store never
has them. A store older than the one Valkama 2.9 leaves is refused with "open it
with Valkama 2.9 first" and left as it was: 2.9 carries a store of any earlier
schema to its own, and this build brings up no older one. Their DDL still sits,
frozen as schema 8 declared it, in `platform/migrations.py` beside the historical
migrations (validators in `platform/legacy_records.py`, the rename carry-over),
which no store this build opens reaches. Do not declare those tables anywhere
else, and do not add a reader.

The product has now been renamed twice — Kanban, then Agent Hub, then this —
and the lesson of the second one is written into the gates here: it renamed the
sources and stopped, leaving the tray looking for its script beside the wrong
module and the desktop launcher pointing at an install path that no longer
existed. Neither failed loudly. A rename is finished when the runtime agrees,
not when the strings do.

The public configuration has one resolution, in `server/ops/configuration.py`:
environment, then `~/.valkama/config.json`, then the caller's own default. A
value in the file may be a `${VAR}` or `${VAR:-default}` reference, which is
Claude Code's `.mcp.json` syntax including its behaviour for an unresolved
one — the text stays and the failure is reported rather than going blank.
Add a setting there and nowhere else; a second reader once moved the Kernel's
view of the projects registry and nothing else's. Defaults stay with the module that owns them, so
the store's path is not in a module the store imports.

The project inventory and its schema-v4 projection are Valkama-owned user state,
written only by `registry_owner`, which `valkama.py projects` and the server's
space write (`planning/space_window.py`) call. Keep one writer, a fixed projection path
for every reader, atomic writes, and exact-byte rollback. Only `projects upgrade`
and `projects import` read the former format, through one reader in
`registry_owner`; `projects downgrade` returns the bytes the upgrade replaced.
Host Runtime may invoke the public command for compatibility but must not write
the projection independently. Do not add a path override or infer a Planning
binding from a project name or directory.

The kernel names the module platform, not a former product: `server/platform/`
is the package, `platform_*` the tables, `platform.*` the i18n key space, and
`valkama-*` the interface ids, none with a version suffix. Three literals are
deliberately still spelled the old way because they name what earlier
generations wrote on real disks; that list, the migration that renamed
everything else, and the store-adoption and ownership rules live in
`.agents/rules/store-and-naming.md`, to read before touching a table name, an
interface id, `LEGACY_LAYOUTS`, or anything under `%USERPROFILE%\.valkama`.

The web app in `web/src` is laid out in Feature-Sliced Design layers — `app`,
`pages`, `widgets`, `features`, `entities`, `shared`, from the top down. The
full grammar — what each layer owns, slices and segments, the token system and
the scoped-CSS rules — lives in `.agents/rules/web-architecture.md`, to read
before changing anything under `web/src`. Three invariants from it are always in
force, and the gates hold each:

- A file imports only from a layer strictly below its own, and never a sibling
  slice of its own layer; cross-file imports use the `@/` alias, never relative
  chains. `npm run check:ui-system` fails a breach and a runtime import cycle.
- Styling is one system — semantic tokens plus named classes; there is no
  utility framework, and the guard rejects one reappearing.
- A component is a black box: a scoped style block names only classes its own
  file writes, and `:deep()`/`:global()` are held to a list of files with a
  reason each.

- Live behavior must be verified through at least one MCP or CLI call after
  configuration changes.
- Keep generated `node_modules`, release bundles, databases, WAL files, logs,
  and user runtime state out of Git. The one deliberate exception is `web/dist`,
  committed so a clone serves the built UI with no build step; rebuild it
  whenever `web/src` changes and commit it at the next green boundary. In a
  parallel worktree only the integrator commits it, once on the integrated head,
  under a subject starting `build(web)`; the worker returns it to its branch's
  state before handing off, and the runners refuse a branch carrying it in
  another commit.
- Test fixtures, comments and titles carry no value from a live store or the
  owner's own records: no figure, name or id. A case found on live data is
  rebuilt from made-up values, and its comment says the case, not where it was
  found.
- Commit subjects are Conventional Commits with the Angular type set: `build`,
  `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style`,
  `test`, an optional lowercase scope, and `!` for a break. A merge commit's
  subject is held to this too: `tests/commit_subjects.py` refuses Git's default.
- A change a user of the release sees reaches `main` through a branch and a
  `--no-ff` merge, and that merge's subject is its changelog line, written for
  that user: `feat(analytics): one scroll for the whole page`, not
  `chore: merge <branch> into main`. The release entry is drafted one line per
  commit on `main`'s first-parent line, so a merge with nothing for users and a
  merge of a worker's branch into an integration branch keep `chore: merge …`,
  and a `feat`, `fix` or `perf` committed straight to `main` becomes a line of
  its own. `CONTRIBUTING.md` says how the entry is composed.
- After each coherent task-owned green boundary, create an incremental local
  commit by default. Staging is transient and only inside one uninterrupted
  stage → `python .github/relkit.pyz audit --staged` → inspect → commit step.
  The staged audit takes seconds and stops a secret, or a home path in a
  fixture, before a commit carries it into history. Never hand off task-owned
  staged changes, and preserve any pre-existing staged state. Push only when the
  user explicitly requests it.

## Checks

| Level | Who, when | Runs | Covers |
|---|---|---|---|
| `edit` | the author, while editing | a unittest module or subpackage by name; Vitest files through `npm run test:unit:files -- <file> ...` in `web/` and one browser spec, as `.agents/rules/quality-gates.md` says | the code being changed |
| `handoff` | every worker, right after each commit | the route under `handoff` below | what the commit changed |
| `integration` | whoever integrates, once, on the integrated head | the steps of the list below and the browser suite that the record chain names as touched | the whole suite and every gate |
| `release` | the release session | `python .github/relkit.pyz release prepare <version>`, in the order `CONTRIBUTING.md` gives in "From candidate to publication" | the release candidate |

A worker is the session or subagent doing one task in its own branch or
worktree. A session that carries a change alone runs `handoff` as it works and
`integration` once, before the head goes further: an install, a push or a
release.

Documents are `.agents/rules/` and `CLAUDE.md`. A change to documents alone
runs the commit step's `python .github/relkit.pyz audit --staged` and, at
`handoff`, `python tests/commit_subjects.py` and `typos`, and no tests. A file a
test reads is not a document, and its change runs `handoff` as code does:
`AGENTS.md` (`tests/test_isolated.py`, `tests/test_commit_subjects.py`), every
`*.md` under `docs/`, `README.md`, `SERVICE.md`, `CONTRIBUTING.md`,
`CHANGELOG.md` and `DESIGN.md` (`tests/test_docs_lifecycle.py` and the modules
`python tests/affected.py HEAD~1..HEAD --list --why` names; `DESIGN.md` is read
in `web/` too).

- The `integration` list. For Valkama changes run:

```powershell
python -m ruff check .
python -m ruff format --check .
python tests/commit_subjects.py
python .github/relkit.pyz audit --history
typos
vulture server tests valkama.py vulture_whitelist.py --min-confidence 60
mypy
lint-imports --cache-dir .cache/import-linter
semgrep scan --config p/python --config p/security-audit --metrics off --error server valkama.py
python tests/parallel.py --coverage
python -m coverage report
python windows/release.py coverage-margin
cd web
npm test
npm run build
cd ../desktop
npm test
```

`tests/parallel.py` runs every test module in a process of its own, several at
once, and sums their results into one unittest verdict. The same suite in one
process is still `python -m coverage run -m unittest discover -s . -p "test_*.py"`.

The history step reads every commit and refuses a tracked tree with uncommitted
changes, so it is not a step between commits: it runs on the clean head before
that head is published, in the integrator's run and before a push or a
release. Between commits,
`python .github/relkit.pyz audit --staged` in the commit step above checks what
is about to be committed.

On the owner workstation, install the private-value gate only when the user
explicitly authorizes that hook mutation and its rollback:
`python .github/relkit.pyz protect install`. Before the first push, verify with
`python .github/relkit.pyz audit --history --owner`.

- At `handoff`, every worker runs, right after each commit and each through
  `python tests/run_record.py run` into a result directory of that commit's
  own, whose records its report cites: the targeted
  tests of what the commit changed, `python tests/commit_subjects.py` and
  `typos`, the last as `python tests/run_record.py run --out DIR -- typos` so
  the record holds a step named `typos`; when the commit touches `web/`, also `npm run lint`, `npm run typecheck`,
  `npm run check:ui-system` and `npm run lint:dead` there; an export a commit
  leaves unused fails nothing else short of the whole `npm test`. A step of an
  earlier record whose inputs the commit did not touch is not run again:
  `python tests/run_record.py check NEW OLD ... --require typos` takes the
  records as a chain, the newest made at the tree as it is now, and names each
  step of an earlier one a change since touched, with the path; that step goes
  into the new record. The worker does not run the whole browser suite or the
  history audit. The targeted tests, `python tests/affected.py HEAD~1..HEAD`,
  leave the test modules that take over a minute, which `SLOW` in that script
  declares with the reason for each, to `integration` unless the commit edits
  one; the run names each it left out, and `--with-slow` runs them too. A
  record without them stands for none of them, so at `integration` the chain
  names the whole-suite step they touch and that step runs them.
- At `integration`, the integrator accepts a worker's branch only on the
  records its report cites, checked in that worktree with that worktree's `python tests/run_record.py
  check DIR [DIR ...] --tree <the worktree> --require typos`, which refuses a record
  with no `typos` step and a chain that leaves a touched step without a record
  where it is untouched. After a merge, the branch's records count on the merged
  head the same way, beside a record made there. On the integrated head the
  integrator runs, under `tests/run_record.py run`, each step that
  `python tests/run_record.py check --specs-out FILE` over that head's record
  and those of the branch and of main's head names as touched, and of the
  browser suite what FILE names, as `.agents/rules/quality-gates.md` says.
  Only one browser suite goes on a machine at a time: two at once fail tests
  that pass alone.
  The runner, `npm test` and the whole `unittest` suite go through the
  machine's heavy-process gate, with the kinds `.heavy-gate.toml` declares: in
  an agent's session a run that finds no room exits 75, and
  `HEAVY_GATE_WAIT=1` makes it wait.
  A defect that depends on a neighbouring worktree shows up only at this run.
- When the work is split across parallel worktrees of this repository, each
  worktree is made with `python tests/worktree.py add`, which links its
  `web` and `desktop` `node_modules` to the main checkout's where the lockfile
  is the same byte for byte, and removed with `python tests/worktree.py
  remove`, which takes the links out first and moves the records made at main's
  head into the main checkout's `tmp/records/`. `npm ci` runs only in a package
  with no link: through one it empties the modules of every checkout sharing
  them. The runners refuse a worktree with a copy where a link was due.

How to run a browser spec, a probe or the whole suite, and the specs the
runner leaves out, is in
`.agents/rules/quality-gates.md`: read it before the first browser run.

What a web test may select a set by, and what lets its check fail, is in
`.agents/rules/web-tests.md`: read it before writing or changing a test under
`web/tests`.

`npm run build` is mandatory, and it is not the last step. The server serves the
snapshot of `web/dist` it read when it started, so a browser check against a
listener that predates the build inspects the bundle that build replaced, and a
green screenshot means nothing. Rebuild, then prove that the listener on port
8642 is the Valkama-managed process in scope before restarting it for live
verification and handoff. If ownership cannot be proved, do not stop it and
report live acceptance blocked. Leaving it stale is not a cosmetic loss: the tray
compares runtime identities, so a stale listener makes it refuse every click. When anything under `desktop/` changed, run
`npm run dist` there as well; the installed app is a separate artifact that no
web build touches, and reporting a desktop change as delivered without it hands
the owner their previous binary. A browser an agent drives against a real listener
opens a card through its route or `/open/<number>?in=browser`, because `/open/<number>`
alone starts the desktop app on the person's screen, and a visible Electron
window is opened only at a time agreed with the person.

Every tool above is a development dependency pinned in `requirements-dev.txt`
(semgrep in `requirements-semgrep.txt`, for an environment of its own that
`.agents/rules/quality-gates.md` describes), configured in `pyproject.toml`.
The server itself imports nothing outside the
standard library and must keep it that way, because the desktop app launches the
system Python with no virtualenv.

What each gate runs, what each ratchet measures, and the traps that earned their
sentences live in `.agents/rules/quality-gates.md`, to read before touching the
toolchain, the tests, or a number a gate compares against. Two rules from it are
always in force:

- Ratchets only tighten. The mypy overrides list only empties, the coverage
  floor `fail_under` never falls and rises only by a deliberate commit, never
  automatically, and a module or test absent from a list is checked, not
  skipped.
- Dead code fails the gate on both sides: knip for the web, vulture for the
  Python server.

## Web platform guidance

When the `modern-web-guidance` skill is available, use its guides as a reference
for web platform APIs, browser support and fallbacks. They do not override this
repository's own decisions: DESIGN.md and the rules in this file take precedence
where they differ. Do not append the skill's `### Modern Web Guidance` section to
replies.

## Artifact placement

- Durable owner-private plans, research and acceptance records belong in the
  private document directory selected by repository-local `releasekit.privateRoot`
  when configured; otherwise use ignored `.private/`. Resolve that setting locally
  without copying its value into tracked files. Never include private location
  mappings, owner planning references or private diagnostics in public source,
  commits, PRs, release notes or artifacts. Raw evidence remains ignored.
- This repository's documentation: `docs/` here. Every document under `docs/`
  declares its lifecycle in frontmatter — `status: draft | adopted | superseded`.
  `tests/test_docs_lifecycle.py` refuses an orphan. `README.md` files describe a
  directory, and the guides in `docs/guides/` the product as it is now, rather
  than one piece of work, so both are exempt.
- The deep halves of `AGENTS.md`: `.agents/rules/`, one topic per file, each
  reached by a pointer in this file. They are instructions, not lifecycle
  documents, so they carry no frontmatter; a topic file nothing points to is
  dead and should be folded back or deleted.
- Public-facing files — `README.md`, `SERVICE.md`, `CONTRIBUTING.md`,
  `CHANGELOG.md`, `DESIGN.md`, the contracts in `docs/` — must stand alone. A
  reader of a fresh clone has no planning trail and no local overlay, so those
  files may not reference one.

## Response style

Lead with the practical result or exact blocker. Distinguish confirmed facts,
reasoned conclusions, and unverified hypotheses. Report validation precisely,
and give absolute paths in handoffs.
