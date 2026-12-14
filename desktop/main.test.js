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

async function desktop({
  address, port = '9102', installed = true, failure, stale, wrongPort, incompleteOwner,
  otherOwner = 'managed', browserFailure, beforeReady, owner = 'managed',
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
  const runtime = { interface_version: 'runtime', identity: 'a'.repeat(64) }
  const directory = 'C:\\local\\Valkama\\bin'
  const shim = path.win32.join(directory, 'valkama-launcher.py')
  const command = path.win32.join(directory, 'valkama.cmd')
  const manifest = path.win32.join(directory, 'valkama-launcher.json')
  const digest = createHash('sha256').update('file').digest('hex')
  const launcher = {
    schema_version: 1,
    platform: 'nt',
    python: 'C:\\python.exe',
    source_script: 'C:\\release\\valkama.py',
    files: { 'valkama-launcher.py': digest, 'valkama.cmd': digest },
  }
  let visible = installed
  let focus = 0
  let page = ''
  let letSend = true
  let identity = 'A'
  function answer(file, [script, ...args]) {
    commands.push({ file, script, args })
    if (args[0] === 'runtime') return runtime
    if (args[1] === 'listener') {
      const observedPort = wrongPort ? 9999 : Number(args[args.indexOf('--port') + 1])
      if (args[2] === 'stop') return { state: 'refused', port: observedPort, detail: 'changed' }
      return {
        state: observedPort === 8123 ? otherOwner : owner,
        detail: owner === 'foreign' ? 'foreign listener' : '',
        port: observedPort,
        pid: 70,
        executable_path: file,
        process_identity: incompleteOwner ? null : identity,
      }
    }
    return {
      ...launcher, directory, command, shim, manifest, state: 'installed', source_available: true,
    }
  }
  function launch(file, args) {
    return Promise.resolve({ payload: answer(file, args), detail: '' })
  }
  class BrowserWindow extends EventEmitter {
    constructor() {
      super()
      windows.push(this)
      this.webContents = contents
      app.emit('web-contents-created', {}, contents)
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
        return Promise.resolve()
      }
      const { promise, resolve, reject } = Promise.withResolvers()
      visits.push({
        url,
        loaded() {
          page = url
          resolve()
        },
        failed() { reject(new Error('navigation failed')) },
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
  ipc.handle = () => {}
  Object.assign(app, {
    requestSingleInstanceLock(data) { locks.push({ ...data }); return true },
    isReady: () => windows.length > 0,
    isPackaged: true,
    getPreferredSystemLanguages: () => ['en'],
    getPath: () => 'C:\\local',
    whenReady: () => Promise.resolve(),
  })
  const doubles = {
    electron: {
      app, BrowserWindow, ipcMain: ipc, Menu: { setApplicationMenu() {} },
      shell: {
        async openExternal(url) {
          if (browserFailure) throw new Error(browserFailure)
          external.push(url)
        },
      },
      dialog: { showErrorBox(title, message) { errors.push({ title, message }) } },
    },
    'node:child_process': { spawn() { throw new Error('unexpected server start') } },
    'node:fs': {
      statSync: () => ({ isFile: () => visible }),
      readFileSync(file) {
        if (!visible) throw new Error('not installed')
        return path.win32.normalize(file) === manifest ? JSON.stringify(launcher) : 'file'
      },
    },
    './startup_log': { createStartupLog: () => (event, fields) => log.push({ event, fields }) },
    './preferences': { readPreferences: () => ({}) },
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
      argv: address ? ['app', address] : ['app'],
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
  assert.deepEqual(run.requests, [{ host: '127.0.0.1', port: 9102 }])
  assert.equal(run.commands.length, 3)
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
  assert.equal(run.commands.length, 3)
})

test('a different listener keeps its questions and toast routes out of the running workspace', async () => {
  const run = await desktop({ port: '8642' })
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

test('a rejected probe offers a remedy and does not attempt navigation', async () => {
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
  const [{ args }] = run.commands.filter(({ args }) => args[2] === 'stop')
  assert.equal(JSON.parse(args[args.indexOf('--expected-owner') + 1]).process_identity, 'A')
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /changed/)
})

test('a status from another port never authorizes navigation', async () => {
  const run = await desktop({ wrongPort: true })
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /Try again/)
})

test('a managed status without a process identity cannot authorize navigation', async () => {
  const run = await desktop({ incompleteOwner: true })
  assert.equal(run.visits.length, 0)
  assert.match(run.startupPages.at(-1), /Try again/)
})

test('the app uses the configured port or the same fallback as the launcher', async () => {
  for (const [raw, port] of [['1', 1], ['00420', 420], ['65535', 65535], ['65536', 8642], ['1e4', 8642], ['0', 8642], ['-1', 8642], [' 8675', 8642], ['000001', 8642]]) {
    const run = await desktop({ port: raw })
    assert.deepEqual(run.locks, [{ port }])
    assert.deepEqual(run.requests, [{ host: '127.0.0.1', port }])
    assert.equal(run.commands.find(({ args }) => args[1] === 'listener').args.at(-1), String(port))
    assert.equal(run.visits[0].url, 'http://127.0.0.1:' + port + '/')
  }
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
  assert.equal(run.requests.length, 1)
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
  assert.equal(run.requests.length, 3)
  assert.equal(run.commands.some(({ args }) => args[2] === 'stop'), false)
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
  assert.equal(run.requests.length, 3)
  assert.equal(run.commands.some(({ args }) => args[2] === 'stop'), false)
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
