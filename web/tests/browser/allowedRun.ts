import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PlaywrightTestConfig } from '@playwright/test'

import { lockedCommand, spawnInherited } from '../heavyLock.ts'
import { everyClipboardSpec, optionsNpmTook, parseArguments, Refusal } from './allowedOptions.ts'
import type { Request } from './allowedOptions.ts'
import { harnessPortFor, portVariable, settleHarnessPort } from './browserPorts.ts'
import { clipboardOptIn, clipboardSpecs } from './clipboardSpecs.ts'
import { recordVariable } from './runSummary.ts'
import { serverStore } from './serverStore.ts'
import { timedList } from './timedChecks.ts'

/**
 * `npm run test:browser:allowed`: every browser spec but the ones that write the system
 * clipboard, in one Playwright run.
 *
 * Playwright given no spec runs the whole suite but the clipboard specs, which the
 * configuration selects only under `clipboardOptIn`; and a list of two hundred names does not
 * fit a Windows command line. So the list never goes on one: it is written to a file
 * Playwright reads with `--test-list`, and the runner refuses, before Playwright starts, a
 * list that is empty, a list file that is missing, a name that is no spec, a clipboard
 * spec that `--with-clipboard=<spec name>` does not name, and a listed spec no project of
 * `playwright.config.ts` runs, which Playwright would leave out without a word: a list runs
 * whole or not at all. Playwright runs with `clipboardOptIn` set when `--with-clipboard` names
 * a spec, and without it otherwise.
 *
 * The same run ends with the tests that bound a time (`timedChecks.ts`), the listed specs' and
 * no others, after every other test has ended and one at a time, in the project `timed`; the
 * run fails when a test of either part does, and the timed ones run whatever the rest ended in.
 * Playwright runs that project whole, so `--grep` and its other filters of tests do not reach it.
 *
 * A run holds a lease at the machine's heavy-process gate, through `tests/heavy_gate.py`, for as
 * long as Playwright runs. The gate counts it by the number of selected specs and can give it
 * fewer workers than it asks for; with no room it exits 75 at once
 * in an agent's session, saying why, and waits elsewhere or with `HEAVY_GATE_WAIT=1`. A run
 * under `--list` runs no test, and takes no lease. The command line is read whole, and refused,
 * before the lease is asked for, so a refusal never comes after a wait for room. So is the app
 * built: a build that fails ends the run there, and a good one is kept by the content of its
 * sources, so neither the run under the lease nor a repeat after exit 75 builds it again. With
 * VALKAMA_BROWSER_STORE naming a store, the configuration narrows the run to the `server` project
 * without saying so, so the run must name it with `--project=server`, or it is refused.
 *
 * A run of more than `targetedSpecs` spec files, or a full run of the server project, is refused but as a
 * step of `python tests/run_record.py run`, which names its result directory to the command in
 * `recordVariable`: the record chain carries a result onto later commits only from a record, so
 * a run of the suite with none is a whole run again on the next commit. A list of that many specs
 * or fewer is a targeted run and goes either way, and `--list` runs no test.
 *
 * Input that means one thing is taken in each of its forms: a list file names a spec by its file
 * name, by that name without `.spec.ts` or by its path, and so does `--with-clipboard`, which also
 * takes `all`; an option of the runner's or of Playwright's that needs a value takes it after `=`
 * or as the next word (`--grep "a|b"`). A word that is no option and no option's value is refused.
 * So is a run whose options npm kept to itself because the `--` before them was lost on the way
 * (`optionsNpmTook`): without its `--specs` it would be the whole suite.
 *
 *   npm run test:browser:allowed -- --list                 what would run, and the total
 *   npm run test:browser:allowed -- --specs=<file>         the specs a file names, one a line
 *   npm run test:browser:allowed -- --with-clipboard=all   the clipboard specs as well
 *   npm run test:browser:allowed -- --workers 4            any other Playwright option
 */

/** A project of the Playwright configuration: the spec files it runs, by their absolute paths. */
export interface ProjectRule {
  name: string
  /** and none of these. */
  testIgnore: readonly RegExp[]
  /** A spec runs in the project when its path matches one of these, */
  testMatch: readonly RegExp[]
  workers?: number | string
}

interface BrowserLease {
  kind: 'browser-server' | 'browser-small' | 'browser-suite-workers'
  size: number
  want: number
}

/** What the runner reads, writes and starts, so a test can stand in for each. */
export interface RunnerIo {
  /** The configuration Playwright will load, with clipboard specs let in. */
  configuration: () => Promise<{ projects: readonly ProjectRule[]; workers?: number | string }>
  /** The environment npm started the run in, which names the options npm kept to itself. */
  environment: () => NodeJS.ProcessEnv
  /**
   * Runs Playwright with these arguments and resolves with its exit code; `clipboard` says
   * whether its configuration may select the clipboard specs, `lease` gives the size of the
   * selection Playwright runs under a lease of, or is null for no lease, and `list` is the list
   * file it runs, which its configuration reads for the timed project (`timedList`).
   */
  playwright: (
    args: readonly string[],
    clipboard: boolean,
    lease: BrowserLease | null,
    list: string,
  ) => Promise<number>
  /** Builds the app the run serves, unless it is built already; resolves with the exit code. */
  prepareApp: () => Promise<number>
  /** A list file's text, or null when there is no such file. */
  readList: (file: string) => string | null
  /** Whether the run is a step `tests/run_record.py run` records (`recordVariable`). */
  recorded: () => boolean
  say: (line: string) => void
  /**
   * Whether VALKAMA_BROWSER_STORE names a store: the configuration then runs its server project
   * alone.
   */
  storeNamed: () => boolean
  /** Every spec of the suite, by file name. */
  suiteSpecs: () => string[]
  /** Writes the list Playwright reads and returns its path. */
  writeList: (specs: readonly string[]) => string
}

/**
 * The most spec files a run outside a record may select: a targeted run names one to ten, and a
 * batch of the suite more.
 */
const targetedSpecs = 10

/** The names a list file holds: one a line, blank lines and `#` comments left out. */
function listedNames(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
}

/**
 * The spec of `specs` a name means, or undefined. A spec is named by its file name, by that name
 * without `.spec.ts`, or by a path that ends in `tests/browser/` and one of those, with either
 * slash. Each form names one file of the flat suite directory or none, so no name means two.
 */
function specNamed(name: string, specs: readonly string[]): string | undefined {
  const path = name.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
  const base = path.includes('/') ? /(?:^|\/)tests\/browser\/([^/]+)$/.exec(path)?.[1] : path
  return base === undefined
    ? undefined
    : [base, `${base}.spec.ts`].find((candidate) => specs.includes(candidate))
}

/** The clipboard specs `--with-clipboard` names; `all` names every one. */
function namedClipboardSpecs(values: readonly string[]): string[] {
  const named = values.flatMap((value) => {
    if (value === everyClipboardSpec) return clipboardSpecs
    const spec = specNamed(value, clipboardSpecs)
    if (spec === undefined)
      throw new Refusal(
        `--with-clipboard=${value} names no clipboard spec; name one of ` +
          `${clipboardSpecs.join(', ')}, or all of them with --with-clipboard=${everyClipboardSpec}`,
      )
    return [spec]
  })
  return [...new Set(named)]
}

function selectSpecs(request: Request, io: RunnerIo): string[] {
  const suite = io.suiteSpecs()
  request.withClipboard = namedClipboardSpecs(request.withClipboard)
  const allowed = (name: string) =>
    !clipboardSpecs.includes(name) || request.withClipboard.includes(name)
  if (request.listFile === undefined) return suite.filter((name) => allowed(name))
  const text = io.readList(request.listFile)
  if (text === null) throw new Refusal(`the list file ${request.listFile} does not exist`)
  const listed = [...new Set(listedNames(text))]
  if (listed.length === 0) throw new Refusal(`the list file ${request.listFile} names no spec`)
  const unknown = listed.filter((name) => specNamed(name, suite) === undefined)
  if (unknown.length > 0) {
    const example = suite.find((name) => allowed(name)) ?? suite[0]
    const such = example === undefined ? '' : `, such as ${example}`
    throw new Refusal(
      `no such spec under tests/browser: ${unknown.join(', ')}; a list file names a spec ` +
        'one a line, by its file name, that name without .spec.ts, or a path ending in ' +
        `tests/browser/ and either${such}`,
    )
  }
  const names = [...new Set(listed.map((name) => specNamed(name, suite) ?? name))]
  const clipboard = names.filter((name) => !allowed(name))
  if (clipboard.length > 0)
    throw new Refusal(
      `${clipboard.join(', ')} write the clipboard; name each with --with-clipboard=<spec name>, ` +
        `or all of them with --with-clipboard=${everyClipboardSpec}`,
    )
  return names
}

const web = fileURLToPath(new URL('../..', import.meta.url))
const listName = `allowed-specs-${randomUUID()}.txt`

function allowedListPath(): string {
  return join(web, 'test-results', String(harnessPortFor(process.env)), listName)
}
const suiteDirectory = join(web, 'tests/browser')

function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function selectProjects(
  names: readonly string[],
  projects: readonly ProjectRule[],
): readonly ProjectRule[] {
  if (names.length === 0) return projects
  const selected = new Set<ProjectRule>()
  for (const name of names) {
    const pattern = new RegExp(
      `^${name
        .split('*')
        .map((part) => literal(part))
        .join('.*')}$`,
      'i',
    )
    const matches = projects.filter((project) => pattern.test(project.name))
    if (matches.length === 0 && !name.includes('*'))
      throw new Refusal(
        `no Playwright project named "${name}"; available: ${projects.map(({ name }) => name).join(', ')}`,
      )
    for (const match of matches) selected.add(match)
  }
  if (selected.size === 0) throw new Refusal(`no Playwright project matches ${names.join(', ')}`)
  return [...selected]
}

function specRunsIn(name: string, project: ProjectRule): boolean {
  const path = join(suiteDirectory, name)
  const matches = (pattern: RegExp) => {
    pattern.lastIndex = 0
    return pattern.test(path)
  }
  return (
    project.testMatch.some((pattern) => matches(pattern)) &&
    !project.testIgnore.some((pattern) => matches(pattern))
  )
}

/** Refuses the listed specs no selected project runs, with the rule of each project. */
function refuseUnrun(unrun: readonly string[], projects: readonly ProjectRule[]): never {
  const rules = projects.map((project) => {
    const leftOut =
      project.testIgnore.length > 0 ? ` but not ${project.testIgnore.join(' or ')}` : ''
    return `${project.name} runs a path matching ${project.testMatch.join(' or ')}${leftOut}`
  })
  throw new Refusal(
    `no project of playwright.config.ts runs ${unrun.join(', ')}: ${rules.join('; ')}`,
  )
}

/** As in Playwright, a percentage is of the logical CPU count, rounded down to at least one. */
function workerCount(value: number | string): number {
  const count = typeof value === 'string' ? Number.parseInt(value, 10) : value
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Refusal(`workers must be a positive number or percentage, got "${value}"`)
  return typeof value === 'string' && value.endsWith('%')
    ? Math.max(1, Math.floor(cpus().length * (count / 100)))
    : count
}

function browserLease(
  request: Request,
  { byProject, size }: { byProject: ReadonlyMap<ProjectRule, readonly string[]>; size: number },
  configWorkers: number | string,
  store: boolean,
): BrowserLease {
  const requested = workerCount(request.workers ?? configWorkers)
  let slots = 0
  for (const [project, files] of byProject) {
    const limit = project.workers === undefined ? requested : workerCount(project.workers)
    slots += Math.min(files.length, limit)
  }
  const debug = request.playwright.some((option) => /^--debug(?:=|$)/.test(option))
  const want = debug ? 1 : Math.min(requested, size, slots)
  const ordinaryKind = size <= targetedSpecs ? 'browser-small' : 'browser-suite-workers'
  const kind = store ? 'browser-server' : ordinaryKind
  return { kind, size, want }
}

function refuseUnrecorded(request: Request, size: number, store: boolean): void {
  if (store && request.listFile === undefined)
    throw new Refusal(
      'a full server project run goes through tests/run_record.py run, so the record chain ' +
        'can carry its result: run it from web/ as python ../tests/run_record.py run ' +
        '--out <result directory> -- npm run test:browser:allowed -- --project=server, ' +
        'or name the specs with --specs=<file>',
    )
  if (size > targetedSpecs)
    throw new Refusal(
      `${size} spec files are more than a targeted run's ${targetedSpecs}, and a run ` +
        'of the suite goes through tests/run_record.py run, or the record chain will not ' +
        'carry its result onto later commits: run it from web/ as ' +
        'python ../tests/run_record.py run --out <result directory> -- ' +
        'npm run test:browser:allowed -- <these options>, ' +
        `or name at most ${targetedSpecs} specs with --specs=<file>`,
    )
}

/** Refuses a run whose options npm took: it would start as a wider run than the one asked for. */
function refuseLostOptions(argv: readonly string[], io: RunnerIo): void {
  const taken = optionsNpmTook(argv, io.environment())
  if (taken.length > 0)
    throw new Refusal(
      `npm took ${taken.join(', ')} for its own instead of passing it on, since no "--" came ` +
        'before it: give the options after one, as npm run test:browser:allowed -- ' +
        "--specs=<file>, and in PowerShell quote each one, '--', when the command goes " +
        'through another program',
    )
}

async function planRun(argv: readonly string[], io: RunnerIo) {
  refuseLostOptions(argv, io)
  const request = parseArguments(argv)
  const store = io.storeNamed()
  if (store && !request.projects.some((name) => name.toLowerCase() === 'server'))
    throw new Refusal(
      'VALKAMA_BROWSER_STORE names a store, and under it Playwright runs only the server ' +
        'project without saying so: name it with --project=server',
    )
  const candidates = selectSpecs(request, io)
  const configuration = await io.configuration()
  const projects = selectProjects(request.projects, configuration.projects)
  const selection = new Map(
    projects.map((project) => [project, candidates.filter((name) => specRunsIn(name, project))]),
  )
  const matched = new Set([...selection.values()].flat())
  const specs = candidates.filter((name) => matched.has(name))
  if (request.listFile !== undefined && specs.length !== candidates.length)
    refuseUnrun(
      candidates.filter((name) => !matched.has(name)),
      projects,
    )
  if (specs.length === 0) throw new Refusal('the list of specs to run is empty')
  const listOnly = request.playwright.includes('--list')
  const recorded = !listOnly && io.recorded()
  if (!listOnly && !recorded) refuseUnrecorded(request, specs.length, store)
  const lease = listOnly
    ? null
    : browserLease(
        request,
        { byProject: selection, size: specs.length },
        configuration.workers ?? '50%',
        store,
      )
  const reportProjectSpecs =
    recorded && !store && request.projects.length > 0 && request.listFile === undefined
  return { request, specs, lease, reportProjectSpecs }
}

/** Runs the request and resolves with the exit code; a refusal starts nothing and is 2. */
export async function runAllowed(argv: readonly string[], io: RunnerIo): Promise<number> {
  let planned: Awaited<ReturnType<typeof planRun>>
  try {
    planned = await planRun(argv, io)
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    io.say(`Refused, no test ran: ${error.message}`)
    return 2
  }
  const { request, specs, lease, reportProjectSpecs } = planned
  const left = clipboardSpecs.filter((name) => !specs.includes(name))
  io.say(`${specs.length} spec files; clipboard specs left out: ${left.join(', ') || 'none'}`)
  if (reportProjectSpecs) io.say(`Named project spec files: ${specs.join(', ')}`)
  if (lease !== null) {
    const failed = await io.prepareApp()
    if (failed !== 0) {
      io.say('No test ran: the app did not build')
      return failed
    }
  }
  // The summary last: its line of the specs not passed ends the run.
  const reporters = ['caseRecord.ts', 'runSummary.ts'].map((name) =>
    fileURLToPath(new URL(name, import.meta.url)),
  )
  const list = io.writeList(specs)
  const projectFlags = request.projects.map((name) => `--project=${name}`)
  const workerFlags = request.workers === undefined ? [] : [`--workers=${request.workers}`]
  return io.playwright(
    [
      'test',
      `--test-list=${list}`,
      `--reporter=${['line', ...reporters].join(',')}`,
      ...projectFlags,
      ...request.playwright,
      ...workerFlags,
    ],
    request.withClipboard.length > 0,
    lease,
    list,
  )
}

/**
 * The environment Playwright runs in: this one, with `clipboardOptIn` set to `1` when the run
 * may select a clipboard spec and removed when it may not, whatever the caller's shell held, and
 * `timedList` naming the list file the run runs.
 */
export function playwrightEnvironment(
  base: NodeJS.ProcessEnv,
  clipboard: boolean,
  list: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, [clipboardOptIn]: '1', [timedList]: list }
  if (!clipboard) delete env[clipboardOptIn]
  return env
}

type Pattern = PlaywrightTestConfig['testMatch']

/** A configuration's patterns as RegExps; a glob the runner cannot check against is refused. */
function patterns(project: string, pattern: Pattern = []): RegExp[] {
  return [pattern].flat().map((one) => {
    if (one instanceof RegExp) return one
    throw new Refusal(
      `project ${project} selects specs by ${String(one)}, and the runner checks a list ` +
        'only against RegExps',
    )
  })
}

/**
 * The projects of `playwright.config.ts`, loaded in this process's environment as Playwright
 * will load it, but with the clipboard specs let in: the runner refuses those itself, by
 * `--with-clipboard`, and sets the variable for Playwright only when one is named.
 */
async function loadConfiguration(): ReturnType<RunnerIo['configuration']> {
  const shell = process.env[clipboardOptIn]
  const originalList = process.env[timedList]
  process.env[clipboardOptIn] = '1'
  delete process.env[timedList]
  let loaded: { default: PlaywrightTestConfig }
  try {
    loaded = await import('../../playwright.config.ts')
  } finally {
    if (shell === undefined) delete process.env[clipboardOptIn]
    else process.env[clipboardOptIn] = shell
    if (originalList !== undefined) process.env[timedList] = originalList
  }
  const config = loaded.default
  const projects = (config.projects ?? [config]).map((project, index) => {
    const name = project.name ?? `#${index + 1}`
    return {
      name,
      workers: project.workers,
      testMatch: patterns(
        name,
        project.testMatch ?? config.testMatch ?? "Playwright's default glob",
      ),
      testIgnore: patterns(name, project.testIgnore ?? config.testIgnore),
    }
  })
  return { projects, workers: config.workers }
}

/** The real file system and Playwright, run from `web/` with this process's Node. */
export const realIo: RunnerIo = {
  playwright: (args, clipboard, lease, list) => {
    const options =
      lease === null
        ? args
        : [...args.filter((option) => !option.startsWith('--workers=')), '--workers={k}']
    const command = [
      process.execPath,
      join(web, 'node_modules/@playwright/test/cli.js'),
      ...options,
    ]
    const run = lease === null ? command : lockedCommand(lease.kind, command, lease)
    return spawnInherited(run, {
      cwd: web,
      env: playwrightEnvironment(process.env, clipboard, list),
    })
  },
  configuration: loadConfiguration,
  environment: () => process.env,
  // In a process of its own, because Vite sets NODE_ENV in the one it builds in.
  prepareApp: () =>
    spawnInherited(
      [process.execPath, fileURLToPath(new URL('prepareBrowserApp.ts', import.meta.url))],
      { cwd: web, env: process.env },
    ),
  readList: (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null),
  recorded: () => Boolean(process.env[recordVariable]),
  say: (line) => process.stdout.write(`${line}\n`),
  storeNamed: () => serverStore() !== null,
  suiteSpecs: () => readdirSync(suiteDirectory).filter((name) => name.endsWith('.spec.ts')),
  writeList: (specs) => {
    // Beside this port's results rather than in them: Playwright empties those when it starts.
    const file = allowedListPath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${specs.join('\n')}\n`, { flag: 'wx' })
    return file
  },
}

async function main(args: string[]): Promise<number> {
  if (process.env[portVariable] === undefined && !args.includes('--list')) {
    const port = await settleHarnessPort(process.env)
    realIo.say(`Browser ports: ${port} (harness), ${port + 1} (app)`)
  }
  try {
    return await runAllowed(args, realIo)
  } finally {
    rmSync(allowedListPath(), { force: true })
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
