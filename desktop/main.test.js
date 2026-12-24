'use strict'

// Run the entry point itself. A pure startup decision cannot see a Retry using
// yesterday's manifest or a second toast arriving while loadURL is pending.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const A = 'valkama://open/AB-1'
const B = 'valkama://open/AB-2?reveal=question'
const FIRST = '/open/AB-1?in=browser'
const SECOND = '/open/AB-2?in=browser&reveal=question'
const turn = () => new Promise((resolve) => setImmediate(resolve))

/**
 * The entry point with every effect replaced. The launcher's `ensure-listener`
 * child is played from the same scenario: `owner` holds the port, `stale` says
 * it serves another runtime, `free` lets the child serve, `wrongPort` answers
 * for another port, `failure` ends the child with those words and no answer,
 * and `garbled` answers with something that is not an outcome.
 */
async function desktop({
  address, port = '9102', installed = true, failure, stale, wrongPort, garbled, free,
  firstPage,
  otherOwner = 'managed', browserFailure, beforeReady, owner = 'managed', answerPort = 9102,
  kept = {}, launchedFor,
} = {}) {
  const app = new EventEmitter()
  const ipc = new EventEmitter()
  const contents = new EventEmitter()
  const windows = []
  const requests = []
  const sent = []
  const commands = []
  const startupPages = []
  const visits = []
  const external = []
  const locks = []
  const errors = []
  const log = []
  const children = []
  const runtime = { interface_version: 'runtime', identity: 'a'.repeat(64) }
  const directory = 'C:\\local\\Valkama\\bin'
  const manifest = path.win32.join(directory, 'valkama-launcher.json')
  const digest = createHash('sha256').update('file').digest('hex')
  const launcher = {
    schema_version: 1,
    platform: 'nt',
    python: 'C:\\python.exe',
    source_script: 'C:\\release\\valkama.py',
    files: { 'valkama-launcher.py': digest, 'valkama.cmd': digest },
  }
  const icons = []
  const limits = {}
  const signs = []
  let quits = 0
  let ready = false
  let visible = installed
  let listenerPid = 70
  let focus = 0
  let page = ''
  let letSend = true
  let identity = 'A'
  // The one launcher query the app still makes itself: who holds another port.
  function answer(file, [script, ...args]) {
    commands.push({ file, script, args })
    const observedPort = Number(args[args.indexOf('--port') + 1])
    return {
      state: observedPort === 8123 ? otherOwner : owner,
      detail: owner === 'foreign' ? 'foreign listener' : '',
      port: observedPort,
      pid: listenerPid,
      executable_path: file,
      process_identity: identity,
    }
  }
  function launch(file, args) {
    return Promise.resolve({ payload: answer(file, args), detail: '' })
  }
  function decide(args, pid) {
    const at = wrongPort ? 9999 : answerPort
    if (owner === 'foreign') {
      return { outcome: 'failed', port: at, kind: 'foreign', detail: 'foreign listener' }
    }
    const current = { state: 'managed', port: at, pid: listenerPid, process_identity: identity }
    const seen = args.includes('--expected-owner')
      ? JSON.parse(args[args.indexOf('--expected-owner') + 1])
      : null
    if (args.includes('--restart') && seen && seen.process_identity !== identity) {
      return { outcome: 'failed', port: at, kind: 'foreign', detail: 'changed' }
    }
    if (free) {
      free = false
      listenerPid = pid
      return { outcome: 'serving', port: at, pid: listenerPid, runtime }
    }
    if (stale && !args.includes('--restart')) {
      return { outcome: 'stale', port: at, owner: current, reasons: ['front-end'], detail: 'stale' }
    }
    return { outcome: 'reused', port: at, pid: listenerPid }
  }
  function spawnEnsure(file, [script, ...args]) {
    commands.push({ file, script, args })
    const child = new EventEmitter()
    Object.assign(child, {
      pid: 71 + children.length,
      exitCode: null,
      signalCode: null,
      stdout: new EventEmitter(),
      stderr: Object.assign(new EventEmitter(), { setEncoding() {} }),
      kill() { child.end(null, 'SIGTERM') },
      end(code, signal = null) {
        if (child.exitCode !== null || child.signalCode !== null) return
        child.exitCode = code
        child.signalCode = signal
        child.emit('exit', code, signal)
        child.emit('close', code, signal)
      },
    })
    children.push(child)
    queueMicrotask(() => {
      if (failure) {
        child.stderr.emit('data', failure)
        child.end(1)
        return
      }
      const outcome = decide(args, child.pid)
      child.stdout.emit('data', Buffer.from(garbled ? 'not json\n' : JSON.stringify(outcome) + '\n'))
      if (outcome.outcome === 'serving') {
        child.stderr.emit('data', 'Valkama on http://127.0.0.1:' + answerPort + '/\n')
      } else {
        child.end(garbled ? 2 : 0)
      }
    })
    return child
  }
  class BrowserWindow extends EventEmitter {
    constructor() {
      super()
      windows.push(this)
      this.webContents = contents
      app.emit('web-contents-created', {}, contents)
    }
    static getAllWindows() { return windows.filter(({ gone }) => !gone) }
    /** The person closes it, and Electron says so when it was the last one. */
    close() {
      this.gone = true
      this.emit('closed')
      if (!BrowserWindow.getAllWindows().length) app.emit('window-all-closed')
    }
    isVisible() { return true }
    isMinimized() { return false }
    setAlwaysOnTop() {}
    show() {}
    focus() { focus++ }
    loadURL(url) {
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url })
      if (url.startsWith('data:')) {
        page = url
        startupPages.push(decodeURIComponent(url))
        if (startupPages.length === 1 && firstPage) return firstPage
        return Promise.resolve()
      }
      const { promise, resolve, reject } = Promise.withResolvers()
      visits.push({
        url,
        loaded() {
          page = url
          resolve()
        },
        failed(error = new Error('navigation failed')) { reject(error) },
      })
      return promise
    }
  }
  contents.setWindowOpenHandler = () => {}
  contents.getURL = () => page
  contents.send = (name, route) => {
    if (!letSend) throw new Error('renderer unavailable')
    sent.push([name, route])
  }
  const handlers = new Map()
  ipc.handle = (name, handler) => handlers.set(name, handler)
  class Tray extends EventEmitter {
    constructor() {
      super()
      this.balloons = []
      icons.push(this)
    }
    setToolTip() {}
    setImage() {}
    displayBalloon(said) { this.balloons.push(said) }
    popUpContextMenu(menu) { this.menu = menu }
    getBounds() { return 'the icon' }
    destroy() { this.gone = true }
  }
  Object.assign(app, {
    requestSingleInstanceLock(data) { locks.push({ ...data }); return true },
    isReady: () => ready,
    quit() { quits++ },
    isPackaged: true,
    getPreferredSystemLanguages: () => ['en'],
    getPath: () => 'C:\\local',
    whenReady: () => Promise.resolve().then(() => { ready = true }),
  })
  const doubles = {
    electron: {
      app, BrowserWindow, ipcMain: ipc, Tray,
      nativeImage: { createFromBitmap: (pixels, { width }) => ({ pixels, width }) },
      nativeTheme: Object.assign(new EventEmitter(), { shouldUseHighContrastColors: false }),
      screen: Object.assign(new EventEmitter(), {
        getPrimaryDisplay: () => ({ scaleFactor: 1 }),
      }),
      Menu: { setApplicationMenu() {}, buildFromTemplate: (template) => template },
      shell: {
        async openExternal(url) {
          if (browserFailure) throw new Error(browserFailure)
          external.push(url)
        },
      },
      dialog: { showErrorBox(title, message) { errors.push({ title, message }) } },
    },
    'node:child_process': { spawn: spawnEnsure },
    'node:fs': {
      statSync: () => ({ isFile: () => visible }),
      readFileSync(file) {
        if (!visible) throw new Error('not installed')
        return path.win32.normalize(file) === manifest ? JSON.stringify(launcher) : 'file'
      },
    },
    './startup_log': { createStartupLog: () => (event, fields) => log.push({ event, fields }) },
    './preferences': {
      ...require('./preferences'),
      readPreferences: () => ({ ...kept }),
      keepPreferences: (_file, values) => Object.assign(kept, values),
    },
    './limits_windows': {
      createLimitsWindows(options) {
        const told = (name) => (...args) => limits.calls.push([name, ...args])
        Object.assign(limits, { options, calls: [], mini: false })
        return {
          closeAll() { limits.mini = false },
          closePanel: told('closePanel'),
          openPanel: told('openPanel'),
          settleMini(on) { limits.mini = on },
          takeHeight: told('takeHeight'),
          togglePanel: told('togglePanel'),
        }
      },
    },
    './icon_sign': {
      signPath: () => 'pipe',
      raiseSign() {
        const sign = { left: false, async leave() { sign.left = true } }
        signs.push(sign)
        return sign
      },
    },
    './server_startup': { ...require('./server_startup'), runJsonProcess: launch },
    './listener_request': {
      async readListener({ host, port }) {
        requests.push({ host, port })
        if (failure) throw new Error(failure)
        const answer = stale ? { ...runtime, identity: 'b'.repeat(64) } : runtime
        return { reachable: true, status: 200, body: JSON.stringify(answer) }
      },
    },
  }
  vm.runInNewContext(readFileSync(path.join(__dirname, 'main.js'), 'utf8'), {
    __dirname,
    require: (name) => doubles[name] ?? require(name),
    process: {
      env: { LOCALAPPDATA: 'C:\\local', VALKAMA_PORT: port },
      argv: ['app', ...[address, launchedFor].filter(Boolean)],
      execPath: 'C:\\app\\Valkama.exe',
      uptime: () => 1,
    },
    setTimeout,
    clearTimeout,
  })
  if (beforeReady) app.emit('second-instance', {}, ['app', beforeReady], '', locks[0])
  await turn()
  return {
    windows,
    repair() { owner = 'managed'; stale = false },
    commands, sent, visits, requests, startupPages, contents, log, locks, external, errors,
    children,
    quit() { app.emit('before-quit') },
    kept, icons, signs, limits,
    quits: () => quits,
    ask: (name, ...args) =>
      handlers.get(name)({ sender: contents, senderFrame: { url: 'http://127.0.0.1:9102/' } }, ...args),
    askFromElsewhere: (name, ...args) =>
      handlers.get(name)({ sender: contents, senderFrame: { url: 'https://elsewhere.invalid/' } }, ...args),
    ensures: () => commands.filter(({ args }) => args[1] === 'ensure-listener'),
    focused: () => focus,
    install() { visible = true },
    replace() { identity = 'B' },
    sendEnabled(value) { letSend = value },
    second(value, data = locks[0]) {
      app.emit('second-instance', {}, value ? ['app', value] : ['app'], 'C:\\cwd', data)
    },
    listen(url) {
      ipc.emit('valkama:open-route-ready', { sender: contents, senderFrame: { url, parent: null } })
    },
    action(name, url = 'https://valkama.invalid/' + name) {
      let prevented = false
      contents.emit('will-navigate', { preventDefault() { prevented = true } }, url)
      assert.equal(prevented, true)
    },
  }
}

test('a ready server waits for the starting page and opens the latest card', async () => {
  const first = Promise.withResolvers()
  const run = await desktop({ address: A, firstPage: first.promise })
  assert.equal(run.ensures().length, 1)
  run.second(B)
  assert.equal(run.visits.length, 0)
  first.resolve()
  await turn()
  assert.deepEqual(run.visits.map(({ url }) => url), ['http://127.0.0.1:9102' + SECOND])
})

test('a stalled starting page is stopped before navigating to the workspace', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const run = await desktop({ address: A, firstPage: new Promise(() => {}) })
  let visitsAtStop
  run.contents.stop = () => { visitsAtStop = run.visits.length }
  t.mock.timers.tick(15000)
  await turn()
  assert.equal(visitsAtStop, 0)
  assert.equal(run.visits[0].url, 'http://127.0.0.1:9102' + FIRST)
  const cancelled = new Error(" (-3) loading 'data:text/html,%3Ctitle%3E'")
  run.visits[0].failed(cancelled)
  await turn()
  assert.equal(run.visits[1]?.url, run.visits[0].url)
  assert.equal(run.startupPages.length, 1)
  run.visits[1].failed(cancelled)
  await turn()
  assert.equal(run.visits.length, 2)
  assert.match(run.startupPages.at(-1), /Try again/)
  assert.ok(!run.startupPages.at(-1).includes('%3Ctitle'))
})

test('a cancellation of the workspace itself offers Retry without reloading', async () => {
  const run = await desktop({ address: B })
  const error = new Error("ERR_ABORTED (-3) loading '" + run.visits[0].url + "'")
  run.visits[0].failed(Object.assign(error, { errno: -3, url: run.visits[0].url }))
  await turn()
  assert.equal(run.visits.length, 1)
  assert.match(run.startupPages.at(-1), /ERR_ABORTED/)
  assert.match(run.startupPages.at(-1), /Try again/)
})

test('a broken starting page cannot block launch or leak its markup into errors', async () => {
  const first = Promise.withResolvers()
  const run = await desktop({ firstPage: first.promise })
  first.reject(new Error(" (-3) loading 'data:text/html,%3Ctitle%3E'"))
  await turn()
  run.visits[0].failed(new Error("ERR_FAILED (-2) loading 'data:text/html,%3Ctitle%3E'"))
  await turn()
  assert.match(run.startupPages.at(-1), /ERR_FAILED/)
  assert.match(run.startupPages.at(-1), /Try again/)
  assert.doesNotMatch(JSON.stringify(run.log), /%3Ctitle/)
  assert.ok(!run.startupPages.at(-1).includes('%3Ctitle'))
})

test('Retry reads a launcher installed since the first attempt, preserving the launch address', async () => {
  const run = await desktop({ installed: false, address: A })
  assert.equal(run.commands.length, 0)
  assert.match(run.startupPages.at(-1), /Try again/)
  run.install()
  const retryLink = run.startupPages.at(-1).match(/href="([^"]+\/retry)"/)?.[1]
  assert.ok(retryLink)
  run.action('retry', retryLink)
  await turn()
  assert.equal(run.visits[0]?.url, 'http://127.0.0.1:9102' + FIRST)
  assert.equal(run.ensures().length, 1)
  assert.equal(run.commands.length, 1)
  assert.equal(run.log.filter(({ event }) => event === 'window-created').length, 1)
})

test('a failed navigation offers Retry with the same route, consumed only after a load', async () => {
  const run = await desktop({ address: B })
  assert.equal(run.visits[0].url, 'http://127.0.0.1:9102' + SECOND)
  run.visits[0].failed()
  await turn()
  assert.match(run.startupPages.at(-1), /navigation failed/)
  assert.match(run.startupPages.at(-1), /Try again/)
  run.action('retry')
  await turn()
  assert.equal(run.visits[1]?.url, run.visits[0].url)
  run.visits[1].loaded()
  await turn()
  run.second()
  run.action('retry')
  await turn()
  assert.equal(run.visits.length, 2)
})

for (const outcome of ['failed', 'loaded']) {
  test('a second toast waits for the initial navigation, then wins when it ' + outcome, async () => {
    const run = await desktop({ address: A })
    run.second(B)
    assert.equal(run.visits.length, 1)
    if (outcome === 'loaded') run.listen(run.visits[0].url)
    run.visits[0][outcome]()
    await turn()
    if (outcome === 'loaded') {
      assert.deepEqual(run.sent, [['valkama:open-route', SECOND]])
      assert.equal(run.visits.length, 1)
    } else {
      assert.equal(run.visits[1]?.url, 'http://127.0.0.1:9102' + SECOND)
      run.visits[1].loaded()
      await turn()
    }
    run.listen('http://127.0.0.1:9102/')
    assert.equal(run.sent.length, outcome === 'loaded' ? 1 : 0)
  })
}

test('a foreground request, including from the tray, never reloads a working page', async () => {
  const run = await desktop()
  run.visits[0].loaded()
  await turn()
  run.listen(run.visits[0].url)
  run.second()
  assert.equal(run.focused(), 1)
  assert.equal(run.visits.length, 1)
  run.second(B)
  assert.deepEqual(run.sent, [['valkama:open-route', SECOND]])
  assert.equal(run.commands.length, 1)
})

test('a different listener keeps its questions and toast routes out of the running workspace', async () => {
  const run = await desktop({ port: '8642', answerPort: 8642 })
  run.visits[0].loaded()
  await turn()
  run.listen(run.visits[0].url)
  const questions = '/modules/planning/global?panel=questions'
  run.second('--open-path=' + questions, { port: 9102 })
  await turn()
  run.second(B, { port: 9102 })
  await turn()
  assert.deepEqual(run.sent, [])
  assert.equal(run.focused(), 0)
  assert.equal(run.visits.length, 1)
  assert.deepEqual(run.external, [
    'http://127.0.0.1:9102' + questions,
    'http://127.0.0.1:9102' + SECOND,
  ])
  assert.deepEqual(run.locks, [{ port: 8642 }])
  assert.deepEqual(run.errors, [])
  run.second(A)
  assert.deepEqual(run.sent, [['valkama:open-route', FIRST]])
})

test('malformed second-instance data cannot select a workspace or an external URL', async () => {
  const run = await desktop({ address: A })
  const focused = run.focused()
  for (const data of [{}, null, { port: '8080' }, { port: 0 }, { port: 1.5 }, { port: 65536 }]) {
    run.second(B, data)
  }
  run.second('--open-path=//outside.invalid/user', { port: 8080 })
  run.second('valkama://open/AB-1?in=other', { port: 8080 })
  run.visits[0].loaded()
  await turn()
  run.listen(run.visits[0].url)
  assert.deepEqual(run.external, [])
  assert.equal(run.focused(), focused)
  assert.equal(run.visits.length, 1)
  assert.deepEqual(run.sent, [])
})

test('a tray request on another port opens only the confirmed local server', async () => {
  const run = await desktop()
  run.second(null, { port: 8123 })
  await turn()
  assert.deepEqual(run.external, ['http://127.0.0.1:8123/'])
  assert.deepEqual(run.commands.at(-1).args.slice(-2), ['--port', '8123'])
  assert.equal(run.focused(), 0)
})

test('another port failing verification or browser launch cannot take over a pending route', async () => {
  for (const options of [{ otherOwner: 'foreign' }, { otherOwner: 'free' }, { browserFailure: 'failed' }]) {
    const run = await desktop({ address: A, ...options })
    run.second(B, { port: 8123 })
    run.visits[0].loaded()
    await turn()
    run.listen(run.visits[0].url)
    assert.deepEqual(run.external, [])
    assert.match(run.errors[0]?.message, /8123/)
    assert.deepEqual(run.sent, [])
    assert.equal(run.visits.length, 1)
    assert.equal(run.commands.some(({ args }) => args[2] === 'stop'), false)
  }
})

test('a failed handover waits for the main page and never falls through to a reload', async () => {
  const run = await desktop()
  const url = run.visits[0].url
  run.visits[0].loaded()
  await turn()
  run.listen(url)
  run.sendEnabled(false)
  run.second(A)
  run.second(B)
  run.sendEnabled(true)
  run.listen('https://elsewhere.invalid/')
  assert.deepEqual(run.sent, [])
  run.listen(url)
  run.listen(url)
  assert.deepEqual(run.sent, [['valkama:open-route', SECOND]])
  assert.equal(run.visits.length, 1)
})

test('an older page vetoing a load keeps its draft and the latest route', async () => {
  const run = await desktop()
  run.visits[0].loaded()
  await turn()
  run.second(A)
  run.second(B)
  const blocked = () => {
    run.contents.emit('will-prevent-unload', { preventDefault() { assert.fail('draft discarded') } })
    run.visits.at(-1).failed()
  }
  blocked()
  await turn()
  assert.equal(run.startupPages.length, 1, 'no error page over a draft')
  assert.equal(run.visits.length, 2, 'no second unload after a veto')
  run.listen(run.visits[0].url)
  assert.deepEqual(run.sent, [['valkama:open-route', SECOND]])
})

test('a launcher that ends without an answer offers a remedy and does not attempt navigation', async () => {
  const run = await desktop({ failure: 'no listener reading' })
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /no listener reading/)
  assert.match(run.startupPages.at(-1), /Try again/)
})

test('a stale prompt cannot authorize stopping a new owner of the same port', async () => {
  const run = await desktop({ stale: true })
  assert.match(run.startupPages.at(-1), /Restart the server/)
  run.replace()
  run.action('restart')
  await turn()
  const { args } = run.ensures().at(-1)
  assert.deepEqual(args.slice(args.indexOf('--restart'), args.indexOf('--restart') + 2), ['--restart', 'stale'])
  assert.equal(JSON.parse(args[args.indexOf('--expected-owner') + 1]).process_identity, 'A')
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /changed/)
})

test('a status from another port never authorizes navigation', async () => {
  const run = await desktop({ wrongPort: true })
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /Try again/)
})

test('an answer that is not an outcome cannot authorize navigation', async () => {
  const run = await desktop({ garbled: true })
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /Try again/)
})

test('the app uses the configured port or the same fallback as the launcher', async () => {
  for (const [raw, port] of [['1', 1], ['00420', 420], ['65535', 65535], ['65536', 8642], ['1e4', 8642], ['0', 8642], ['-1', 8642], [' 8675', 8642], ['000001', 8642]]) {
    const run = await desktop({ port: raw, answerPort: port })
    assert.deepEqual(run.locks, [{ port }])
    assert.equal(run.ensures()[0].args.includes('--port'), false, 'the launcher reads the port itself')
    assert.equal(run.visits[0].url, 'http://127.0.0.1:' + port + '/')
  }
  const disagreeing = await desktop({ port: '9102', answerPort: 8642 })
  assert.equal(disagreeing.visits.length, 0)
  assert.match(disagreeing.startupPages.at(-1), /requested listener port/)
})

test('a free port is served by the launcher child itself, which the app keeps', async () => {
  const run = await desktop({ free: true })
  await turn()
  await turn()
  assert.equal(run.visits[0]?.url, 'http://127.0.0.1:9102/')
  assert.deepEqual(run.requests, [{ host: '127.0.0.1', port: 9102 }])
  assert.equal(run.ensures().length, 1)
  assert.deepEqual(run.ensures()[0].args, [
    'launcher', 'ensure-listener', '--directory', 'C:\\local\\Valkama\\bin', '--serve',
  ])
  assert.equal(run.children[0].exitCode, null)
})

test('quit stops the child that serves even when Retry only reused it', async () => {
  const run = await desktop({ free: true })
  await turn()
  await turn()
  run.visits[0].failed()
  await turn()
  run.action('retry')
  await turn()
  assert.equal(run.visits.length, 2)
  const [server, retry] = run.children
  assert.equal(retry.exitCode, 0)
  assert.equal(server.signalCode, null)
  run.quit()
  assert.equal(server.signalCode, 'SIGTERM')
  assert.equal(retry.signalCode, null)
})

test('another launch rechecks a repaired launcher without reloading a healthy page', async () => {
  const run = await desktop({ installed: false })
  assert.equal(run.commands.length, 0)
  run.install()
  run.second()
  await turn()
  assert.equal(run.visits[0].url, 'http://127.0.0.1:9102/')
  run.visits[0].loaded()
  await turn()
  run.listen(run.visits[0].url)
  run.second()
  run.second(A)
  await turn()
  assert.equal(run.windows.length, 1)
  assert.equal(run.visits.length, 1)
  assert.equal(run.ensures().length, 1)
  assert.deepEqual(run.sent, [['valkama:open-route', FIRST]])
})

test('a refused relaunch keeps the requested card until the service is ready', async () => {
  const run = await desktop({ address: B, owner: 'foreign' })
  run.second()
  await turn()
  assert.match(run.startupPages.at(-1), /foreign listener/)
  assert.equal(run.visits.length, 0)
  run.repair()
  run.second()
  await turn()
  assert.equal(run.ensures().length, 3)
  assert.equal(run.ensures().some(({ args }) => args.includes('--restart')), false)
  assert.equal(run.visits[0].url, 'http://127.0.0.1:9102' + SECOND)
})

test('relaunch checks stale service without approving restart and joins pending startup', async () => {
  const run = await desktop({ stale: true })
  assert.match(run.startupPages.at(-1), /out of date/)
  run.second(A)
  await turn()
  assert.match(run.startupPages.at(-1), /out of date/)
  run.repair()
  run.second(A)
  run.second(B)
  run.second()
  await turn()
  assert.equal(run.ensures().length, 3)
  assert.equal(run.ensures().some(({ args }) => args.includes('--restart')), false)
  assert.equal(run.visits[0].url, 'http://127.0.0.1:9102' + SECOND)
})

test('a launch before app ready and a launch after close each reach their card', async () => {
  const run = await desktop({ beforeReady: A })
  assert.equal(run.visits[0].url, 'http://127.0.0.1:9102' + FIRST)
  run.windows[0].emit('closed')
  run.second(B)
  await turn()
  assert.equal(run.windows.length, 2)
  assert.equal(run.visits[1].url, 'http://127.0.0.1:9102' + SECOND)
})

const choose = (icon, label) => {
  icon.emit('right-click')
  icon.menu.find((entry) => entry.label === label).click()
}

test('with no icon asked for, the last window takes the app with it', async () => {
  const run = await desktop()
  run.windows[0].close()
  assert.equal(run.quits(), 1)
  assert.equal(run.icons.length, 0)
})

test('the icon keeps the app alive, says so once, and its menu opens the window again', async () => {
  const run = await desktop({ kept: { tray: true } })
  const [icon] = run.icons
  run.windows[0].close()
  assert.equal(run.quits(), 0)
  assert.equal(icon.balloons.length, 1)

  choose(icon, 'Open Valkama')
  assert.equal(run.windows.length, 2)
  run.windows[1].close()
  assert.equal(run.quits(), 0)
  assert.equal(icon.balloons.length, 1, 'the hint is said once')
  assert.equal(run.signs[0].left, false)
})

test('quitting from the icon tells the server side first and leaves a server it did not start', async () => {
  const run = await desktop({ kept: { tray: true } })
  run.windows[0].close()
  choose(run.icons[0], 'Quit Valkama')
  assert.equal(run.quits(), 0, 'not before the goodbye')
  await turn()
  assert.equal(run.signs[0].left, true)
  assert.equal(run.quits(), 1)
  assert.equal(run.icons[0].gone, true)
  assert.equal(run.commands.some(({ args }) => args.includes('stop')), false)
})

test('the icon opens the limits, by a press or as the first entry its menu offers', async () => {
  const run = await desktop({ kept: { tray: true } })
  const [icon] = run.icons
  icon.emit('click')
  icon.emit('right-click')
  assert.equal(icon.menu[0].label, 'Limits')
  icon.menu[0].click()
  assert.deepEqual(run.limits.calls, [['togglePanel', 'the icon'], ['openPanel', 'the icon']])
  assert.equal(run.windows.length, 1)
})

test('the questions waiting open their section in the window, there or not', async () => {
  const run = await desktop({ kept: { tray: true } })
  run.visits[0].loaded()
  await turn()
  run.windows[0].close()
  // This listener gives no number, which the menu says and still leads there.
  choose(run.icons[0], 'Waiting for your answer: ?')
  await turn()
  assert.equal(run.windows.length, 2)
  assert.equal(run.visits[1].url, 'http://127.0.0.1:9102/modules/planning/global?panel=questions')
})

test('a link of the limits opens in the window, there or not', async () => {
  const run = await desktop({ kept: { tray: true } })
  run.visits[0].loaded()
  await turn()
  run.windows[0].close()
  run.limits.options.openRoute('/modules/analytics/global')
  await turn()
  assert.equal(run.windows.length, 2)
  assert.equal(run.visits[1].url, 'http://127.0.0.1:9102/modules/analytics/global')
  run.windows[1].close()
  run.limits.options.failed('limits')
  assert.equal(run.windows.length, 3, 'the window finds the server or says what is wrong')
})

test('the small window stands only with the icon, and the menu switches it', async () => {
  const run = await desktop({ kept: { mini: true } })
  assert.equal(run.limits.mini, false)
  await run.ask('valkama:change-icon-switches', { tray: true })
  assert.equal(run.limits.mini, true)
  const entry = 'Limits over other windows'
  choose(run.icons[0], entry)
  await turn()
  assert.deepEqual([run.limits.mini, run.kept.mini], [false, false])
  choose(run.icons[0], entry)
  await turn()
  assert.equal(run.limits.mini, true)
  assert.equal(run.icons[0].menu.find(({ label }) => label === entry).checked, false)
  await run.ask('valkama:change-icon-switches', { tray: false })
  assert.equal(run.limits.mini, false)
})

test('a launch for the icon alone opens no window, and none without the switch', async () => {
  const shown = await desktop({ kept: { tray: true }, launchedFor: '--tray' })
  assert.deepEqual([shown.windows.length, shown.icons.length, shown.quits()], [0, 1, 0])
  assert.equal(shown.ensures().length, 0, 'it starts no server')

  const switchedOff = await desktop({ launchedFor: '--tray' })
  await turn()
  assert.deepEqual(
    [switchedOff.windows.length, switchedOff.icons.length, switchedOff.quits()],
    [0, 0, 1],
  )
})

test('a second launch for the icon leaves the open window where it is', async () => {
  const run = await desktop({ kept: { tray: true } })
  const before = run.focused()
  run.second('--tray')
  assert.equal(run.focused(), before)
  assert.equal(run.windows.length, 1)
})

test('asked to leave, the app by the clock ends, and one with a window open stays', async () => {
  const byTheClock = await desktop({ kept: { tray: true }, launchedFor: '--tray' })
  byTheClock.second('--leave')
  await turn()
  assert.deepEqual(
    [byTheClock.icons[0].gone, byTheClock.signs[0].left, byTheClock.quits(), byTheClock.windows.length],
    [true, true, 1, 0],
  )

  const open = await desktop({ kept: { tray: true } })
  const before = open.focused()
  open.second('--leave')
  await turn()
  assert.deepEqual([open.quits(), open.focused(), open.icons.length], [0, before, 1])
  assert.notEqual(open.icons[0].gone, true)
})

test('asked to leave while nothing runs, the app ends without a window or an icon', async () => {
  const run = await desktop({ kept: { tray: true }, launchedFor: '--leave' })
  await turn()
  assert.deepEqual([run.windows.length, run.icons.length, run.quits()], [0, 0, 1])
})

test('the switch acts at once, and switching it off brings back the plain window', async () => {
  const run = await desktop()
  assert.equal(JSON.stringify(await run.ask('valkama:icon-switches')), '{"tray":false,"mini":false}')
  assert.equal(
    JSON.stringify(await run.ask('valkama:change-icon-switches', { tray: true })),
    '{"tray":true,"mini":false}',
  )
  assert.equal(run.icons.length, 1)

  await run.ask('valkama:change-icon-switches', { tray: false })
  assert.equal(run.icons[0].gone, true)
  assert.equal(run.signs[0].left, true)
  assert.equal(run.quits(), 0, 'its window is still open')
  run.windows[0].close()
  assert.equal(run.quits(), 1)
})

test('only Valkama\'s own page changes the switches, and only to a yes or a no', async () => {
  const run = await desktop()
  assert.equal(await run.askFromElsewhere('valkama:change-icon-switches', { tray: true }), null)
  assert.equal(await run.askFromElsewhere('valkama:icon-switches'), null)
  for (const asked of [{ tray: 1 }, { locale: 'ru' }, {}, null, [true]]) {
    assert.equal(await run.ask('valkama:change-icon-switches', asked), null)
  }
  assert.deepEqual(run.kept, {})
  assert.equal(run.icons.length, 0)
})
