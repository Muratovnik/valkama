# Quality gates: composition, ratchets, and the traps that earned their sentences

Routed from `AGENTS.md`. Read this before touching the toolchain, the test
suite, or any number a gate compares against. The gate command list itself
stays in `AGENTS.md`; this file is why each gate exists and how it bites.

`npm test` runs Prettier, Stylelint, oxlint, ESLint, vue-tsc, the UI-system
guard, knip and jscpd before the suites; `npm run format` applies the two
formatters. Prettier checks `web/` only, so the root `DESIGN.md` is outside
the format check, and `web/.prettierignore` names it. `npm run test:browser`
adds the axe pass over the harness surfaces,
and `desktop`'s own `npm test` asserts the renderer options and the packaged
fuse set as text, because configuration is what silently reverts.

The browser suite starts its own servers. Every run, through
`npm run test:browser:allowed` or `npx playwright test`, takes a free pair of loopback
ports from 4174 up unless `VALKAMA_BROWSER_PORT` names the harness port, whose next
port the app takes. Runs can therefore go at once, also in one checkout.
The app builds into the checkout's ignored `web/test-results/browser-bundles`.
It reuses a bundle when the build inputs match and the output passes verification.
`npm run test:browser:allowed` builds before it asks the gate for room, so a run
waiting for its turn, or repeated after exit 75, already has its bundle. It tests the
sources as they are when it starts: a change made during the wait is built and
tested. To keep editing `web/src` while a run waits, use `browser-at` below.
`web/test-results/<port>/app.txt` records the verified bundle for this run. Traces
go into `web/test-results/<port>/results`. Playwright empties `results` when the
next run on its port starts and
writes an attachment given as a body nowhere, so the suite's `test` copies what
each test wrote into its output directory and every body attachment into
`web/test-results/<port>/shots/<run>/`, named `<spec>__<name>`. As a run ends, the
trace, the shot and the `error-context.md` of each failed test go there too, up to
100 MB a run, named by the test's directory in `results`: open one with
`npx playwright show-trace <file>`. The ten newest
runs of a port keep theirs, the next run removes older ones, and with them the whole
directory of a port no run took for 14 days; a run's end says where its files are. A killed run leaves its failures in `results` alone. A shot taken
only when `VALKAMA_SHOT_DIR` names a folder goes there by `requestedShot`, under
the same `<spec>__` prefix. The `server-` specs, run with `VALKAMA_BROWSER_STORE`,
take the same kept bundle: `tests/bundle_server.py` starts the Python server over it.
Each command below runs in `web/`:

- Chosen Vitest files: `npm run test:unit:files -- <file> ...`, or from the
  repository root `npm --prefix web run test:unit:files -- tests/<file> ...`,
  never `npx vitest run` handed the list. Vitest given no file runs the whole
  suite, so a list that came out empty, such as a search that matched nothing,
  starts it; the entry refuses an empty or blank list before Vitest starts,
  runs each name as the one file it names, a path from `web/` or from the
  directory the command started in, and takes no lease at the heavy-process
  gate, as a targeted run. A list too long for a Windows command line goes in a file, one
  name a line: `--files=<file>`; with `--related` it runs what `vitest related` would for
  the names, the form `tests/affected.py` prints for a wide change. `npm --prefix web exec` runs in the directory it is
  called from, so Vitest finds no `vitest.config.ts` there.
- One spec, under a lease at the heavy-process gate (below):
  `python ../tests/heavy_gate.py run --kind browser-targeted --want 4 -- npx playwright test <file> '--workers={k}'`.
  A name is a prefix, so give the whole file name when it begins another. The tests of the named specs that
  bound a time (`web/tests/browser/timedChecks.ts`) run after the rest, alone. A run
  that names no spec, one with only `--grep` included, takes every such test of the suite.
- A probe spec kept outside the suite, such as in a worktree's ignored
  `tmp/<name>/`: `VALKAMA_BROWSER_PROBES=<its directory> python ../tests/heavy_gate.py run --kind browser-targeted --want 4 --
  npx playwright test --config tests/browser/probe.config.ts '--workers={k}'`. Name the file
  `ui-<name>.spec.mts` or `production-<name>.spec.mts` for the project it runs
  in. Both run in `en-US`: a probe that reads the Russian interface sets
  `test.use({ locale: 'ru-RU' })`. It imports `expect` and the types from
  `@playwright/test` and the app through `@/` as a spec does, and the suite's
  own `test` and helpers by a path relative to itself, such as
  `../../web/tests/browser/test.ts` from `tmp/<name>/`, so it needs no
  configuration and no `package.json` of its own.
  The `.mts` is what makes it an ES module, as every module of the suite is: a
  `.spec.ts` there is a CommonJS script, and its first import of a suite module
  the run has already loaded, through the configuration or the global setup,
  fails. `web/tests/probeConfig.test.ts` lists such a probe through the
  configuration.
- Browser specs and probes have a 10-second limit per Playwright action.
  An action that deliberately waits longer sets its own `timeout`.
- To check that committed browser specs detect a defect on a baseline, run
  `python tests/isolated.py browser-at --revision REV --specs FILE --out tmp/NAME`.
  It runs the current commit's tests with the baseline's app and removes its
  disposable checkout after the run. The output holds both revisions and the browser log.
- The whole suite, or a batch of it: `npm run test:browser:allowed`, never
  Playwright handed a list of names. Playwright given no spec runs every spec
  its configuration selects, and the list of the whole suite does not fit a
  Windows command line; the
  runner writes the list to a file Playwright reads, refuses an empty list or a
  missing list file before Playwright starts, and an option npm kept to itself
  because the `--` before it was lost, and ends with each project's count
  and the total, to compare with what the run was meant to select. `--list`
  shows the selection without running it; `--specs=<file>` runs the specs a file
  names, one a line, each by its file name, that name without `.spec.ts` or its
  path (`production-list.spec.ts`, `production-list`,
  `tests/browser/production-list.spec.ts`). Outside `tests/run_record.py run`,
  which names its record in `VALKAMA_RUN_RECORD`, it refuses more than 10 specs
  but `--list`: only a record carries the run onto later commits.

For the Analytics and Work measurements of panel and table room, clipping,
hover reach and stability, and the Work board's signs, run this selection from
`web/`:

```powershell
npm run test:browser:allowed -- --specs=../.agents/observable-ui.specs
```

The runner refuses missing files and reports collected and executed tests.
`--list` is a collection check. Use the run report and the measurement
attachments to confirm the intended state was exercised.

The specs that use the system clipboard are named in
`web/tests/browser/clipboardSpecs.ts`, and they run only when asked for: with
`VALKAMA_BROWSER_CLIPBOARD=1` or through the runner's `--with-clipboard=<spec name>`,
or `--with-clipboard=all` for every one of them. Each holds only tests that are
granted the clipboard and read back what a page put there, split off from the
spec beside it as `<spec>-clipboard.spec.ts`.
`web/playwright.config.ts` reads that list and selects none of them without the
variable — not in a bare run, not when one is named, not under `--list` — and
the runner sets it when `--with-clipboard` names one and removes it otherwise.
Every other spec runs with the page's clipboard,
`web/tests/browser/pageClipboard.ts`: the suite's `test` puts it into each
context such a spec opens, before its first page, so `navigator.clipboard`
writes into the page, and the browser's own copy, cut and paste, by a key or by
`execCommand`, never start, the page getting the clipboard event in their place.
A test there reads what was copied with `copiedTexts` and makes the clipboard
refuse with `refuseClipboard`; a grant of the clipboard there fails, naming the
list. A bare `npx playwright test` or `npm run test:browser` is therefore safe
for the clipboard, but it is still not how the suite runs: it refuses nothing
and ends with no count to compare, so the whole suite goes through the runner.
`tests/clipboardSpecs.test.ts` fails on a spec that grants or writes the
clipboard and is not on that list, so a test that starts to goes into a listed
spec of its own in the same change; on a listed spec that does neither, which
would run on the system clipboard for nothing; on a spec that takes its `test` from
anywhere but the suite's; and on a configuration that selects a listed spec
without the variable. `ui-page-clipboard.spec.ts` checks the page's clipboard
itself, and is the one spec off the list that may write and ask for it.
On Windows the gate starts a Playwright test run on a window station of its own
(`tests/browser_clipboard.py`). A station has its own clipboard, so no browser of
the run, a listed spec's included, reads or changes the person's, and what the
person copies meanwhile does not touch the run. Runs side by side share that
clipboard. A Playwright run started without the gate has the person's.

The Analytics sweep (`web/tests/sweep/analyticsSweep.ts`) is not a gate but a
measurement of a running Valkama: every rail section, period, chart view and the
value panel opened from a mark of each section, at each width, for three
classes. Hover reach points the real pointer at each sampled mark's centre and
3px off it on each axis and expects what `DESIGN.md` and `hintReach.ts` say:
the mark's own hint, the nearest of several, either of two within a pixel.
Overflow reports a sideways scroll that is none of the design's: the page's,
one widened by content out of flow, one whose content is neither a table nor a
row of like items, and one shorter than the least target (`--period-reach`).
`core-out` reports a core heading (`data-core`) outside its section table's frame at opening,
at 1024px and wider. The run gives the count of core headings it measured.
`--forbid <text>`, repeatable, counts every visible place a text stands, in the
page and in a hint, as the product's own words: a place inside a name of the
data shown, such as a task's title that quotes the text, is the data's, judged
by the titles and names the page's API answers gave (`occurrences`). Run it on a store copy, from `web/`, with its output in the
ignored `tmp/` (it refuses any other place, since it records what the store
shows):

```powershell
$run = "../tmp/analytics-$([guid]::NewGuid())"
heavy-gate quiet '--' python ../tests/isolated.py serve --out "$run/stand" --store-copy '--' `
    node tests/sweep/analyticsSweep.ts --stand '{out}' --out "$run/sweep" --forbid "меньше минуты"
if ($LASTEXITCODE -ne 0) { throw "The sweep or its stand failed; check the output and $run" }
```

What follows `--` runs while the stand serves, and the stand and its store copy are gone
when it ends, whatever it ended in. `{url}`, `{beside}` and `{out}` in its words, or
`VALKAMA_STAND_URL`, `VALKAMA_STAND_BESIDE_URL` and `VALKAMA_STAND_OUT` in its
environment, name the stand. Give every
background check its stand this way: `heavy-gate quiet` ends what it started, so a stand
that a `serve` of its own left there is gone before the next command.

The sweep writes each section at each width as it is done, under `--out`. A run cut off
loses only the sections being walked: ask it again with the same `--out` and options while
the same stand still serves, and it goes on from there (`run.resumed` counts the parts
taken over). Another build, another store copy or an edit to the sweep starts from
nothing, so the command above, which ends its stand, leaves the parts to read but not to go
on from. For a long sweep start the stand by `serve` without `--` in a run of its own and
stop it afterwards.

The sweep asks the heavy-process gate for its `--workers` count and uses the granted count.
`--widths`, `--sections` and `--periods` narrow it; `--marks` sets how many
marks of each sort it samples. It walks the measure the page opens on unless
`--measures time,tokens,cost` names the ones to open each view with: a column
a measure adds and the words it gives a figure change what a table holds, so a
table that fits under the time may scroll a few pixels under the cost, and a
sweep of the default measure never sees it. Its summary counts each group by
measure too. It writes `sweep.json`, every miss with its
state, selector path, owner, offset and what was found instead, prints a
summary by class and owner, and exits 1 when anything missed. `--stand` records when the copy
finished. The report groups quota freshness by width so runs can be compared on the same footing. A hover or
overflow remark is closed by its group's number falling on a store copy, not
by a test on the spot the remark named: such a test passes while the same
defect stands at the next mark, period or width.

To compare a screen before and after a change, add `--dist REVISION`, or the directory
of a bundle, and `--build` for the sources as they are:

```powershell
python tests/isolated.py serve --out tmp/<name> --store-copy --build --dist main
```

The first address serves this tree, the second the bundle `main` was committed with, over
the same store copy, so a change made at one address shows at the other. Both servers run
this tree's Python code, and `stop` ends both.

For a browser check that needs reproducible data, use `serve --seed` in place
of `serve --store-copy`. The disposable store contains a `DEMO` Planning space,
threaded comments, questions in each status and a named quota account, and the
stand's own project registry its project `demo`. A stand with no data has an empty
registry; `--no-registry` leaves it out, to check what an installation without one says.
Never run `valkama projects add` for a stand by hand: it writes into the real registry.

semgrep is the only dataflow analysis here: ruff matches patterns, semgrep
follows a tainted value through a function. It reads the Python server alone,
because it does not parse `.vue`; the web side is covered by
eslint-plugin-security through vue-eslint-parser. Registry rules are fetched
once and cached, so the first run on a fresh machine needs the network. It
scans the files Git tracks and the untracked ones `.gitignore` does not exclude,
so a new module is read before it is staged, and no `git add -N` is needed. A
file under an ignored path, such as `server/__pycache__/`, is not scanned.
Measured with semgrep 1.187.0: a `subprocess.call(cmd, shell=True)` probe under
`server/` was reported while untracked, and one under `server/__pycache__/` was
not.

A scan that found nothing and ended in errors of a busy machine alone, a rule's
`Timeout` or `Permission denied` on semgrep's own temporary file, runs once more by
itself in `gates` and in a recorded release check, and the second outcome stands.
Any other error fails the step at once. Exit code 3 with `Syntax error …
was unexpected` at a `type X = …` line can come from another line: semgrep 1.190.0
falls back to a parser without `type` when a `with` in the same file holds
`A if C else B as name`. Put that expression into a variable before the `with`.

`python tests/worktree.py add` and `link` share the main checkout's `.venv` and
`.venv-semgrep` independently when their respective requirements files match
byte for byte. They leave existing environments alone. Never install through
a link. If you change pins in a worktree, remove just the corresponding link
(`rmdir .venv` in cmd.exe or `unlink .venv` on POSIX for the development
environment), then build that environment locally.

Run the Python gates from the ignored `.venv`, built on Python 3.15 — the
interpreter the installed launcher runs, so the suite meets the SQLite the
service does — from `requirements-dev.txt` (`uv venv .venv --python 3.15`, then
`uv pip install --python .venv/Scripts/python.exe -r requirements-dev.txt`),
with `.venv/Scripts` first on `PATH`. In Git Bash that entry is written
`/c/<path>/.venv/Scripts`: an entry written `C:/<path>` is split at its colon,
and a bare `python` is then the system one, which has no ruff or coverage
(`python -c "import sys; print(sys.prefix)"` names the one that runs).
`tests/isolated.py gates` and `windows/release.py check` start no step under an
interpreter that lacks the pinned tools; a command of the list run alone has no
such check. The minimum the code supports is
Python 3.14 (`target-version` and `python_version` in `pyproject.toml`), the
first whose standard library reads a compressed Codex rollout (`compression.zstd`);
`valkama.py` refuses an older interpreter before it imports the server. A
shared interpreter drifts: an unpinned semgrep and mcp 2.x there broke the gate,
because semgrep imports `mcp.server.fastmcp` at start and mcp 2 removed it.

Semgrep runs in its own environment so its Click constraint does not hold
back the other tools. The gates check its pin there. `OwnEnvironment` in
`windows/release.py` declares the directory, requirements and Python version.
Build the ignored `.venv-semgrep` from `requirements-semgrep.txt` on Python
3.14 (`uv venv .venv-semgrep --python 3.14`, then
`uv pip install --python .venv-semgrep/Scripts/python.exe -r requirements-semgrep.txt`),
and run `semgrep` with `.venv-semgrep/Scripts` first on `PATH`: the launcher
finds `pysemgrep` through it, so an older `.venv` that still holds one would
otherwise run that copy. Both runners put the directory of each step's own
program first on `PATH` for that step (`release.program_environment`). When
semgrep installs in `.venv` without downgrading other tools, its pin can move into
`requirements-dev.txt` and its declaration go.

Integrate the branches that are ready together as one batch, so that the long
steps run once for all of them.

1. Merge the branches one after another into a branch made from `main`
   (`git switch -c <integration> main`), each with `--no-ff` and, where a user sees the
   change, its changelog line as the subject. `gates` refuses a head that took `main` in
   by a merge, since `main` moved onto it would lose its own changelog lines, and names
   each change of the product a `chore: merge …` hides. When `main` moves meanwhile,
   make the branch anew from it: the records of the first head count where the two
   trees agree. After each merge run
   `python tests/isolated.py gates --out DIR --only quick`.
2. Prepare the bundle and run the remaining steps once, on the final head.
3. When a test fails, find the merge that broke it in a worktree of its own:
   `git bisect start --first-parent HEAD BASE`, then
   `git bisect run python -m unittest <module>`, where BASE is the head of `main`
   the batch started from. End with `git bisect reset`.
4. Return the failure to that branch or fix it on the integrated head. The other
   branches stay in the batch.

Prepare the integrated bundle before recording the history audit, gates or
browser runs. This step belongs to the integrator after merging the sources.

1. Start on a clean integrated head with matching dependencies. If a web build
   input changed, run `npm --prefix web run build` outside the verification
   record. Stop on failure. Inspect `git status --porcelain --untracked-files=all`
   and the diff. Investigate any change outside `web/dist` before continuing.
2. If the bundle changed, stage only `web/dist` with `git add -A -- web/dist`
   and follow the staged audit, inspection and commit procedure in `AGENTS.md`
   in one step. Use a `build(web)` subject. Skip the commit if nothing changed.
3. Confirm a clean tree and start a fresh record directory for the resulting
   head. Run the required checks, including the listed web build. `run_record.py
   run` first builds into the browser runs' ignored cache and refuses the step with
   exit code 3, the tree and the record untouched, when the build would change
   `web/dist`: a record that changed its own tree cannot certify it. A build of
   another checkout may name its files otherwise, so build in this one.

`python tests/isolated.py gates --out DIR` runs the `AGENTS.md` list from that
venv in one call: only the child sees the redirected `HOME`, `USERPROFILE`,
`LOCALAPPDATA`, `APPDATA` and `VALKAMA_DB`, and every step's exit code counts.
`--only python` is the Python half; `--owner` is the audit with the owner policy.
The quick steps run first, the long ones, from the history audit on, after them.
When a quick step fails, the other quick ones still run, so one run names all of
their failures, and the long ones do not start: the summary names them as not
run and the record holds each without an exit code, so no chain takes it as
passed. `--keep-going` runs the long steps all the same; it is worth its time when
you expect a second, unrelated failure in the suite. `--only quick` is the quick
steps alone, for a merged head before the web bundle is prepared.
Do not start the browser suite on a head whose gates failed.
Give a long run `--snapshot`, `gates` and `run_record.py run` alike: it goes in a
disposable worktree of HEAD (`tests/snapshot.py`), and you go on editing and committing
in yours, or move the branch, while it runs. The record in `DIR` speaks for that commit
here and in every other clean worktree. Making and removing the snapshot took some eight
seconds and 53 MB on a busy machine. The caches of mypy, TypeScript and the browser
bundle start cold there, so a check of seconds does not need it. Without `--snapshot`
write nothing to the tree meanwhile: `gates` compares it after each step and stops when
it changed, by a merge or by an edit, and `run` says so at the end. The steps that ended
before the change count; the one it fell into does not.
Its steps and the stages of `windows/release.py check` are one list, `STAGES` in
`windows/release.py`, each stage marked with the runners that run it: change a
gate there, and the `AGENTS.md` list with it, never in one runner alone.
A report cites its `DIR/record.json`, which `python tests/run_record.py check`
refuses for another tree or state, and, given `--require NAME`, for having no
step of that name; a step that `run` records takes the name of its command's
words, so `run --out DIR -- typos` is the step `typos` the integrator requires
of a worker's record. A command inside `heavy-gate quiet --`, `heavy-gate run ... --` or
`tests/heavy_gate.py run ... --`, in any nesting, is recorded and judged as that
command, its name included. `run` says before it starts when the chain has no rule for
what a command reads: such a step counts for this exact tree alone.
`run` replaces the record in DIR once the tree has
changed, so each commit's checks go into a directory of their own. `run` and
`gates` refuse a tree with uncommitted changes, untracked files among them,
before the first step, since that record holds only while those changes stand;
`--allow-dirty` runs either there all the same. A run its runner refused
before any test started, the browser runner's exit 2 or the heavy-process gate's
75 for no room, or that Windows ended before its program ran, is not recorded, so
its corrected run joins the record without the other steps running again; a run
whose tests ran and failed stays, beside any rerun, and `check` takes a later
pass of the same command by the same program in its place, naming the failure.
Use `gates` instead of a wrapper of your own, and
`serve --out DIR` with `stop --out DIR` for a live check; a test compares its
steps with `AGENTS.md`.
It does not move `TEMP`, which is what keeps the suite's renames from failing
with `PermissionError`.

Given several records, `check` takes them as a chain, which
`tests/record_chain.py` states in full. One record is made at the tree as it is
now or in another clean worktree at its commit; the others at any commit the
repository holds, in any worktree of it, one HEAD does not descend from included,
since what a step ran on is its commit and the uncommitted paths its record names. A
step of an earlier record counts only when no path that
differs between its state and the tree touches what it reads: `typos`, the
subjects and the release audit count only from the very commit judged, made in this
tree or in another clean worktree of the repository, removed since or not
(`tests/commit_steps.py`; the audit only of the whole history and only under the same
policy of the owner); a unittest run reads,
module by module, what `tests/affected.py` reaches, so a whole suite is carried
by a rerun of the modules a change reaches. A test that reads a file of `desktop/`,
`windows/` or `.github/`, or `pyproject.toml`, or starts this checkout's `valkama.py`,
without the declaration that lets the selection find it fails, and says what to
declare (`tests/placed_reads.py`); ruff and vulture read the Python files under the paths they
name, and mypy and lint-imports every Python file, each with `pyproject.toml`;
a command in `web/` reads `web/` but
`web/dist` and every file a source there names in code, as `DESIGN.md` is by the
token check `npm test` runs, while a mention in a comment or a sentence is no read
(`tests/web_mentions.py`), and `npm run check:tokens` reads only `TOKEN_READS`; a
browser spec reads itself, the modules of `web/tests` it imports or names, the rest
of `web/` but `web/dist`, the linters' and Vitest's settings that nothing it
loads names (`TOOL_SETTINGS`) and the scripts of `web/package.json` no browser
run starts, `BROWSER_READS`, and, for a
`server-` spec in a run whose log shows its project ran, `SERVER_READS`; a failed
run counts once a newer run passed each spec that did not pass, if a change
reached it; the vendored
Release Kit pin and wrappers in `.github/` touch the release audit,
the test modules that name it and the coverage report; the other top-level paths,
which `EVERY_STEP` in `tests/record_chain.py` lists and a test holds every
tracked path to, touch every step. A touched step
counts from a record where it is untouched, and is refused, naming it and the
path, when none is. A run of `tests/affected.py` leaves out the modules its `SLOW`
declares unless the change edits one, and names each on a line the chain does not
read as a module it ran, so its record stands for none of them, and a whole-suite
step a change touched through one stays refused until a record runs that module.
A passed `npm test` in `web/` counts for the web steps its `test`
script runs, including those the scripts it runs reach, so a touched one of them
needs no run of its own. Passes of every script `test` names, as `gates` runs them,
count for `npm test` the same way. A pass of the whole `npm run test:unit`, alone or in
`npm test`, counts for a touched `vitest related` or `test:unit:files` selection, and a
`vitest related` run for one of fewer of its sources, unless a word may narrow it, as
`--project` does. `mypy`, ruff and vulture count for `python -m` of the same `.venv` and
version, ruff over some paths for the same command over fewer of them, and
`audit --history --owner` for the audit without `--owner`. Otherwise the
same step is the same words in the same directory, for
the browser runner but its list file, whose specs `run` keeps. The chain's Python reach is this
checkout's import graph, so a worktree's chain is checked with that worktree's
own `tests/run_record.py`. Reuse a passing step on the integrated head when its
command and effective inputs still match. For `.gitattributes`, compare the
effective attributes of files each step reads. For `.heavy-gate.toml`, compare
the execution settings of the kinds used by the step. Tests that read either
configuration file still count it as an input.
A browser run under a record keeps each test it selected, with how it ended, and
the SHA-256 of each file of the bundle it verified in
`logs/browser-cases-<run>.json` there, for as long as the record is kept.
`python tests/run_record.py cases OLD NEW` names what two such runs differ in:
tests gone, new or ended otherwise, a run that did not finish, another bundle.
A file passes with a test missing, so `check` compares each browser run of a chain with
the last earlier run of any of its specs and names the differences beside its verdict,
which they leave as it is: read them before you take a spec's result from the newer run.
`check --specs-out FILE` writes what of the browser
suite the chain needs run again, as `check --help` says; the `server-` specs
of a list run apart, with `--project=server` and `VALKAMA_BROWSER_STORE`
naming an empty directory.

Run a long list from `--specs-out` in two steps, so a defect stops the short one:
`python -m tests.browser_handoff BASE..HEAD --split FILE --out DIR` writes the
specs nearest the change to `DIR/first.txt` and every other to `DIR/rest.txt`. Run
the first under the record, and the rest, in batches or whole, once it passed.
Playwright takes files in the order of their names, whatever the order of a list.

After a change, keep the original record and give `check` both records.

- After a failed unittest run with a complete failure summary, rerun every
  module that failed and every module of that run a change reached since, whatever
  changed: `python tests/affected.py OLD..HEAD` names them. Use the same
  interpreter. `check` names a module that then passed with nothing it reads
  changed: it is unstable, or its surroundings were. Repeat the original run
  after an early exit.
- After a passed `vitest related` or `test:unit:files` selection, run only what
  changed since: a module through `vitest related`, a test file through either. A
  change of a fixture, a style or a configuration needs the selection again.
- A wider passing `test:unit:files` selection covers a touched one when it
  names every earlier file explicitly. Use literal paths without filters.
- For a shared browser input change, batches of `test:browser:allowed` must
  pass every current spec for that run, with the same options apart from the
  list. Keep the default selection and omit filters. A missing spec still
  requires a rerun.

Two failures need no new record at `handoff`, and `check` goes on naming both:

- A step that fails on the base too:
  `python tests/run_record.py on-base DIR STEP --base BASE` runs what failed on BASE in a
  worktree of its own, and `check --handoff BASE` passes the step when all that fails in it
  fails there with the same words. It takes unittest runs and the tools that report every
  finding at once, `mypy`, ruff, vulture, `typos`, lint-imports, `check:ui-system` and
  `lint:dead`. A new test, other words, a script that stops at its first failing part,
  such as `npm test`, or `npm run lint` or `npm run typecheck` leaves the step failed.
- A mistyped command:
  `python tests/run_record.py withdraw DIR STEP --reason TEXT` sets it aside when its log
  shows that nothing was checked, such as a module, script or option that is not there.

After an interrupted wait, check the record before retrying. A cancelled wait
with only gate progress and an optional runner preamble in the log leaves no
step in the record. `run_record.py run` can retry in the same directory.
`isolated.py gates` writes a new summary and logs. If `record.json` already
exists, it stops before the first step. Give it a fresh `--out NEW` and use
`python tests/run_record.py check NEW OLD` to check both records together.

Heavy runs beside one another fail tests that pass alone, so each goes through
the machine's heavy-process gate, `heavy-gate`, which Host Runtime installs with
its `heavy-gate.json` in `%USERPROFILE%/.agent-host-runtime/bin`.
`.heavy-gate.toml` declares Valkama's kinds of run, and `tests/heavy_gate.py`
takes the lease for each of these: `unittest-parallel`, `tests/parallel.py`, sized by
its modules, which runs K processes at once of the 8 it wants by default (half
the CPUs on a smaller machine); `unittest-suite`, the whole unittest suite in one
process, from its package's `load_tests` until its process ends; `vitest-suite`,
`npm run test:unit`, whose `--maxWorkers` becomes K, the share the gate gives of
the 8 workers it wants or the count the caller gave; `browser-suite-workers`,
`browser-small` and `browser-server`, the kinds for `npm run test:browser:allowed`
except under `--list`, sized by the files the selected projects take. The runner
asks for Playwright's configured or requested workers up to the selection's
capacity and passes the gate's allowance to Playwright. Up to ten ordinary
files and the real-server project have their own histories. A full real-server
run goes through `run_record.py run` with `--project=server`. A direct browser
run uses `browser-targeted` for one spec or a probe. The gate admits a run by what earlier
runs of its kind and size used, beside others while the machine has room.
The web scripts lease `web-eslint` for the ESLint passes of `lint:js` and
`format`, sized by their threads, and `web-vue-tsc` for `typecheck`, also when `build` starts it: one
lease covers the native TypeScript pass and the Vue pass after it. The build
releases that lease before Vite starts. Help, version and other short CLI
queries go direct. To check a specific ESLint file or TypeScript project, run
`npx eslint FILE` or `npx vue-tsc -p PROJECT` from `web/`.

`npm run lint:js` alone, the run to repeat while editing, keeps ESLint's cache in
the checkout's `.cache/eslint` and judges again only the files that changed. The
rules that read other files, listed in `web/eslint-cross-file.js`, judge the whole
tree every time in a second, uncached pass: a rule you add that opens or resolves
another source file goes on that list, or a warm cache hides its findings. The
cache starts over when `web/eslint*.js`, `web/eslint*.ts`, `web/package.json`, the
lockfile or the installed modules change, so keep a local rule in a file of that
name. `npm run lint`, and with it `npm test`, the gates and a release, adds
`--no-cache`: one pass by every rule over every file, in four threads. A record of
`lint:js` therefore never stands for `lint`.

In an agent's session a run that finds no room exits 75 at once and says why;
`HEAVY_GATE_WAIT=1` makes it wait instead, saying why every minute.
`windows/release.py check` and `tests/isolated.py gates` set it for all stages
before the first one unless the caller sets `HEAVY_GATE_WAIT=0`. A late refusal
would waste the work of earlier stages. The OS releases the lease when a run dies.
`heavy-gate mode serial` lets one heavy run in at a time across the machine,
and `heavy-gate mode measured` goes back. Where no gate is installed, the run goes direct and says so. The gate's
hook refuses a heavy command started outside it, naming the command to run.
In a subagent's call it also refuses a run of the whole suite, the `integration`
or `release` level of the "Checks" section in `AGENTS.md`, and names the
`handoff` run to make instead: `npm test`, `npm run test:unit` and
`npm run test:browser:allowed` with no `--specs`, `python tests/parallel.py
--coverage`, the one-process suite as `AGENTS.md` spells it, `tests/isolated.py
gates` without `--only`, `windows/release.py check` and `release prepare`. Those
are the kinds with a `level`; the ones the file marks hook-only take no lease,
and come first because a runner leases the kind that shares their command for a
selection too. `npm run test:unit` given files is refused with them, and
`npm run test:unit:files` is the targeted run. The hook reads the command inside
`tests/run_record.py run` as well, which the rules file declares as a `[[wrapper]]`,
so a whole run there is refused like the same run alone. It refuses on what it can
read: a whole run spelled another way, such as `python tests/parallel.py` with no
module, or behind a word of the runner's it cannot know, such as a shell variable
before the `--`, is not refused.
`tests/test_heavy_gate.py` holds the whole runs and the targeted ones to the kinds.
The gate reads the kinds from the repository it starts in, so in a copy of the
sources outside every repository it knows none and refuses a command naming
`{k}`. `windows/release.py check` runs its npm stages in such a copy and names
the checkout in `VALKAMA_HEAVY_GATE_ROOT`; `tests/heavy_gate.py run` then starts
the gate there and the command in the copy.
Targeted runs take no lease — a unittest module, subpackage, `-p` or `-k`,
Vitest given files or `-t` — nor do the light gate steps, and `npm test` with no
Python says so and runs without one. What a holder starts runs under its lease:
`gates` runs `unittest` and the history audit each under one, whose wait opens its
log, and Vitest's is in `logs/web-test.log`. The gate says on stderr what it admitted:

```text
heavy-gate: admitted valkama:browser-suite-workers after 41 s: K=6, profile 11.2 cores 6.7 GB, machine 4 of 32 busy, alone
```

Branches from before the gate still share the machine through the earlier lock,
a file in the logon temporary directory no TEMP or profile moves. Until they are
gone, `tests/legacy_lock.py` keeps them and a gated run apart: a run takes its
lease first and then that lock's byte shared, with an entry in `<lock>.runs/`
counting the cores of its profile, or the whole machine where the gate counts
it so, so an earlier run sees it and waits. An earlier run that holds the whole machine keeps
a gated run out. The run refuses with 75 in no-wait mode or waits under its
lease and says so:

```text
took the earlier branches' heavy-test lock <file> after 2 s: shared, counting 14 CPUs
```

A command of its own goes through the gate as `python tests/heavy_gate.py run
--kind <kind> [--size N] [--want N] -- <command>`, `{k}` in the command standing
for K. It finds the command's
program on `PATH` before it asks for a lease, so a name it cannot find fails at once, and
`npx` starts as the `npx.cmd` it is; Windows finds only an `.exe` by a bare
name, and looks in its own directory before `PATH`. The Windows `timeout` is
refused there, since it runs no command: a `timeout` found first on `PATH`, as
Git's, is the one used.

`tests/commit_subjects.py` reads the subject of every commit `HEAD` reaches,
merges included. Twice an integration branch reached the merge into `main`
carrying `merge: …` and Git's default merge subject, the release audit passed
both times, and the history had to be rewritten. A directory with no history of
its own, such as a source snapshot, is skipped with its reason and exit code 3,
and `gates` refuses the step there, so neither reads as a pass.
`python tests/commit_subjects.py --install-hook`, once per clone, has Git refuse
such a subject before the commit exists, in every worktree of the clone. A
checkout older than the hook commits as before. The same command installs a
`pre-commit` hook, `web/tests/webFiles.ts staged`: Prettier and Stylelint over the
staged content of `web/`, a file staged in part judged as the commit would hold it.
It takes about two seconds, and none for a commit with nothing under `web/`. It
never changes the index. A commit that must hold a file as it is goes with
`git -c hook.valkama-web-format.enabled=false commit`; the gates check it all the same.

An npm gate on modules its lockfile does not pin fails in a way that reads as a
defect in the code, so neither runner lets that happen, each in its own way.
`windows/release.py check` runs `npm ci` for `web` and `desktop` ahead of every
stage, because a release must verify what the lockfile pins, whatever the
checkout's `node_modules` holds. `tests/isolated.py gates` installs
nothing: before each npm step it compares `node_modules/.package-lock.json` with
`package-lock.json` and refuses that step, saying where `npm ci` is needed, on a
missing tree, a difference or a comparison it could not make. A refused step does
not start and the run does not pass. Two entries match when `version`, `resolved`
and `integrity` agree; the rest of an entry and the top of the file are npm's
bookkeeping. The hidden file has no root entry and leaves out optional packages
this platform skips, so only an entry marked `optional` may be missing from it.

`tests/worktree.py add` checks each main install it would share before Git
creates a branch or a worktree. `link` checks all proposed links before making
any. In `web/`, `npm test`, `npm run test:unit` and `npm run test:browser:allowed`
repeat the comparison before starting their tools. This check uses only Node,
so it runs even where Python is absent. If a shared install is stale, wait
until no checkout uses it before running `npm ci` in the main package.

`npm ci` empties the `node_modules` it installs into, through a link as well,
and then replaces the link with a directory. Worktrees link their modules to the
main checkout's, so an install in either strips them from every checkout sharing
them; a release check run in the main checkout once did, and then failed on a
file a running process held. So `check` installs nowhere in the checkout: it
copies the sources Git tracks or would add, never a `node_modules`, into a
temporary directory, runs `npm ci` and every npm stage there, puts the web build
back in `web/dist`, and removes the copy without entering a link in it. `gates`
still reads through a link, so a worktree may share modules as long as they match
its own lockfile. `tests/worktree.py` makes those links, and `run`, `check` and
`gates` refuse, whatever `--allow-dirty` says, a worktree with a copy where a link
was due or whose branch carries `web/dist` in a commit not starting `build(web)`,
naming each defect and its fix.

`lint-imports` is the one-way import rule `AGENTS.md` states in prose, stated
as configuration so a tool refuses a breach instead of a reviewer noticing one.
mypy checks `server`, `valkama.py` and everything under `tests`, the test
modules included. The modules that had errors when the test modules joined are
named in one `[[tool.mypy.overrides]]` with `ignore_errors`; that list is a
ratchet to empty module by module, never to grow, and a module absent from it —
including every new one — is checked. `tests/test_mypy_backlog.py` holds it
there: it fails a module added beyond the baseline it freezes, a listed module
that no longer exists, and one that mypy, run without the exemption, finds no
error in, so a module that became clean comes off the list (and the baseline) in
the commit that cleaned it. That run keeps its own cache in `.cache/mypy-backlog`:
about 12 s cold, under a second warm. Both tools read the repository root as the
import root, which is what it is: `server` sits directly in it.

knip owns dead code on the web side: unused files, exports, types and
dependencies all fail `npm test`. A symbol used only inside its own file must
not be exported, because the `export` keyword is what hides it from
`noUnusedLocals`. `npm run lint:dead -- --fix --include exports` removes those
keywords mechanically; the compiler then reports whatever was dead all along.

The suite runs under coverage because a floor is the only thing that notices a
test being deleted. `fail_under` in `pyproject.toml` is that floor: it is raised
by a deliberate commit, never automatically, and never lowered to make a run
green. Deleting a test and lowering the floor to match is the one move it exists
to prevent. `python windows/release.py coverage-margin`, the step after
`coverage report`, reads the total from the suite's data and reports the margin,
how far the total stands above or below `fail_under`; it fails only when it
cannot read a total, so a total well above the floor fails nothing. The gates
and CI run it; the release check does not, since a release needs the floor to
hold.

A run of `tests/parallel.py` that a restart, a reboot or a killed process cut off is
finished by the same command with `--resume`: it takes over the modules that passed whole
and runs the rest, among them each that failed, skipped a test or was going. Its closing
line counts both, and says how many it took over. It takes nothing over, and says why, once
the content of the tree, the interpreter and its packages, the environment, `--coverage`,
the limit of a test, the tools or the modules asked for differ, or after 24 hours. Without
the flag every module runs, which is the integrator's run. `tests/suite_parts.py` keeps the
rules, and the parts in `.cache/suite-parts/` until a verdict, or for those 24 hours.
`tests/run_record.py run` records a resumed run like any other: the step ran on this tree.

The browser suite run in parts, `--specs=FILE` a part, counts as a whole when a chain has
to have the whole: beside a record of the whole suite a change has touched, or at
`check --handoff` of a change that reaches every spec. A spec in no part, a part that failed
or a change after a part refuses it. A `check` of the parts alone judges only what they ran
and names no spec left out.

CI runs the suite in shards, one job each: `tests/parallel.py --shard I/N`, N the
length of the matrix in `.github/workflows/ci.yml`, divided by the hosted seconds in
`tests/shard_seconds.json`. The coverage job runs `--join`, which refuses shards that
are not together the whole suite and names each module left out, and only then reads
the floor. A new module needs no entry in that file: it runs in some shard. When the
shards of a run differ much in time, `gh run download RUN --dir tmp/shards` and
`python tests/parallel.py --reweigh tmp/shards` write the file again. A shard is for
CI: the record chain takes a run of one for no module.

One trap worth knowing: coverage records line numbers and resolves them against
the file as it is when the report runs. Reformat a measured file before
reporting and the figure is nonsense — the floor fired once on a two-line
shift that `ruff format` had introduced after the run.

A test that leaves an SQLite connection (on Python 3.13 and later), a child
process, a file or a temporary directory open fails. `tests/resource_leaks.py`,
installed by `tests/__init__.py` for every way the suite runs, makes four warnings
errors and no other: sqlite3's `unclosed database`, `subprocess`'s `subprocess N
is still running`, `io`'s `unclosed file` and `tempfile`'s `Implicitly cleaning
up`. It fails the test during which the resource
was collected, which is not always the one that opened it: run that module again
with `-X tracemalloc=20 -W always::ResourceWarning`, where the guard stands aside
and the warning prints the line that opened each one. `with conn:` ends a
transaction and leaves the connection open; close it with `contextlib.closing`,
`try`/`finally`, or open a store file for reading through `store.read_only`. A
`Popen` warns whenever nothing read its exit status, even after its child has
ended: `wait()` for it, in a `finally` or a cleanup when the test may fail first.

No run leaves its directory in the temporary one: `tests/temporary_roots.py` says how.
While tests run, `TEMP` is a directory of that process's own. It is cleared after the
last test, and what cannot be removed even then fails the run as `the end of the run`,
naming it: a process a test started still has a file open there, so end that process
in the test. `ignore_cleanup_errors=True` only puts that moment off. A killed run's
`vk-suite-*` or `valkama-parallel-*` directory goes at the next run. One without an
`owner.lock` is from before this rule or not ours: no run removes it.

Two test files state properties rather than examples, and `property_settings.py`
owns how Hypothesis is configured for both. `test_contract_properties.py` says
what every identity-ref validator and the adapter manifest validator do with
any accepted payload;
`test_board_properties.py` drives arbitrary sequences of board operations
against a throwaway store and asserts what every sequence leaves true. They are
the reason the suite now needs a third-party package at all: the server still
imports nothing outside the standard library, but the tests no longer run on a
machine where `requirements-dev.txt` was never installed.

Discovery starts at the repository root because that is the import root: it is
not itself a package, so unittest puts it on `sys.path`, which is what makes
`server` and `tests` importable. Every test lives under `tests/`.

## Between commits in a parallel worktree

A worker in a parallel worktree runs only the targeted checks `AGENTS.md` names
for `handoff`. Each line below is a case where a targeted run passed and the next
worker, or a step the record chain sent to `integration`, found the failure.

- `python tests/affected.py BASE..HEAD` selects and runs the targeted tests;
  `--staged --list --why` before a commit shows the selection and why each
  module is in it. A module that names a file of the repository and reads it only
  in a tree it makes up lists the path in `NAMES_ONLY`; a test refuses the entry
  when the module builds that path from `__file__`. Do not trim the selection by
  hand: hand-picked runs left a module that imports the change red for the next
  worker. For `web/` it prints the `npx vitest related` command, or
  `npm run test:unit` when a dependency or a Vitest or Vite configuration
  changed, since Vitest then runs whole; it selects no browser spec. A selection of
  over a quarter of the modules runs `tests.test_web_contract_fixtures` first and
  stops when it fails: write the fixtures anew, then run the selection.
- A change that refuses a call it used to let through — a new guard, a new
  refusal, a narrower claim — breaks the tests whose setup makes that call,
  whatever they test. Find them with `git grep -l <tool or route> -- tests` and
  run them with the selection.
- A field the server adds to a record the web reads goes into the web's strict
  schema under `web/src/shared/api/` and into the web's test records in the same
  commit; otherwise `npm test` fails with `unknown field` for whoever runs it next.
  `web/tests/serverKeys.test.ts` holds the other way: a key the schema declares is
  one a kept answer of `tests/test_web_contract_fixtures.py` carries, or it stands in
  `web/tests/support/serverKeysUnread.ts`, which only shrinks. The web refuses a key it
  does not know instead of dropping it: the page and the server ship as one release,
  and a dropped key becomes a false statement on the screen.
- Before a commit under `web/` run `npm run check:files -- --changed`, or name the
  files: Prettier, Stylelint, oxlint and ESLint over them with the thresholds of
  `npm run lint`, and the UI system for a file of `src/`, in some ten seconds
  against minutes for the whole. `--changed` also takes a file whose line endings
  on the disk differ from Git's, which `git status` does not show and
  `npm run lint` fails on.
- Format only the files the commit changed (`ruff format <path> …`,
  `npm run format:files -- <path> …` in `web/`), never a directory or a glob: other
  branches of the same tree are being edited in other worktrees. `format:files`
  refuses a word that is no file before it writes. A bare `ruff format` or
  `npx prettier --write` does not: PowerShell's `@files` splats a lone string into
  letters, and its `.` is the whole directory. Splat `$files = @(…)`.
- Size ratchets fail only when their check runs, so check the room before
  editing: the body of `server/skill/valkama/SKILL.md` under 500 lines as
  `tests.test_skill_content` counts them, and a web file within the limits of
  `web/eslint-line-limits.js` — the `max-lines` ceiling, a file's entry in
  `LINE_DEBT`, and `vue/max-lines-per-block` for a component's script and
  template. Count web lines after `npx prettier --write`, which can add them.
  Make room by moving a coherent piece out, not by squeezing lines.
- Type-check the web with `npm run typecheck` before `npm test`: Vitest does not
  type-check. The incremental run finds an untouched test file that lacks a newly
  required field or prop, as the forced one does, in a third of its time or less.
  `npm run typecheck -- --force` is for a cache in doubt: a pass that another
  checkout or a clean one contradicts. Without the `--` npm keeps `--force`, and
  the run is refused.

  Judge the run by its exit code and never filter its output: a filter hides the
  errors it does not match. Fix an error you find. One that must stay for now is
  marked where it stands, with the reason, by `@ts-expect-error`, or by
  `@vue-expect-error` in a component's template, and by no list of exceptions.
- Run `mypy` before handing off: targeted tests do not type-check, so a type error
  otherwise surfaces in the next worker's run.
- A probe or script outside the suite that runs a hook command or opens a store
  sets `VALKAMA_DB` to a scratch store and `VALKAMA_PROTECTED_STORE` to the real
  one, as `tests/__init__.py` does for the suite: where a store would fall back
  to that path, `store.db_path` refuses it and the hooks skip it.
