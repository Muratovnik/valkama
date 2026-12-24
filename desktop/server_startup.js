'use strict'

// How the window gets a server. Whether the managed server is running, whether
// it may be reused, restarted or started is decided in one place, the launcher's
// `launcher ensure-listener`, which the tray asks too: two deciders, each reading
// the port at a different moment of the same startup, once ended in a "Restart
// it now?" aimed at the server this app had just started, and two copies of the
// decision had drifted apart.
//
// This app runs that command as a child it owns, with `--serve`: when the port
// is free, the same process holds it and becomes the server, so the server ends
// with the app and its last words reach this window. What is left here is
// acting on the answer: reuse, wait for the child to serve, offer the restart,
// or say why not.
//
// Every effect is passed in, so the sequence is testable as it runs.

const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { parseJsonObject, runtimeMatches } = require('./runtime_contract')

const READY_POLL_MS = 1000
const READY_PROBE_MS = 500
const READY_TIMEOUT_MS = 60000
// The decision itself: reading the port, waiting for a managed listener that is
// still loading (LOADING_SECONDS in server/listener_ensure.py), at most one stop and
// the wait for the port to be let go. Serving afterwards has a wait of its own.
const DECISION_TIMEOUT_MS = 60000
// One outcome line is a few hundred bytes; a stream that says more is not one.
const OUTCOME_LIMIT = 1024 * 1024
const TAIL_CHARS = 4000
const execute = promisify(execFile)

/** One non-interactive launcher query. The long-lived server uses its own pipe. */
async function runJsonProcess(command, args, { timeout = 10000, maxBuffer = 1024 * 1024 } = {}) {
  try {
    // Collect bytes, so a multibyte character counts against the bound on
    // either pipe. execFile closes both pipes and stops the child on overflow.
    const { stdout, stderr } = await execute(command, args, {
      windowsHide: true,
      encoding: 'buffer',
      timeout,
      maxBuffer,
      killSignal: 'SIGKILL',
    })
    const payload = parseJsonObject(stdout)
    if (payload) return { payload, detail: '' }
    const detail = (stderr.toString() || stdout.toString()).trim().slice(-4000)
    return { payload: null, detail: detail || 'the launcher returned no JSON object' }
  } catch (error) {
    let detail = String(error.stderr || '').trim() || error.message
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      detail = 'launcher output exceeded ' + maxBuffer + ' bytes'
    } else if (error.killed) {
      detail = 'launcher query timed out after ' + timeout + ' ms'
    }
    return { payload: null, detail: detail.slice(-4000) }
  }
}

/**
 * Read a running `launcher ensure-listener --serve` child.
 *
 * Its first line on stdout is the outcome, and everything after it is the
 * server's, drained for its whole life so a pipe can never fill and stall it.
 * Its stderr carries the decision's events, one JSON object a line, which go to
 * the log, then the server's own words: the line it prints once it is bound is
 * the readiness signal, and the last lines before an early exit are the failure
 * the owner needs to read.
 */
function watchEnsure(child, { marker, log = () => {} }) {
  let tail = ''
  let pending = ''
  let announce
  let answer
  let stdout = Buffer.alloc(0)
  let answered = false
  const announced = new Promise((resolve) => {
    announce = resolve
  })
  const outcome = new Promise((resolve) => {
    answer = (value) => {
      if (answered) return
      answered = true
      resolve(value)
    }
  })
  child.stdout.on('data', (chunk) => {
    if (answered) return
    stdout = Buffer.concat([stdout, chunk])
    const end = stdout.indexOf(10)
    if ((end < 0 ? stdout.length : end) > OUTCOME_LIMIT) {
      answer(null)
      child.kill()
    } else if (end >= 0) {
      answer(parseJsonObject(stdout.subarray(0, end).toString('utf8')))
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    tail = (tail + chunk).slice(-TAIL_CHARS)
    if (tail.includes(marker)) announce()
    pending += chunk
    const lines = pending.split('\n')
    pending = lines.pop().slice(-TAIL_CHARS)
    for (const line of lines) {
      const event = line.startsWith('{"') ? parseJsonObject(line) : null
      if (event && typeof event.event === 'string') {
        const { event: name, ...fields } = event
        log('launcher-' + name, fields)
      }
    }
  })
  const exited = new Promise((resolve) => {
    // The last line can still be in the pipe when the child emits exit.
    child.once('close', (code, signal) => resolve({ code, signal }))
    child.once('error', (error) => resolve({ code: null, error: error.message }))
  })
  void exited.then(() => answer(null))
  return {
    pid: child.pid,
    outcome,
    announced,
    exited,
    isAlive: () => child.exitCode === null && child.signalCode === null,
    tail: () => tail.trim(),
    kill: () => child.kill(),
  }
}

function failed(kind, detail) {
  return { ok: false, phase: 'failed', kind, detail: String(detail || '').trim() }
}

const LAUNCHER_REMEDY = 'Run "python valkama.py launcher install" from the current checkout.'

/**
 * Wait for the child this app started to serve the expected runtime.
 *
 * The child is trusted because it is ours: a live process plus a matching
 * `/api/runtime` answer is readiness, and no ownership query runs on this
 * path. The server announces its listener on stderr the moment it serves, so
 * the first probe is aimed at that moment; a slow poll covers a release that
 * does not announce. The child exiting first -- a store it could not open --
 * is the error path, with its last words.
 */
async function awaitChild(deps, child, expected, timeoutMs) {
  const deadline = deps.now() + timeoutMs
  const exited = child.exited.then((exit) => ({ exit }))
  let announced = child.announced.then(() => ({ announced: true }))
  const exitedFailure = (exit) =>
    failed(
      'server-exited',
      [
        `the Valkama server exited${exit?.code === null || exit?.code === undefined ? '' : ` with code ${exit.code}`} before it was ready`,
        exit?.error || '',
        child.tail(),
      ]
        .filter(Boolean)
        .join('\n'),
    )
  while (deps.now() < deadline) {
    const woke = await Promise.race([
      exited,
      announced,
      deps.sleep(READY_POLL_MS).then(() => ({ tick: true })),
    ])
    if (woke.exit) return exitedFailure(woke.exit)
    if (woke.announced) announced = new Promise(() => {})
    const observed = await deps.probe(READY_PROBE_MS)
    if (!child.isAlive()) return exitedFailure(await child.exited)
    if (observed.reachable && runtimeMatches(expected, observed.payload)) {
      return { ok: true, mode: 'started', pid: child.pid }
    }
  }
  child.kill()
  return failed(
    'timeout',
    `the Valkama server did not expose the expected runtime identity within ${Math.round(timeoutMs / 1000)} s\n${child.tail()}`,
  )
}

/** The launcher's answer, or a failure naming why there is none. */
async function readOutcome(deps, child) {
  const timedOut = new Promise((resolve) => {
    void deps.sleep(DECISION_TIMEOUT_MS).then(() => resolve({ timedOut: true }))
  })
  // A malformed line can precede a stall. Collect exit details under the same deadline.
  const decision = child.outcome.then(async (answer) =>
    answer ? { answer } : { exit: await child.exited },
  )
  const { answer, exit, timedOut: expired } = await Promise.race([decision, timedOut])
  if (expired) {
    child.kill()
    return {
      failure: failed(
        'unverified',
        `the launcher did not decide within ${DECISION_TIMEOUT_MS / 1000} s\n${child.tail()}`,
      ),
    }
  }
  if (!answer) {
    // An answer that never came is most often a pinned release from before
    // the command, which refuses it: reinstalling the launcher is the remedy.
    const code = exit?.code === null || exit?.code === undefined ? '' : ` with code ${exit.code}`
    return {
      failure: failed(
        'launcher',
        [`the launcher ended${code} without an answer`, exit?.error || '', child.tail(), LAUNCHER_REMEDY]
          .filter(Boolean)
          .join('\n'),
      ),
    }
  }
  if (answer.port !== deps.port) {
    child.kill()
    return { failure: failed('unverified', 'the launcher did not confirm the requested listener port') }
  }
  return { answer }
}

/**
 * Find or start the server the window will load.
 *
 * Answers `{ ok: true, mode: 'reused' | 'started' }`, `{ phase: 'stale' }` for
 * a managed listener of another runtime or one that did not say which it has
 * (the restart is offered, never taken unasked), or `{ phase: 'failed', kind }`.
 */
async function establishServer(
  deps,
  { allowRestart = false, expectedOwner = null, readyTimeoutMs = READY_TIMEOUT_MS } = {},
) {
  if (!deps.launcher) return failed('launcher', `${deps.bootstrapDetail}. ${LAUNCHER_REMEDY}`)
  const child = deps.spawnEnsure({ restart: allowRestart ? 'stale' : null, expectedOwner })
  deps.log('ensure-spawned', { pid: child.pid, restart: allowRestart })
  const { answer, failure } = await readOutcome(deps, child)
  if (failure) return failure
  deps.log('decided', { outcome: answer.outcome, kind: answer.kind, pid: answer.pid })
  switch (answer.outcome) {
    case 'serving':
      if (!runtimeMatches(answer.runtime, answer.runtime)) {
        child.kill()
        return failed('runtime', 'the managed launcher returned a malformed runtime identity')
      }
      return awaitChild(deps, child, answer.runtime, readyTimeoutMs)
    case 'reused':
    case 'started':
      return { ok: true, mode: answer.outcome, pid: answer.pid }
    case 'stale':
      return {
        ok: false,
        phase: 'stale',
        owner: answer.owner,
        reasons: answer.reasons,
        detail: answer.detail,
      }
    case 'failed':
      return failed(
        answer.kind,
        answer.kind === 'launcher' ? `${answer.detail}. ${LAUNCHER_REMEDY}` : answer.detail,
      )
    default:
      return failed('unverified', 'the launcher answered an outcome this app does not know')
  }
}

/** After the UI is up: does the port belong to the child this app started? */
async function verifyStartedOwnership(deps, pid) {
  const reading = await deps.readOwnership()
  const state = reading.payload?.state || 'unavailable'
  return {
    verified: state === 'managed' && reading.payload.pid === pid,
    state,
    pid: reading.payload?.pid,
    detail: reading.payload?.detail || reading.detail || '',
  }
}

module.exports = { establishServer, runJsonProcess, verifyStartedOwnership, watchEnsure }
