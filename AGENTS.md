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
- `DESIGN.md` is over 400 KB: find the passage by its component, token or
  `**Label:**` and read that passage; read a whole section of it only when your
  change is to that section's rules.
- `server/skill/valkama` is the skill clients install to work the planning
  tools. A change to what a planning tool does updates it in the same change;
  `tests/test_skill_content.py` checks only that the tools it names exist, and
  `tests/test_planning_retired_words.py` that it names no retired word.
- Preserve supported external MCP handshake and tool schemas. Read
  [ADR 0014](docs/decisions/0014-work-model-breaks-the-planning-schemas.md) before changing
  either. The exception for Valkama 3.0 is closed. A separate exception at
  schema 35 retires only the discussion status fields, calls and notices
  [listed in the contract](docs/connection-contract.md#threads). Neither
  exception changes the handshake. Preserve existing local data through a verified
  backup, one forward-only migration, and a tested restore path. A migrated
  store has one runtime schema: never add a dual-read, dual-write, alias, or
  compatibility data layer.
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
- A new kind of condition, on a watch or on work put off, does not raise the store's
  schema: it is one entry of `planning.conditions.KINDS` with its words and its test, and
  a row keeps the kind's name and its parameters as JSON. A `CHECK` that lists kinds or
  actions, or a column for one kind's field, would bring the raise back.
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
`sessions`, `session_open`, `federation`, `refs`, `git_commits`, `landed`, `landed_lines`, `landed_known`, `released`, `documents`, `runner`, `processes`,
`git_worktrees`, `static_assets`, `watchers`, `shared_reads`, `app_shell`, `ui_state`, plus the
`planning/`, `executions/`, `platform/`, `store_identity/`, `memory/`,
`projects/`, `alerts/`, `ops/` and `telemetry/` subpackages. The four
surfaces own no domain rule: `mcp_surface`, `mcp_front`, `http_surface` and
`cli`. `on_demand` holds the port before `http_surface` is loaded, and imports
only the standard library until a connection needs the server, or until the port is
its own under `--collect`, which loads the server at login.

`store` keeps what only it can own — the schema, the ratchet, the store's own
path, and the order a store is brought up in, read top to bottom in `connect()`.
The mechanics each step needs sit beside it: `store_adoption` moves a directory
an earlier generation wrote, `store_backups` makes and verifies the recovery
point, `store_lock` serializes the processes doing any of it, `store_rename` carries a
store off the former product name, and `store_steps` runs a migration as named
steps and postconditions in one transaction and reports each with its time. Those
five take what they need as arguments, because a second answer to "where is the store" is the failure the
one configuration resolution exists to end. `snapshot_readings` reads a recovery point
whole for the doctor and keeps when it did.

`planning/` owns spaces, workflows, items and links. Keep the dependency one
way. `planning/service.py` writes, and `planning/read_model.py` shapes the
result. All views project the same read model without a second fetch.
`planning/service.py` and `executions/` replaced `board.py` and `launches.py`.
The shared projection replaced `graph.py`.

Read through `service._row_for_write` under the write lock so a concurrent
merge cannot lose a step. Compare a caller's revision only if supplied.
Always pass the row to `service._write`. Its single UPDATE uses the row's
revision in the `WHERE` clause to guard against a read outside the lock.
`tests/test_planning_concurrency.py` verifies both guards with two connections.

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
needs `valkama migrate work-model` once, run with its servers stopped (`--stop-servers`); it takes
the verified recovery point `pre3.0` first. A store Valkama 3.0 left needs
`valkama migrate 3.1` the same way, after the recovery point `pre3.1`. Stores at
schema 30, 33, 34, 35 or 36 need `valkama migrate 3.2` after `pre3.2`. A raise after 3.1.0
appends its step to `store.LINE_3_2_STEPS`, which `migrate 3.2` and both earlier commands take.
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
`server/platform/modules.py` declares the modules, so adding one is a code
change and nothing at runtime turns one on or off. `GET /api/modules` and the
MCP tool `list_platform_modules` answer from that list without reading the
store. Analytics holds the id of a retired flow-metrics module, and only the id
came back: the flow metrics with their portfolio and compare read models, and the
Improvements, Skills management and Sessions monitoring screens, must not return
to the list. `tests/test_work_focus_migration.py` holds the new declarations, Analytics's,
Agent decisions' and Volumes', to none of the old one's read models, events, actions or
capability. Removing those screens does not remove session identity, work-item history, execution links or
installed client skills and settings.

External adapters live under `~/.valkama/adapters/`. Each has a four-field
manifest per `platform/adapter_contract.py` and an owner-supplied transport.
The extension registry for services, connections, assignments, grants, actions,
packages and relations is retired. Schema 9 removed its tables, the module
rows (`platform_modules`), their audit (`platform_registry_audit`) and
`integration_settings`. Never recreate or read those tables. Keep schema 8
definitions frozen in `platform/migrations.py` and the historical validators
in `platform/legacy_records.py`. No supported store reaches those migrations.
Refuse stores older than Valkama 2.9 without changing them. Tell the owner
"open it with Valkama 2.9 first" so 2.9 upgrades them to its schema.

Verify renames in the running product, including the tray script location
and desktop launcher install path. Both have failed silently after a rename.

Resolve all public settings only in `server/ops/configuration.py`. Use the
environment, then `~/.valkama/config.json`, then the caller's default. Expand
`${VAR}` and `${VAR:-default}` as in Claude Code's `.mcp.json`. Keep unresolved
text and report the failure. Each module owns its defaults. Keep the store
path out of modules the store imports.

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
  chains. `npm run lint` fails a breach and a runtime import cycle.
- Styling is one system — semantic tokens plus named classes; there is no
  utility framework, and `npm run lint` rejects one reappearing.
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
  stage → `./.github/relkit.ps1 audit --staged` → inspect → commit step.
  The staged audit takes seconds and stops a secret, or a home path in a
  fixture, before a commit carries it into history. Never hand off task-owned
  staged changes, and preserve any pre-existing staged state. Push only when the
  user explicitly requests it.

## Checks

| Level | Who, when | Runs | Covers |
|---|---|---|---|
| `edit` | the author, while editing | a unittest module or subpackage by name; Vitest files through `npm run test:unit:files -- <file> ...` in `web/` and one browser spec, as `.agents/rules/quality-gates.md` says | the code being changed |
| `handoff` | every worker, before handing off the task | the route under `handoff` below | the task's cumulative changes |
| `integration` | whoever integrates, once, on the integrated head | the steps of the list below and the browser suite that the record chain names as touched | the whole suite and every gate |
| `release` | the release session | `./.github/relkit.ps1 release prepare <version>`, in the order `CONTRIBUTING.md` gives in "From candidate to publication" | the release candidate |

A worker is the session or subagent doing one task in its own branch or
worktree. A session that carries a change alone runs `handoff` before
reporting the task complete and `integration` once before the head goes
further to an install, a push or a release.

Documents are `.agents/rules/` and `CLAUDE.md`. A change to documents alone
runs the commit step's `./.github/relkit.ps1 audit --staged` and, at
`handoff`, `python tests/commit_subjects.py` and `typos`, and no tests. A file a
test reads is not a document, and its change runs `handoff` as code does:
`AGENTS.md` (`tests/test_isolated.py`, `tests/test_commit_subjects.py`), every
`*.md` under `docs/`, `README.md`, `SERVICE.md`, `CONTRIBUTING.md`,
`CHANGELOG.md` and `DESIGN.md` (`tests/test_docs_lifecycle.py` and the modules
`python tests/affected.py BASE..HEAD --list --why` names; `DESIGN.md` is read
in `web/` too).

Before the first recorded integration step, the integrator prepares the web
bundle on the integrated head. If a build input changed, follow the preparation
and clean-tree checks in `.agents/rules/quality-gates.md` first. Start the
record on the resulting commit, including any `build(web)` commit. The build
in the list below verifies that the committed bundle is reproducible.

- The `integration` list. For Valkama changes run:

```powershell
python -m ruff check .
python -m ruff format --check .
python tests/commit_subjects.py
typos
lint-imports --cache-dir .cache/import-linter
vulture server tests valkama.py vulture_whitelist.py --min-confidence 60
mypy
cd desktop
npm test
cd ../web
npm run check:tokens
npm run lint:dup
npm run lint:dead
npm run check:ui-system
npm run typecheck
npm run lint
cd ..
semgrep scan --config p/python --config p/security-audit --metrics off --error --strict --timeout 30 server valkama.py
./.github/relkit.ps1 audit --history
python tests/parallel.py --coverage
python -m coverage report
python windows/release.py coverage-margin
cd web
npm run test:unit
npm run build
```

The quick gates come first and the long ones start at the history audit. When a
quick one fails, fix it before you start a long one: the fix is a commit, and a
commit needs a history audit of its own. The web lines before the audit and
`npm run test:unit` are what `npm test` runs in `web/`.

`tests/parallel.py` runs every test module in a process of its own, several at
once, and sums their results into one unittest verdict. The same suite in one
process is still `python -m coverage run -m unittest discover -s . -p "test_*.py"`.

The history step reads every commit and refuses a tracked tree with uncommitted
changes, so it is not a step between commits: it runs on the clean head before
that head is published, in the integrator's run and before a push or a
release. Between commits,
`./.github/relkit.ps1 audit --staged` in the commit step above checks what
is about to be committed.

On the owner workstation, install the private-value gate only when the user
explicitly authorizes that hook mutation and its rollback:
`./.github/relkit.ps1 protect install`. Before the first push, verify with
`./.github/relkit.ps1 audit --history --owner`.

- At `handoff`, every worker checks the cumulative range `BASE..HEAD` before
  handing off the task. `BASE` is the last verified base for that task. An
  intermediate commit handed off or used on its own needs its own checks and
  record for that revision. Use `python tests/run_record.py run` for each
  step in a result directory of that revision's own. Cite its records in the
  report. Run the targeted tests reached by the range,
  `python tests/commit_subjects.py` and
  `typos`, the last as `python tests/run_record.py run --out DIR -- typos` so
  the record holds a step named `typos`. When the range touches `web/`, also run
  `npm run lint`, `npm run typecheck`, `npm run check:ui-system` and
  `npm run lint:dead` there. After the first recorded step run the integrator's
  `check` with `--handoff BASE`, as below: it names every step the range still
  needs, `mypy` and the related Vitest files among them. An export the change
  leaves unused only fails the whole `npm test`. Reuse an earlier step while its inputs are still valid:
  `python tests/run_record.py check NEW OLD ... --require typos` takes the
  records as a chain, the newest made at the tree as it is now, and names each
  step of an earlier one a change since touched, with the path; that step goes
  into the new record. The worker does not run the whole browser suite or the
  history audit, with one exception: a change of `web/index.html`,
  `web/src/app/styles/`, `web/src/shared/lib/shellLayout.ts` or
  `desktop/startup_page.js` reaches nearly every spec, so `check --handoff`
  asks for all of them, run from the list `--specs-out` writes. The targeted
  tests, `python tests/affected.py BASE..HEAD`, leave the test modules that take over a minute, which `SLOW` in that script
  declares with the reason for each, to `integration` unless the range edits
  one; the run names each it left out, and `--with-slow` runs them too. A
  record without them stands for none of them, so at `integration` the chain
  names the whole-suite step they touch and that step runs them. How a worker
  picks the targeted tests, and what a targeted run misses, is in
  `.agents/rules/quality-gates.md` under "Between commits in a parallel
  worktree": read it before the first commit in a worktree.
- At `integration`, the integrator accepts a worker's branch only on the
  records its report cites, checked in that worktree with that worktree's `python tests/run_record.py
  check DIR [DIR ...] --tree <the worktree> --require typos --handoff BASE`.
  Supply the task's last verified base independently. Require exit 0 for
  the clean branch head. The check compares commands, working directories and
  covered modules with the cumulative diff, including `mypy` for code and the
  related Vitest files printed by `affected.py`. Keep its log even for an
  empty selection. A touched step needs untouched coverage in the chain.
  Exit 1 names failed steps; `.agents/rules/quality-gates.md` says how `on-base` and
  `withdraw` settle one that fails on BASE too or a mistyped command. Exit 3 means
  the evidence is insufficient.
  After a merge, the branch's records count on the merged
  head the same way, beside a record made there. On the integrated head the
  integrator runs, under `tests/run_record.py run`, each step that
  `python tests/run_record.py check --specs-out FILE` over that head's record
  and those of the branch and of main's head names as touched, and of the
  browser suite what FILE names, as `.agents/rules/quality-gates.md` says.
  Browser runs may go at once, in one checkout or several: each takes ports of
  its own and the gate counts their cores.
  The runner, `npm test` and the whole `unittest` suite go through the
  machine's heavy-process gate, with the kinds `.heavy-gate.toml` declares: in
  an agent's session a run that finds no room exits 75, and
  `HEAVY_GATE_WAIT=1` makes it wait. Both `tests/isolated.py gates` and
  `windows/release.py check` wait by default unless you set `HEAVY_GATE_WAIT=0`.
  A defect that depends on a neighbouring worktree shows up only at this run.
- When the work is split across parallel worktrees of this repository, each
  worktree is made with `python tests/worktree.py add`, which links its
  `web` and `desktop` `node_modules` to the main checkout's where the lockfile
  is the same byte for byte. It also links each missing Python environment
  (`.venv`, `.venv-semgrep`) whose requirements file matches byte for byte.
  Before changing pins, remove only that link and build a private environment.
  Remove the worktree with `python tests/worktree.py remove`, which takes
  the links out first and moves the records a chain for main's head can rest on,
  those of the merged branch's earlier commits among them, into the main checkout's
  `tmp/records/`, where each stays 14 days. It refuses while `tmp/` holds
  other files: open tasks may name them by the path inside the worktree. Move
  what is needed, then add `--discard-tmp`. `npm ci` runs only in a package
  with no link: through one it empties the modules of every checkout sharing
  them. The runners refuse a worktree with a copy where a link was due.

How to run a browser spec, a probe or the whole suite, and the specs the
runner leaves out, is in
`.agents/rules/quality-gates.md`: read it before the first browser run.

What a web test may select a set by, and what lets its check fail, is in
`.agents/rules/web-tests.md`: read it before writing or changing a test under
`web/tests`.

`npm run build` is mandatory, and it is not the last step. The managed listener on
port 8642 serves the release `launcher install` pinned, a copy of one commit, and
never this checkout's `web/dist`. So a browser check there after a build or a plain
restart inspects the bundle of the earlier release, and a green screenshot means
nothing. To look at a bundle before it is installed, use `tests/isolated.py serve
--build`. For live verification and handoff:

1. Prove with `launcher listener status` that the listener is the Valkama-managed
   process in scope (`managed`). If ownership cannot be proved, do not stop it and
   report live acceptance blocked.
2. Commit the build and run `python valkama.py launcher install --revision <commit>`.
   It pins that commit and itself replaces an on-demand listener with one of the new
   release, so the install and the restart are one step and one permission to ask for.
   Do not run `launcher listener stop` after it: that stops the new listener and
   leaves the port free. `on_demand_listener` in the answer says what happened.
3. If autostart is on and the port is free after the install, start the listener with
   the `command` that `launcher autostart status` prints. The install leaves a plain
   `serve` as it was: that one you do restart.

A listener left on an earlier release is not a cosmetic loss: the tray compares
runtime identities and answers a click with an offer to restart. When anything under `desktop/` changed, run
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
