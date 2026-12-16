'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { fetchSessionContext } = require('./open_plan_request')
const { EDITORS, editorExecutable, findExecutable, programOnPath } = require('./opener_catalog')

// Carrying out what a click on a session, a file or a folder opens.
//
// The page names only its target and the owner's settings. Where it goes is the
// server's plan (`GET /api/open-plan`), which this side fetches itself, checks
// step by step against closed lists, and only then carries out. Nothing the page
// sends becomes a link, a program or an argument, so a compromised page can ask
// for no more than a click in the app could. The one exception is the owner's
// own command, which has no step in the plan and is carried out here as before.

// A leading letter or digit: an id that began with `-` would reach a command line as a flag.
const SESSION_ID = /^[0-9A-Za-z][0-9A-Za-z._:-]{3,127}$/
/** What the settings may name, for the fallback and for "always open in". */
const OPEN_PLACES = Object.freeze([
  'vscode',
  'vscode-insiders',
  'cursor',
  'windsurf',
  'terminal',
  'claude-desktop',
  'codex-app',
])
const SCHEMES = Object.freeze([...EDITORS, 'claude', 'codex', 'claude-cli'])
/** Every reason an `explain` step can give, as the server's planner names them. */
const REASONS = Object.freeze([
  'no-session',
  'invalid-session',
  'unsupported-client',
  'gone',
  'live-headless',
  'live-in-terminal',
  'live-elsewhere',
  'no-folder',
  'not-installed',
  'path-refused',
])
/** Why this side opened nothing; the page has words for each, and never an exception's text. */
const REFUSALS = Object.freeze([
  'not-app',
  'invalid-request',
  'plan-unavailable',
  'invalid-plan',
  'invalid-step',
  'not-installed',
  'launch-failed',
  'no-folder',
  'no-command',
])
/** Each client's CLI, found by name; `host` is what a refusal says is not installed. */
const RESUME = Object.freeze({
  claude: { program: 'claude.exe', host: 'claude-cli', args: (id) => ['--resume', id] },
  codex: { program: 'codex.exe', host: 'codex-app', args: (id) => ['resume', id] },
})
const COPY_TEXT = /^(?:cd "([^"]*)" && )?(?:claude --resume|codex resume|claude --desktop --resume) [0-9A-Za-z][0-9A-Za-z._:-]{3,127}$/
/** What a person's shell would still read inside double quotes, or a backslash before the closing one. */
const ACTIVE_IN_QUOTES = /["$`%]|\\$/
const DETAIL = Object.freeze({
  host: (value) => typeof value === 'string' && /^[a-z][a-z-]{0,31}$/.test(value),
  archived: (value) => typeof value === 'boolean',
  code: (value) => typeof value === 'string' && /^[a-z_]{1,32}$/.test(value),
  silent_since: (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T[\dZ:.+-]{1,30}$/.test(value),
})
const CONTROL = /[\u0000-\u001f\u007f]/
const MAX_STEPS = 8
const MAX_LINK = 4096
const MAX_COMMAND = 400
const MAX_TEXT = 1024
const MAX_COPIED = 400
/**
 * How long after a window opens before a link is sent, so it reaches that window. No editor
 * command waits for a window to be ready: `--wait` is about files being closed, and a link
 * takes no window. A link goes to the window the editor holds active and waits there for
 * that window to load, so this has only to cover the focus reaching a window that was
 * already open, which takes the system a moment. A miss starts an empty conversation in the
 * window before it, and pressing again cures that, since the right window is open by then.
 */
const PAUSE_MS = 500
/**
 * A running editor's second instance exits once its window is open. A first one stays for as
 * long as the editor does, so past this the editor is taken to be starting with that window.
 */
const WINDOW_WAIT_MS = 5000

class Refusal extends Error {
  constructor(reason, detail = {}) {
    super(reason)
    this.reason = reason
    this.detail = detail
  }
}

function sessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value)
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function onlyKeys(value, allowed) {
  return plainObject(value) && Object.keys(value).every((key) => allowed.includes(key))
}

function text(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !CONTROL.test(value)
}

function choice(value) {
  return value === undefined || value === '' || OPEN_PLACES.includes(value)
}

/**
 * The page's request, reduced to the query the plan is asked with, or null.
 *
 * `{session, fallback?, always?, step?}`, `{path: {kind, project, path, line?},
 * fallback?, step?}` or the owner's command `{session, command}`; any other key,
 * a URL, an argv or an opener included, refuses the whole request.
 */
function parseRequest(raw) {
  if (!plainObject(raw)) return null
  const step = raw.step
  if (step !== undefined && !(Number.isInteger(step) && step >= 0 && step < MAX_STEPS)) return null
  if (Object.hasOwn(raw, 'command')) {
    if (!onlyKeys(raw, ['session', 'command']) || !sessionId(raw.session)) return null
    if (typeof raw.command !== 'string') return null
    return { custom: raw.command, query: { target: 'session', session: raw.session } }
  }
  if (Object.hasOwn(raw, 'session')) {
    if (!onlyKeys(raw, ['session', 'fallback', 'always', 'step'])) return null
    if (!sessionId(raw.session) || !choice(raw.fallback) || !choice(raw.always)) {
      return null
    }
    const query = { target: 'session', session: raw.session }
    if (raw.fallback) query.fallback = raw.fallback
    if (raw.always) query.always = raw.always
    return { step, query, session: true }
  }
  if (!onlyKeys(raw, ['path', 'fallback', 'step']) || !choice(raw.fallback)) return null
  const target = raw.path
  if (!onlyKeys(target, ['kind', 'project', 'path', 'line'])) return null
  if (target.kind !== 'file' && target.kind !== 'folder') return null
  if (!text(target.project, 256) || !text(target.path, MAX_TEXT)) return null
  const line = target.line
  if (line !== undefined && line !== null) {
    if (target.kind !== 'file' || !Number.isInteger(line) || line < 1 || line > 999999999) {
      return null
    }
  }
  const query = { target: target.kind, project: target.project, path: target.path }
  if (line) query.line = String(line)
  if (raw.fallback) query.fallback = raw.fallback
  return { step, query, session: false }
}

/**
 * Whether a folder or a file's path is taken as a plan writes it: on a drive, so no
 * network or device path; no `..` segment; no control character; at most
 * `MAX_TEXT` characters. A `terminal` folder also holds no `;`: Windows Terminal
 * reads one anywhere on its command line as the start of another command, so a
 * folder named with one would run what follows it. `server/session_open.py`
 * (`_written_folder`) holds the same rule, and both read
 * `tests/fixtures/folder-samples.json`, so the server offers no folder this side refuses.
 */
function writtenFolder(folder, { terminal = false } = {}) {
  if (!text(folder, MAX_TEXT) || !/^[A-Za-z]:[\\/]/.test(folder)) return false
  if (terminal && folder.includes(';')) return false
  return !folder.split(/[\\/]/).includes('..')
}

/**
 * Whether a command to copy is one the plan may give: a resume, led into a folder only
 * where the terminal rule takes it and a shell would read it as written.
 * `server/session_open.py` (`_copied_command`) holds the same rule and reads the `pasted`
 * samples in the same file. The text reaches a person's terminal, so it is held to this.
 */
function copyableCommand(command) {
  if (typeof command !== 'string' || command.length > MAX_COPIED) return false
  const found = COPY_TEXT.exec(command)
  if (!found) return false
  const folder = found[1]
  return folder === undefined || (writtenFolder(folder, { terminal: true }) && !ACTIVE_IN_QUOTES.test(folder))
}

/** An existing local folder the rule above takes. */
function usableFolder(folder, isDirectory, options) {
  return writtenFolder(folder, options) && isDirectory(folder)
}

function usableFile(file, isFile) {
  return writtenFolder(file) && isFile(file)
}

function exactly(step, keys) {
  const present = Object.keys(step)
  return present.length === keys.length && keys.every((key) => Object.hasOwn(step, key))
}

/** Whether one step is a step this side carries out, with every field as the contract says. */
function validStep(step, checks) {
  if (!plainObject(step)) return false
  switch (step.kind) {
    case 'focus-folder':
      return (
        exactly(step, ['kind', 'ide', 'folder']) &&
        EDITORS.includes(step.ide) &&
        usableFolder(step.folder, checks.isDirectory)
      )
    case 'open-link':
      return (
        exactly(step, ['kind', 'scheme', 'link']) &&
        SCHEMES.includes(step.scheme) &&
        text(step.link, MAX_LINK) &&
        !/\s/.test(step.link) &&
        step.link.startsWith(`${step.scheme}://`)
      )
    case 'resume-in-terminal':
      return (
        exactly(step, ['kind', 'client', 'session', 'folder']) &&
        Object.hasOwn(RESUME, step.client) &&
        sessionId(step.session) &&
        usableFolder(step.folder, checks.isDirectory, { terminal: true })
      )
    case 'desktop-resume':
      return exactly(step, ['kind', 'session']) && sessionId(step.session)
    case 'open-file':
      return (
        exactly(step, ['kind', 'ide', 'path', 'line']) &&
        EDITORS.includes(step.ide) &&
        (step.line === null || (Number.isInteger(step.line) && step.line > 0)) &&
        usableFile(step.path, checks.isFile)
      )
    case 'copy':
      return exactly(step, ['kind', 'text']) && copyableCommand(step.text)
    case 'explain':
      return (
        REASONS.includes(step.reason) &&
        Object.keys(step).every(
          (key) => key === 'kind' || key === 'reason' || (Object.hasOwn(DETAIL, key) && DETAIL[key](step[key])),
        )
      )
    default:
      return false
  }
}

/** The plan's steps when every one of them passes, or null: one bad step and nothing runs. */
function validPlan(plan, checks) {
  if (!plainObject(plan) || plan.surface !== 'desktop' || !Array.isArray(plan.steps)) return null
  if (plan.steps.length === 0 || plan.steps.length > MAX_STEPS) return null
  return plan.steps.every((step) => validStep(step, checks)) ? plan.steps : null
}

/** The environment a started program gets: never told to run as plain Node. */
function childEnvironment(env) {
  const copy = { ...env }
  delete copy.ELECTRON_RUN_AS_NODE
  return copy
}

/**
 * Start one program. With `waitMs` it resolves once the program exits, or after that long
 * if it is still running; without, once it has started.
 */
function launch(context, file, args, { cwd, hidden = false, waitMs = 0 }) {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer = null
    let child
    const settle = (outcome, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      child?.unref?.()
      outcome(value)
    }
    try {
      child = context.spawn(file, args, {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: hidden,
        env: childEnvironment(context.env),
      })
    } catch (error) {
      reject(error)
      return
    }
    child.once('error', (error) => settle(reject, error))
    child.once('spawn', () => {
      if (!waitMs) settle(resolve)
      else timer = setTimeout(() => settle(resolve), waitMs)
    })
    if (waitMs) child.once('exit', () => settle(resolve))
  })
}

async function runStep(step, context, linkFollows) {
  if (step.kind === 'explain') return
  if (step.kind === 'open-link') {
    await context.shell.openExternal(step.link)
    return
  }
  if (step.kind === 'copy') {
    context.clipboard.writeText(step.text)
    return
  }
  if (step.kind === 'focus-folder') {
    const editor = context.editorExecutable(step.ide)
    if (!editor) throw new Refusal('not-installed', { host: step.ide })
    const waitMs = linkFollows ? context.windowWaitMs : 0
    await launch(context, editor, [step.folder], { cwd: step.folder, waitMs })
    if (linkFollows) await context.sleep(PAUSE_MS)
    return
  }
  if (step.kind === 'open-file') {
    const editor = context.editorExecutable(step.ide)
    if (!editor) throw new Refusal('not-installed', { host: step.ide })
    const target = step.line ? `${step.path}:${step.line}` : step.path
    await launch(context, editor, ['-g', target], { cwd: path.dirname(step.path) })
    return
  }
  if (step.kind === 'resume-in-terminal') {
    const terminal = context.findExecutable('wt.exe')
    if (!terminal) throw new Refusal('not-installed', { host: 'terminal' })
    const resume = RESUME[step.client]
    const client = context.findExecutable(resume.program)
    if (!client) throw new Refusal('not-installed', { host: resume.host })
    // `cmd` looks for a bare name in its current folder before the PATH, and that folder
    // is the session's repository, where a `claude.cmd` would run in the client's place.
    // So each program goes by its full path, and nothing starts in the folder but the tab,
    // which `-d` names.
    const shell = path.win32.join(context.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
    const argv = ['-d', step.folder, shell, '/k', client, ...resume.args(step.session)]
    await launch(context, terminal, argv, { cwd: context.home })
    return
  }
  // desktop-resume: the CLI hands the session to Claude Desktop, with no window of its own.
  const cli = context.findExecutable('claude.exe')
  if (!cli) throw new Refusal('not-installed', { host: 'claude-cli' })
  await launch(context, cli, ['--desktop', '--resume', step.session], {
    cwd: context.home,
    hidden: true,
  })
}

function refused(reason, extra = {}) {
  return { ok: false, mode: 'refused', reason, next: null, ...extra }
}

function explained(step, plan, next) {
  const { kind: _kind, ...detail } = step
  return { ok: false, mode: 'explained', ...detail, next, plan }
}

async function fetchPlan(context, query) {
  const answer = await context.fetchPlan({ ...query, surface: 'desktop' })
  if (answer?.status !== 200) {
    context.log('open-plan-refused', { status: answer?.status ?? 0 })
    return null
  }
  try {
    const plan = JSON.parse(answer.body)
    return plainObject(plan) ? plan : null
  } catch {
    return null
  }
}

/** Whether a plan offers to resume a session on the strength of its silence alone. */
function offersResume(plan) {
  return (
    Array.isArray(plan.steps) &&
    plan.steps.some((step) => plainObject(step) && step.silent_since !== undefined)
  )
}

/**
 * The plan, asked again with the process's own state when Claude Code's
 * registry of running sessions says otherwise than the server's row (D3). A row
 * that agrees still gets asked when the plan offers to resume on silence alone:
 * the server offers that only because it has not heard the process is alive, and
 * the plan it then answers has no such step, so the click names one that is not there.
 */
async function planWithLiveness(context, parsed) {
  const plan = await fetchPlan(context, parsed.query)
  if (!plan || !parsed.session || plan.client !== 'claude') return plan
  if (plan.state !== 'live' && plan.state !== 'ended') return plan
  const session = plan.target?.session
  if (!sessionId(session)) return plan
  const verdict = context.liveness(session)
  if (verdict !== 'live' && verdict !== 'ended') return plan
  if (verdict === plan.state && !offersResume(plan)) return plan
  return fetchPlan(context, { ...parsed.query, liveness: verdict })
}

/**
 * Split the owner's template into argv, honoring double quotes, then substitute
 * `{session}`, `{cwd}` (the mapped root) and `{session_cwd}` (the session's folder).
 * The page's copy for a browser (`web/src/features/session-open/openPlan.ts`) is the
 * same rule: both read `web/tests/fixtures/custom-command-samples.json`.
 */
function customArgv(template, values) {
  const tokens = template.match(/"[^"]*"|\S+/g) || []
  return tokens
    .map((token) => (token.startsWith('"') && token.endsWith('"') ? token.slice(1, -1) : token))
    .map((token) =>
      token.replaceAll(/\{(session|cwd|session_cwd)\}/g, (_, field) => values[field]),
    )
    .filter((token) => token.length > 0)
}

/**
 * The root the session's planning space is mapped to, as the server resolved it for
 * `GET /api/session`; '' when it is not mapped or is no folder the terminal's rule takes.
 */
async function mappedRoot(context, session, checks) {
  const answer = await context.fetchSession(session)
  if (answer?.status !== 200) return ''
  let found
  try {
    found = JSON.parse(answer.body)
  } catch {
    return ''
  }
  const root = plainObject(found) && plainObject(found.space_root) ? found.space_root : {}
  const folder = root.status === 'mapped' && root.resource_ref ? root.canonical_root : ''
  return usableFolder(folder, checks.isDirectory, { terminal: true }) ? folder : ''
}

async function runCustom(context, parsed, checks) {
  const template = parsed.custom.trim()
  if (!template || template.length > MAX_COMMAND) return refused('no-command')
  const plan = await fetchPlan(context, parsed.query)
  if (!plan) return refused('plan-unavailable')
  const session = plan.target?.session
  if (plan.state === 'none' || plan.state === 'gone' || !sessionId(session)) {
    const first = Array.isArray(plan.steps) ? plan.steps[0] : null
    return validStep(first, checks) && first.kind === 'explain'
      ? explained(first, plan, null)
      : refused('invalid-plan')
  }
  const steps = Array.isArray(plan.steps) ? plan.steps : []
  // Held to the terminal's rule: the owner's command may start Windows Terminal itself.
  const folder =
    steps
      .map((step) => (plainObject(step) ? step.folder : ''))
      .find((candidate) => usableFolder(candidate, checks.isDirectory, { terminal: true })) || ''
  const root = template.includes('{cwd}') ? await mappedRoot(context, session, checks) : ''
  // An empty folder would change what the command means, so it is refused, as the page does.
  if ((template.includes('{cwd}') && !root) || (template.includes('{session_cwd}') && !folder)) {
    return refused('no-folder')
  }
  const argv = customArgv(template, { session, cwd: root, session_cwd: folder })
  if (!argv.length) return refused('no-command')
  // A bare name is found on the PATH here, so the folder the command starts in,
  // a repository, cannot supply a program of that name. A path the owner wrote stands.
  const program = /[\\/:]/.test(argv[0])
    ? argv[0]
    : context.programOnPath(argv[0], { env: context.env })
  if (!program) {
    context.log('open-session-failed', { step: 'custom', error: 'not on the PATH' })
    return refused('launch-failed')
  }
  try {
    await launch(context, program, argv.slice(1), { cwd: folder || context.home })
  } catch (failure) {
    context.log('open-session-failed', { step: 'custom', error: failure?.message })
    return refused('launch-failed')
  }
  return { ok: true, mode: 'opened', next: null, plan }
}

function defaultIsDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

function defaultIsFile(file) {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * One click from the page. `step` names a step of the server's plan to carry
 * out on its own: a plan that is not `one_action` takes one action from the
 * person per step, and the answer's `next` says which step that is.
 */
async function openSessionRequest(options) {
  const { senderUrl, appUrl, request } = options
  if (typeof senderUrl !== 'string' || !senderUrl.startsWith(appUrl)) return refused('not-app')
  const context = {
    shell: options.shell,
    clipboard: options.clipboard,
    spawn: options.spawn,
    fetchPlan: options.fetchPlan,
    fetchSession: options.fetchSession || ((session) => fetchSessionContext(appUrl, session)),
    liveness: options.liveness || (() => ''),
    editorExecutable: options.editorExecutable || editorExecutable,
    findExecutable: options.findExecutable || findExecutable,
    programOnPath: options.programOnPath || programOnPath,
    sleep: options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    log: options.log || (() => {}),
    env: options.env || process.env,
    home: options.home || os.homedir(),
    windowWaitMs: options.windowWaitMs || WINDOW_WAIT_MS,
  }
  const checks = {
    isDirectory: options.isDirectory || defaultIsDirectory,
    isFile: options.isFile || defaultIsFile,
  }
  const parsed = parseRequest(request)
  if (!parsed) return refused('invalid-request')
  if (parsed.custom !== undefined) return runCustom(context, parsed, checks)

  const plan = await planWithLiveness(context, parsed)
  if (!plan) return refused('plan-unavailable')
  const steps = validPlan(plan, checks)
  if (!steps) {
    const failing = Array.isArray(plan.steps)
      ? plan.steps.find((step) => !validStep(step, checks))
      : null
    context.log('open-plan-invalid', { step: plainObject(failing) ? String(failing.kind) : '' })
    return refused('invalid-plan')
  }
  const start = parsed.step ?? 0
  if (start >= steps.length) return refused('invalid-step', { plan })
  const end = parsed.step === undefined && plan.one_action === true ? steps.length : start + 1
  const nextOf = (index) => (index < steps.length ? index : null)

  for (let index = start; index < end; index += 1) {
    const step = steps[index]
    if (step.kind === 'explain') return explained(step, plan, nextOf(index + 1))
    try {
      await runStep(step, context, index + 1 < end && steps[index + 1].kind === 'open-link')
    } catch (failure) {
      if (failure instanceof Refusal) return refused(failure.reason, { ...failure.detail, plan })
      context.log('open-session-failed', { step: step.kind, error: failure?.message })
      return refused('launch-failed', { plan })
    }
  }
  const last = steps[end - 1]
  if (last.kind === 'copy') {
    return { ok: true, mode: 'copied', command: last.text, next: nextOf(end), plan }
  }
  return { ok: true, mode: 'opened', next: nextOf(end), plan }
}

module.exports = {
  OPEN_PLACES,
  PAUSE_MS,
  REASONS,
  REFUSALS,
  SCHEMES,
  SESSION_ID,
  copyableCommand,
  customArgv,
  openSessionRequest,
  parseRequest,
  validPlan,
  writtenFolder,
}
