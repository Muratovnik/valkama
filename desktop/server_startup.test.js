'use strict'

/**
 * Acting on the launcher's answer, run against fake effects.
 *
 * The decision itself -- reuse, start, restart, refuse -- is the launcher's
 * (`tests/test_listener_ensure.py`). What is protected here: the app asks for a
 * restart only when the owner did, and narrows it to the listener the owner saw;
 * an answer for another port, or no answer at all, never authorizes a window;
 * the child that serves is trusted on its own answer and its early exit is the
 * error path, with its last words.
 */

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const test = require('node:test')
const {
  establishServer,
  runJsonProcess,
  verifyStartedOwnership,
  watchEnsure,
} = require('./server_startup')

const LAUNCHER = { directory: 'C:\\L', shim: 'C:\\L\\valkama-launcher.py', python: 'C:\\Py\\python.exe' }
const PORT = 8642
const EXPECTED = {
  interface_version: 'runtime',
  identity: 'a'.repeat(64),
  static: { sha256: 's1' },
  backend: { sha256: 'b1' },
}
const ANSWER = (payload) => ({ reachable: true, payload })
const SILENT = { reachable: false, payload: null }
const MANAGED = {
  state: 'managed',
  port: PORT,
  pid: 900,
  process_identity: 'created-a',
  executable_path: 'C:\\Py\\python.exe',
}
const OWNER = {
  managed: MANAGED,
  foreign: { state: 'foreign', pid: 77, detail: 'port 8642 is held by process 77; Valkama left it untouched.' },
}

/**
 * Fake effects. `outcome` is the launcher's first line (null: none came);
 * `child` is how a serving child behaves: `{ ready }` (announces and answers
 * EXPECTED), `{ exits }` (exits with that code first) or `{ hangs }`.
 */
function harness({ outcome = { outcome: 'reused', port: PORT, pid: 900 }, child = { ready: true }, owners = ['managed'] } = {}) {
  let clock = 0
  const spawned = []
  const logged = []
  let ownerReads = 0
  const deps = {
    launcher: LAUNCHER,
    bootstrapDetail: '',
    port: PORT,
    now: () => clock,
    sleep: (ms) =>
      new Promise((resolve) => {
        clock += ms
        setImmediate(resolve)
      }),
    log: (event, fields) => logged.push({ event, fields }),
    readOwnership: async () => {
      const state = owners[Math.min(ownerReads++, owners.length - 1)]
      return { payload: OWNER[state], detail: '' }
    },
    probe: async () => {
      const record = spawned.at(-1)
      return record?.serving ? ANSWER(EXPECTED) : SILENT
    },
    spawnEnsure: (options) => {
      let exit
      const record = {
        options,
        pid: 4242,
        alive: true,
        serving: false,
        killed: false,
        exited: new Promise((resolve) => {
          exit = resolve
        }),
        outcome: Promise.resolve(outcome),
        announced: new Promise(() => {}),
        isAlive: () => record.alive,
        tail: () => (child.exits !== undefined ? 'sqlite3.OperationalError: unable to open database' : ''),
        kill: () => {
          record.killed = true
          record.alive = false
          exit({ code: 1 })
        },
      }
      if (outcome?.outcome !== 'serving' || child.exits !== undefined) {
        record.alive = false
        exit({ code: child.exits ?? (outcome ? 0 : 2) })
      } else if (child.ready) {
        record.serving = true
        record.announced = Promise.resolve()
      }
      spawned.push(record)
      return record
    },
  }
  return { deps, spawned, logged }
}

const serving = (extra = {}) => ({ outcome: 'serving', port: PORT, pid: 4242, runtime: EXPECTED, ...extra })

test('a child that serves is trusted on its own answer and no other proof', async () => {
  const run = harness({ outcome: serving() })
  const result = await establishServer(run.deps)
  assert.deepEqual(result, { ok: true, mode: 'started', pid: 4242 })
  assert.deepEqual(run.spawned[0].options, { restart: null, expectedOwner: null })
  assert.equal(run.spawned[0].killed, false)
})

test('a reused listener opens at once, and a stale one is offered, never restarted unasked', async () => {
  const reused = harness()
  assert.deepEqual(await establishServer(reused.deps), { ok: true, mode: 'reused', pid: 900 })
  const stale = harness({
    outcome: { outcome: 'stale', port: PORT, owner: MANAGED, reasons: ['front-end'], detail: 'stale' },
  })
  const result = await establishServer(stale.deps)
  assert.deepEqual(result, { ok: false, phase: 'stale', owner: MANAGED, reasons: ['front-end'], detail: 'stale' })
  assert.equal(stale.spawned[0].options.restart, null)
})

test('the restart is asked for only when the owner did, narrowed to the listener they saw', async () => {
  const run = harness({ outcome: serving() })
  await establishServer(run.deps, { allowRestart: true, expectedOwner: MANAGED })
  assert.deepEqual(run.spawned[0].options, { restart: 'stale', expectedOwner: MANAGED })
})

test('a failure is passed on by its kind, and a launcher failure names the remedy', async () => {
  const foreign = harness({
    outcome: { outcome: 'failed', port: PORT, kind: 'foreign', detail: OWNER.foreign.detail },
  })
  assert.deepEqual(await establishServer(foreign.deps), {
    ok: false,
    phase: 'failed',
    kind: 'foreign',
    detail: OWNER.foreign.detail,
  })
  const launcher = harness({
    outcome: { outcome: 'failed', port: PORT, kind: 'launcher', detail: 'the launcher is not installed' },
  })
  const result = await establishServer(launcher.deps)
  assert.equal(result.kind, 'launcher')
  assert.match(result.detail, /not installed\. Run "python valkama.py launcher install"/)
})

test('an answer for another port, or of an unknown kind, never authorizes a window', async () => {
  const other = harness({ outcome: serving({ port: 9999 }) })
  const result = await establishServer(other.deps)
  assert.equal(result.kind, 'unverified')
  assert.match(result.detail, /requested listener port/)
  const unknown = harness({ outcome: { outcome: 'maybe', port: PORT } })
  assert.equal((await establishServer(unknown.deps)).kind, 'unverified')
})

test('a launcher that ends without an answer is a launcher failure with its last words', async () => {
  const run = harness({ outcome: null, child: { exits: 2 } })
  const result = await establishServer(run.deps)
  assert.equal(result.kind, 'launcher')
  assert.match(result.detail, /ended with code 2 without an answer/)
  assert.match(result.detail, /unable to open database/)
  assert.match(result.detail, /launcher install/)
})

test('a launcher that does not decide in time is stopped', async () => {
  const run = harness()
  run.deps.spawnEnsure = () => {
    const record = {
      pid: 1,
      killed: false,
      outcome: new Promise(() => {}),
      exited: new Promise(() => {}),
      tail: () => 'still reading the port',
      kill: () => {
        record.killed = true
      },
    }
    run.spawned.push(record)
    return record
  }
  const result = await establishServer(run.deps)
  assert.equal(result.kind, 'unverified')
  assert.match(result.detail, /did not decide within 60 s/)
  assert.equal(run.spawned[0].killed, true)
})

test('a serving answer with a malformed runtime is refused and the child stopped', async () => {
  const run = harness({ outcome: serving({ runtime: { interface_version: 'runtime', identity: 'short' } }) })
  assert.equal((await establishServer(run.deps)).kind, 'runtime')
  assert.equal(run.spawned[0].killed, true)
})

test('a child that exits before it is ready is the error path, with its last words', async () => {
  const run = harness({ outcome: serving(), child: { exits: 1 } })
  const result = await establishServer(run.deps)
  assert.equal(result.kind, 'server-exited')
  assert.match(result.detail, /code 1/)
  assert.match(result.detail, /unable to open database/)
})

test('a child that never answers is stopped when the wait ends', async () => {
  const run = harness({ outcome: serving(), child: { hangs: true } })
  const result = await establishServer(run.deps, { readyTimeoutMs: 5000 })
  assert.equal(result.kind, 'timeout')
  assert.equal(run.spawned[0].killed, true)
})

test('a missing launcher is refused before anything runs', async () => {
  const missing = await establishServer({
    launcher: null,
    bootstrapDetail: 'the managed launcher manifest is missing or malformed',
  })
  assert.equal(missing.kind, 'launcher')
  assert.match(missing.detail, /manifest is missing/)
})

test('the ownership proof after load names whether the port is the started child', async () => {
  const run = harness({ owners: ['managed'] })
  assert.equal((await verifyStartedOwnership(run.deps, 900)).verified, true)
  assert.equal((await verifyStartedOwnership(run.deps, 4242)).verified, false)
  const foreign = harness({ owners: ['foreign'] })
  assert.deepEqual(
    { ...(await verifyStartedOwnership(foreign.deps, 77)), detail: '' },
    { verified: false, state: 'foreign', pid: 77, detail: '' },
  )
})

/** A real child playing the launcher: `script` runs in node with `out`/`err` writers. */
function play(script, options = {}) {
  const { spawn } = require('node:child_process')
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
  const logged = []
  const watched = watchEnsure(child, {
    marker: 'Valkama on http://127.0.0.1:8642/',
    log: (event, fields) => logged.push({ event, fields }),
    ...options,
  })
  return { watched, logged }
}

test('the first stdout line is the outcome; events go to the log; the marker announces', async () => {
  const { watched, logged } = play(`
    process.stderr.write('{"event":"probed","owner":"free"}\\n{"event":"dec')
    process.stderr.write('ided","action":"start"}\\nnot an event\\n')
    process.stdout.write('{"outcome":"serving","port":8642}\\n{"later":"server output"}\\n')
    setTimeout(() => process.stderr.write('Valkama on http://127.0.0.1:8642/\\n'), 50)
    setTimeout(() => {}, 300)
  `)
  assert.deepEqual(await watched.outcome, { outcome: 'serving', port: 8642 })
  await watched.announced
  assert.deepEqual(logged, [
    { event: 'launcher-probed', fields: { owner: 'free' } },
    { event: 'launcher-decided', fields: { action: 'start' } },
  ])
  assert.match(watched.tail(), /not an event/)
  await watched.exited
  assert.equal(watched.isAlive(), false)
})

function pipedChild() {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => { child.killed = true }
  return child
}

test('the last stdout line can arrive between process exit and pipe closure', async () => {
  const child = pipedChild()
  const watched = watchEnsure(child, { marker: 'ready' })
  child.emit('exit', 0, null)
  await new Promise((resolve) => setImmediate(resolve))
  child.stdout.end('{"outcome":"reused","port":8642}\n')
  child.emit('close', 0, null)
  assert.deepEqual(await watched.outcome, { outcome: 'reused', port: 8642 })
})

test('the byte limit also holds when the same chunk ends the line', async () => {
  const child = pipedChild()
  const watched = watchEnsure(child, { marker: 'ready' })
  child.stdout.write(' '.repeat(1024 * 1024) + '{}\n')
  child.emit('close', 1, null)
  assert.equal(await watched.outcome, null)
  assert.equal(child.killed, true)
})

test('the decision deadline still applies after a malformed line from a stalled child', { timeout: 2000 }, async () => {
  const { deps } = harness()
  const child = pipedChild()
  deps.spawnEnsure = () => {
    const watched = watchEnsure(child, { marker: 'ready' })
    child.stdout.write('invalid\n')
    return watched
  }
  assert.equal((await establishServer(deps)).kind, 'unverified')
  assert.equal(child.killed, true)
})

test('a child that exits without an outcome line answers none', async () => {
  const { watched } = play(`process.stdout.write('{"outcome":"reused"'); process.stderr.write('usage: invalid choice')`)
  assert.equal(await watched.outcome, null)
  assert.match(watched.tail(), /invalid choice/)
})

test('an outcome line past the bound is none, and the child is stopped', async () => {
  const { watched } = play(`process.stdout.write('x'.repeat(2 * 1024 * 1024)); setTimeout(() => {}, 5000)`)
  assert.equal(await watched.outcome, null)
  const exit = await watched.exited
  assert.notEqual(exit.signal ?? exit.code, 0)
})

test('a command that prints valid JSON and stalls still times out', async () => {
  const result = await runJsonProcess(
    process.execPath,
    ['-e', 'process.stdout.write("{}"); setTimeout(() => {}, 800)'],
    { timeout: 150 },
  )
  assert.equal(result.payload, null)
  assert.match(result.detail, /timed out/)
})

test('the byte limit holds for multibyte output on either pipe, without parsing a prefix', async () => {
  for (const pipe of ['stdout', 'stderr']) {
    const result = await runJsonProcess(
      process.execPath,
      ['-e', 'process.' + pipe + '.write(JSON.stringify({ value: "я".repeat(90) }))'],
      { maxBuffer: 128 },
    )
    assert.equal(result.payload, null)
    assert.match(result.detail, /exceeded/)
  }
})

test('only successful object replies are accepted, with useful bounded failures', async () => {
  const run = (script) => runJsonProcess(process.execPath, ['-e', script])
  assert.deepEqual(await run('console.log(JSON.stringify({answer:"да"}))'), {
    payload: { answer: 'да' }, detail: '',
  })
  const bad = await run('console.log("{}"); console.error("ownership changed"); process.exitCode = 2')
  assert.equal(bad.payload, null)
  assert.match(bad.detail, /ownership changed/)
  assert.equal((await run('console.log("[]")')).payload, null)
  const failure = await runJsonProcess(process.execPath + '.missing', [])
  assert.equal(failure.payload, null)
  assert.ok(failure.detail)
})
