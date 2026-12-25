# Contributing to Valkama

Thanks for looking. This is a tool one person built for their own development
loop and published because it might be useful to yours. Issues and pull requests
are welcome; replies are best-effort, not same-day.

## Before you write code

**Open an issue first for anything structural** — a new module, a schema change,
a new dependency, a change to how the MCP surface behaves. The architecture here
has a few hard rules (below) and it is cheaper to hear about them before you
write than in review.

**Small fixes need no ceremony.** A wrong string, a crash, a broken link — send
the pull request.

## Setting up

```bash
git clone <your fork>
cd valkama
pip install -r requirements-dev.txt     # the gate toolchain; the server needs none of it
py -3.14 -m venv .venv-semgrep         # Windows
.venv-semgrep/Scripts/python -m pip install -r requirements-semgrep.txt
python valkama.py serve                 # http://127.0.0.1:8642/
```

On Linux and macOS, use `python3.14` in place of `py -3.14` and
`.venv-semgrep/bin/python` in place of `.venv-semgrep/Scripts/python`.

The server requires Python 3.14 or newer. For UI or desktop changes, you also need
Node 22.22.2+ or 24.15+:

```bash
cd web     && npm ci
cd desktop && npm ci
```

[Building and development](docs/guides/development.md) shows how to run the web UI
and the desktop app from source and rebuild them.

## The gates

Run all of these once, from the repository root, on the head that is about to
go further: before you open a pull request, install the change or cut a release.
Run targeted checks while editing and verify the full task range before
handoff. GitHub CI runs the same pinned Python, web, and desktop gates on
Windows. Run them locally first.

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

The gates that take seconds or a few minutes come first, and the long ones start
at the history audit. If a quick gate fails, fix it before you start a long one:
the fix is another commit, which needs its own history audit. The web lines before
the audit and `npm run test:unit` are together what `npm test` runs in `web/`.

The toolchain is pinned in `requirements-dev.txt` and configured in
`pyproject.toml`. Do not loosen a pin to make a gate pass. semgrep is pinned in
`requirements-semgrep.txt` instead and lives in `.venv-semgrep`, an environment of
its own. This keeps its Click constraint separate from the other tools.
Build that environment on Python 3.14 and put its `Scripts` (or `bin`) directory
first on `PATH` when you run `semgrep`.

Semgrep allows 30 seconds per rule per file. A finding fails the gate
(`--error`), as does a warning such as a rule timing out (`--strict`).
If a scan times out, check the file and rule named in the warning before
rerunning it. Zero findings alone do not establish that the scan finished.

The history audit reads every commit and needs a clean tracked tree, so it runs
on the clean head before publication, not between commits. Before each commit,
`./.github/relkit.ps1 audit --staged` checks what is about to be committed.

An owner checkout additionally runs `./.github/relkit.ps1 protect install`
once and `./.github/relkit.ps1 audit --history --owner` before publication.

`tests/isolated.py` runs that list in one call, in a throwaway profile, so a run
cannot write test projects or a store into your own. Run it with the virtual
environment built from `requirements-dev.txt`, and give it a result directory
outside the tracked tree. Each `gates` run needs its own directory. If it already
contains `record.json`, choose a fresh `--out NEW` and check the two runs with
`python tests/run_record.py check NEW OLD`. `gates` refuses a tree with
uncommitted changes, untracked files among them, before the first step and
naming the files, since the record it leaves holds only for those changes:
commit first, or give `--allow-dirty`.

```powershell
# Every gate above; add --only quick, python or any step name for part of the list.
.venv/Scripts/python tests/isolated.py gates --out tmp/gates

# A server of this checkout on a free port. It returns once the server listens,
# and prints the address, the port and the process id.
.venv/Scripts/python tests/isolated.py serve --out tmp/serve

# The same with web/src as it is now, built outside the tracked web/dist.
.venv/Scripts/python tests/isolated.py serve --out tmp/serve --build

# The same, serving a read-only copy of the store you run on, or of SOURCE.
.venv/Scripts/python tests/isolated.py serve --out tmp/serve --store-copy [SOURCE]

# Stops the server with everything it started and removes the profile.
.venv/Scripts/python tests/isolated.py stop --out tmp/serve
```

The gates write one log per step under `logs/` and `gates.txt` in the result
directory; the exit code is non-zero if any step failed or none ran. When a quick
step fails, the other quick steps still run and the long ones do not start; the
summary names them as not run. `--keep-going` runs them all the same. The gates install
nothing: an npm step on a `node_modules` that is missing or differs from its
`package-lock.json` is refused rather than run, the refusal says where `npm ci` is
needed, and the exit code is non-zero then too. The commit subject step is refused
the same way in a directory with no Git history of its own. The server
writes to `logs/serve.log`. `serve` warns before it starts when `web/dist` may be
older than `web/src`; rebuild before you look at the interface it serves. A store copy holds your real data, so it goes with
the profile when the server stops or dies. It stays on disk while the server is
running, however long that is: run `stop` when you are done. Point a server or a script of
your own at such a copy too, never at the live store: a reader left open there keeps the
store's write-ahead log from starting over, and the log grows with every write. A copy of a store
Valkama 2.9 left is carried to this build's schema before the server starts, by the
commands of the migration itself run on the copy and your copied project registry:
`projects upgrade`, `projects map-items` and `migrate work-model`. Each writes its
log under `logs/`, and one that fails stops the start, naming its log.

Before handing off a task, run the [handoff checks](AGENTS.md#checks) on its
final commit. Use `BASE..HEAD` to include changes from every commit in the task.
Set `$base` to the last verified base revision and `$out` to the result
directory for the revision you are handing off. An intermediate commit used on
its own needs its own checks and record. The targeted step uses
`tests/affected.py` to select and run the Python modules reached by the range:

```powershell
# Record the targeted tests for the full task range.
.venv/Scripts/python tests/run_record.py run --out $out -- python tests/affected.py "${base}..HEAD"

# The same for the index or, with neither, the working tree; --why says
# why each module was picked, --list only names them.
.venv/Scripts/python tests/affected.py --staged --list --why
```

A test module is picked when it imports a changed module of `server/` or
`tests/`, directly or through other modules (the import graph `lint-imports`
checks), when it names a changed file outside that graph, such as a document,
a fixture or `valkama.py`, when the changed file is under a directory it reads
whole and declares in `READS_DIRECTORIES = ("docs",)`, or when it is one of the
modules that hold a whole surface of the server, which run on every change
under `server/`. The modules that take over a minute, `SLOW` in the script with
the reason for each, are left to the whole suite unless the range edits one: the
run names each it left out, and `--with-slow` runs them too. A test that reads
a directory of the repository whole declares it. `tests/test_affected_readers.py` fails one that does not, for the reads it
can see: a call of `rglob`, `glob`, `iterdir` or `walk` on a path, of
`os.walk`, `os.listdir` or `os.scandir`, or of `glob.glob` or `glob.iglob`, in
the module's own text, over a path built from `__file__` through names the
module binds at its top level or in the function around the call. It does not
see a path relative to the working directory, one kept on `self` in `setUp`, a
parameter's default or a function imported by name (`from os import walk`), so
declare such a read by hand. A change to
a central module reaches most of the suite, because the tests that import the
MCP or HTTP surface import nearly all of the server through it; a selection of
more than a quarter of the test modules runs under the machine's heavy-test
lock, as the gates' `unittest` step does. For a change
under `web/` the script prints the `npx vitest related` command to run from
`web/` and runs no node itself. It picks no browser spec: those are chosen by
the route, fixture or page helper they rely on, not by import. Run the full
gate list above once on the head that goes to a pull request, an install or
a release.

For an Analytics or task-graph handoff, the browser pilot suggests specs for
the changed areas and for test files that name a changed helper. Review the
shared or unmatched paths in the comments and add relevant specs before
running the list. Clipboard specs need their existing opt-in. The server
project uses a separate run. Integration still takes its browser selection
from the record chain.

```powershell
.venv/Scripts/python -m tests.browser_handoff "${base}..HEAD" |
  Set-Content -Encoding utf8 tmp/browser-handoff.txt
Get-Content tmp/browser-handoff.txt
npm --prefix web run test:browser:allowed -- --specs=../tmp/browser-handoff.txt --list
```

The last command shows what would run. Use the reviewed list with the recorded
browser command from `web/` when it is ready to run.

## Rules that will send a pull request back

These are not style preferences. Each one is here because breaking it cost
something once.

1. **The server imports nothing outside the Python standard library.** Your
   agent client launches it with whatever `python` it finds and no virtualenv,
   so a new runtime dependency is a control surface that silently fails to
   appear.
   Development tools are fine; runtime imports are not.

2. **Imports run one way.** A surface (`cli`, `http_surface`, `mcp_surface`) may
   import a domain module. A domain module may never import a surface, and no
   surface imports another. `cli` is the one exception by construction, since
   choosing between the other two is what it is for. `lint-imports` enforces
   this.

3. **Rebuild and commit `web/dist` whenever you change `web/src`.** The built UI
   is committed on purpose, so a fresh clone serves the UI with no build step.
   A source change without its rebuild ships an interface that does not match
   the code.

4. **Ratchets only tighten.** The mypy overrides list only empties, the coverage
   floor never falls and rises only by a deliberate commit, never automatically.
   A module absent from a list is checked, not skipped.

5. **`store.STORE_SCHEMA_VERSION` goes up by one in the same commit that changes
   the store's declaration or what an existing row means.** A build opens a store
   only at its own number, so one number names one declaration: this is what
   makes a build refuse a store of another declaration instead of misreading it.
   `tests/test_store_schema_pin.py` fails a declaration change without the raise.

6. **Supported external MCP handshake and tool schemas stay compatible.**
   Before changing either, read [ADR 0014](docs/decisions/0014-work-model-breaks-the-planning-schemas.md)
   for the sole exception and its scope in Valkama 3.0. Consult the
   [connection contract](docs/connection-contract.md) for how clients connect.
   Existing local data instead crosses a model change through a verified
   backup, one forward-only migration, and a tested restore path. The runtime
   keeps one schema; it does not keep parallel readers or writers. Somebody's
   Planning history is in that SQLite file.

7. **No utility CSS framework.** The web app is semantic tokens plus named
   classes, laid out in Feature-Sliced Design layers. `npm run lint` rejects a
   layering breach and a utility framework reappearing.
   [`DESIGN.md`](DESIGN.md) is the authority for anything visual.

8. **Never test a schema or data change against a live Planning store.** Use a
   throwaway store or a copy. This code can destroy work somebody is using.

## Commits

Conventional Commits, Angular type set, and the set is closed:

```
build  chore  ci  docs  feat  fix  perf  refactor  revert  style  test
```

An optional lowercase scope, and `!` for a breaking change:

```
fix(web): stop the drawer from swallowing the escape key
refactor(server)!: name the module platform and publish the contract as valkama
```

`python tests/commit_subjects.py` holds every commit reachable from `HEAD` to
this, a merge commit included, so Git's default `Merge branch …` subject fails it.
Run it once with `--install-hook` and Git refuses such a subject before the
commit exists, and a commit whose web files Prettier or Stylelint would change.

Write the subject as what the commit does, not what you did. The body is where
the reasoning goes, and reasoning is welcome — the history here is meant to be
readable years later.

## Where things go

| You are adding | It goes in |
| --- | --- |
| server logic | `server/`, as a domain module or on a surface |
| a test | `tests/`, mirroring the module it exercises |
| UI | `web/src/`, in the right Feature-Sliced layer |
| the desktop window | `desktop/` |
| anything that exists only because the host is Windows | `windows/` |
| a product contract | `docs/`, with `status:` frontmatter |
| a guide to using the product | `docs/guides/`, without frontmatter |

A new file at the top level needs an argument for why it belongs to none of
those. `tests/test_docs_lifecycle.py` refuses a document under `docs/`, outside
`docs/guides/`, without its frontmatter.

## Releasing

Release Kit runs the build in `.github/relkit.pin` through the PowerShell
wrapper. Its `[release]` settings in `relkit.toml` select `windows/release.py
check`, `build` and `smoke`. Activate the project's virtual environment before
running Release Kit so it finds the pinned Python dependencies through PATH.

```powershell
uv venv .venv --python 3.15              # or: python -m venv .venv
uv pip install --python .venv/Scripts/python.exe -r requirements-dev.txt
uv venv .venv-semgrep --python 3.14
uv pip install --python .venv-semgrep/Scripts/python.exe -r requirements-semgrep.txt
. ./.venv/Scripts/Activate.ps1
python windows/release.py scope
./.github/relkit.ps1 release prepare <version>
```

`scope` checks that no open bug is bound to the version in `VERSION`. A bug is
bound to a release by the label `valkama-<version>`, such as `valkama-2.4.1`, or
by standing, at any depth, under an open goal or stage that carries that label.
Tasks and improvements are not counted. While a bug is bound, `scope` exits
non-zero and names each one by reference and title. Fix and close it, or move it
to a later version by changing its label to that version's, such as
`valkama-2.4.2`. A bug under such a goal or stage moves the same way: give it
the later version's label. `scope` asks the installed Valkama
(`valkama released --before-prepare`), in the planning space the project registry
binds this checkout's project to. It also refuses, naming what is missing, when
there is no installed Valkama, no planning store, no project registered at the
checkout or no space that project is bound to. `check` runs `scope` as its first
stage, so `prepare` stops on a bound bug within seconds rather than after the
suite.

Outside Windows the interpreter is `.venv/bin/python`. `check` runs every
Python tool from that interpreter's environment — as `python -m <tool>`, or as
the console script in its own `Scripts` (or `bin`) directory, which it also puts
first on `PATH` for each stage — and never a same-named tool found elsewhere on
`PATH`. Before the first stage it verifies that every package
`requirements-dev.txt` pins is installed there at that version, and that the
semgrep `requirements-semgrep.txt` pins is installed in `.venv-semgrep`, which is
where it runs semgrep from, with that environment's scripts first on `PATH`; it refuses at
once, naming the interpreter, each missing or mismatched package and what to
run, when one is not. It then runs `npm ci` for `web` and `desktop`, so it verifies
what the lockfiles pin and needs the network or an npm cache. It installs into a
temporary copy of the sources and runs every npm stage there, never in the checkout:
`npm ci` empties the tree it installs into, and other worktrees may link their
`node_modules` to the checkout's. The checkout's own `node_modules` is left as it is.
Its stages are the gates `python tests/isolated.py gates` runs, from the one list
`STAGES` in `windows/release.py`, less the commit-subject check, the history
audit and the coverage margin, which only `gates` runs, and with `scope`, the
installs and the price comparison first. The coverage margin is not part of a
release: it compares the measured total with the floor in the integrator's gates
and in CI. `scope` is `check`'s alone, since the gates have no planning
store. The unittest suite runs through `tests/parallel.py`, several
modules at once, in a throwaway profile. A stage that finds no room at the
machine's heavy-process gate waits for it, even in an agent's session, where the
gate would otherwise refuse at once: `check` sets `HEAVY_GATE_WAIT=1` for its
stages before the first one, unless the caller set `HEAVY_GATE_WAIT=0`.
`build` needs npm and no Python tool, and `smoke` runs the
server, which needs only the standard library. The web build that `check` runs
in the copy replaces `web/dist` in the checkout; commit it only when `web/src`
changed. What runs before `prepare`, and how the prepared candidate is
published, is in [From candidate to publication](#from-candidate-to-publication).

### The changelog entry

The release publishes the entry `CHANGELOG.md` holds for its version, as it was
committed, and refuses a version that has none. The changelog keeps Release Kit's
`conventional-changelog` profile, which `[changelog]` in `relkit.toml` declares.
Write and commit the entry before `release prepare`. Release Kit composes it from
the history since the previous release:

```powershell
./.github/relkit.ps1 notes v<next> --draft --from-tag v<prev> --write
```

`--write` inserts the entry into `CHANGELOG.md` above the previous release's and
refuses when `v<next>` already has one. `relkit.toml` sets
`units = "first-parent"`, so the entry has one line per commit on `main`'s
first-parent line: a merge stands for its whole branch and its subject is the
line, and a commit made straight on `main` is a line of its own. Lines come from
`feat`, `fix`, `perf` and `revert` subjects and from breaking changes, each linked
to its commit. That is why a change users see reaches `main` through a merge
whose subject is written for them, `feat(analytics): one scroll for the whole
page`, while a merge with nothing for users keeps `chore: merge <branch> into
main`.

The draft also prints, after `review:`, the releasable commits that reached
`main` only behind a merge with a `chore` subject, grouped by that merge, and the
breaking commits behind a merge the entry lists without marking it breaking. For
each, decide whether a user of `v<prev>` sees it, and if so, say it in the entry.
When every releasable commit is behind such merges, the draft fails and gives the
same list. A draft downloads Release Kit's pinned git-cliff when its cache lacks
it, so the first one on a machine needs the network. Then edit the entry for the
people who use the release:

- Keep only what a user of `v<prev>` sees changed. Drop a fix of something that
  first appeared in the same release, and merge the lines of one feature into one
  line that keeps their commit links.
- Carry over what `[Unreleased]` already says and drop the draft's line for each commit
  linked there. The draft reads only the subjects, so a removal committed as `feat` comes
  under Features again beside its own line under Breaking Changes.
- Write each line for that user rather than for the reviewer of the commit, and
  keep every removal, migration, breaking change, security or data-safety fix and
  changed default.
- Open the entry with a few lines under `### Highlights`. Put what breaks for a
  user under `### Breaking Changes` with what to do about it: a store schema that
  older builds refuse, its recovery point and the way back belong there or in the
  highlights.
- Set the heading's date to the release's own. An entry runs to tens of lines,
  not hundreds.

Then read the entry back as the release will:

```powershell
./.github/relkit.ps1 notes v<next>
```

It prints the entry, or refuses it naming the line and the rule it breaks: the
heading compares `v<prev>` with `v<next>`, and every line under Features, Bug
Fixes and Performance Improvements carries a commit link on its first line, its
label the start of the hash. `release prepare` then refuses a link to a commit
outside the release.

Until its version is tagged, `tests/test_changelog_entry.py` holds the entry, and
`[Unreleased]`, to two more rules. A line written by hand is at most 90 characters;
a heading, a table row, a lone link and a line the draft wrote are exempt. Every
`feat`, `perf` and breaking commit on the first-parent line since `v<prev>` keeps
its link, unless a revert in the same range names it. A dropped `fix` needs none.

### From candidate to publication

The candidate is the commit a release is cut from. It is `main`'s head, because
`release prepare` refuses a commit that the `branch` of `relkit.toml` does not
point to. Its `VERSION`, `desktop/package.json` and `desktop/package-lock.json`
name the version, which `build` refuses otherwise, and its changelog entry is
committed. Keep `main` at the candidate until the release is published:
`prepare`, `plan` and `run` refuse a candidate `main` no longer points to, and
a new candidate goes through the whole order again, since what a stage proved
on one commit does not count for another.

`prepare` runs `check`, whose suites take most of its time, first, and the
publication audits, `build` and `smoke` after it, so a defect in one of those
would surface only once the whole suite has passed. The cheap stages therefore
run first, by the same commands, and `prepare` runs as soon as they pass:

1. `scope`, as above.
2. The quick gates, with the commit-subject check that `check` leaves to the
   gates. The web and desktop ones need their `npm ci` first:

   ```powershell
   .venv/Scripts/python tests/isolated.py gates --out tmp/release-static --only quick
   ```

3. The two audits `prepare` runs after `check`, of the tree and of the
   history, which needs a clean tracked tree. An owner checkout adds `--owner`
   to both:

   ```powershell
   ./.github/relkit.ps1 audit
   ./.github/relkit.ps1 audit --history
   ```

4. `build` and `smoke` as `[release]` in `relkit.toml` declares them, run the
   way `prepare` runs them:

   ```powershell
   .venv/Scripts/python windows/release.py build-smoke
   ```

   Start in a clean checkout with its own `.git` directory. The pinned Release
   Kit runs `release rehearse` on `HEAD`, or on the trusted revision you name
   with `--commit <rev>`. The version, build and smoke commands come from that
   commit. On Windows, `{python}` is the interpreter running this script.
   The commands run in a fresh copy without `.git`. If a command fails, look
   for `rehearsal.log` and retained outputs under `.git/relkit/tmp/`. When a
   path is too long for the installer compiler, the desktop build uses a short
   temporary directory and removes it even on failure.
   An existing tag is fine for this check. Publication still requires a full
   `release prepare`.
5. An upgrade rehearsal, for a release that changes the store's schema: its
   migration and the way back run on a copy of a real store, in a home that
   `tests/isolated.py profile --out DIR --store-copy [SOURCE]` makes, before
   the long suites or beside them, so that what it finds does not void suites
   that have already passed.
6. `release prepare <version>`, which runs the stages as publication runs
   them: `check` with Release Kit's interpreter and its npm stages in a copy of
   the sources without `.git`, the audits, and `build` and `smoke` in a
   snapshot of the commit. It records the files it built. That is why the
   publication stages are not copied into a gate of their own: a copy is a
   second list of stages, and it runs in another environment.
7. The whole browser suite, which `check` does not run, once on the candidate:
   `npm run test:browser:allowed` in `web/`, under `tests/run_record.py run`,
   which the runner requires of it.

Activate the same virtual environment in the shell that will publish:

```powershell
. ./.venv/Scripts/Activate.ps1
./.github/relkit.ps1 release plan <version>
./.github/relkit.ps1 release run <version> --publish --plan-hash <hash>
```

`plan` prints the plan, binds the prepared candidate to it and prints its
fingerprint after `Plan SHA-256:`; `run` with that fingerprint publishes that
candidate. Before it tags, `run` goes through `check` and the audits again. A
stage that passed counts, and does not run, while everything it read is
unchanged. For `check` that is the commit and what `[release.reuse]` in
`relkit.toml` declares: tool versions, installed packages, variables, semgrep's
rule sets, the answers of `scope` and `prices`. The output says which stages
counted, or what changed. `run` then pushes, publishes the files `prepare` built
and verifies the publication. After an interruption, `release status <version>`
shows what was saved and `release resume <version> --publish` continues.

## Reporting a bug

Include what you ran, what happened, and what you expected. For anything
involving the MCP surface, say which client and which of its versions —
handshake behaviour differs between them, and that is usually the answer. See
[`docs/connection-contract.md`](docs/connection-contract.md).

For a security issue, please open a private security advisory on the repository
rather than a public issue.

## License

By contributing you agree that your contribution is licensed under the
[Apache License 2.0 with the Commons Clause License Condition v1.0](LICENSE), the
same as the rest of the project.
