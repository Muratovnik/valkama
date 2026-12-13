'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { setImmediate } = require('node:timers/promises')
const vm = require('node:vm')

function runDesktop({ args = [], port, probe, open = () => Promise.resolve() } = {}) {
  const localAppData = path.resolve('fake-local-app-data')
  const directory = path.join(localAppData, 'Valkama', 'bin')
  const python = path.join(localAppData, 'python.exe')
  const source = path.join(localAppData, 'valkama.py')
  const command = 'valkama.cmd'
  const shim = 'valkama-launcher.py'
  const files = new Map([
    [path.join(directory, command), 'fake launcher command'],
    [path.join(directory, shim), 'fake launcher shim'],
    [python, 'fake interpreter'],
    [source, 'fake pinned source'],
  ])
  const manifestPath = path.join(directory, 'valkama-launcher.json')
  const file = (name) => {
    if (!files.has(name)) throw new Error('missing fixture file')
    return files.get(name)
  }
  const app = new EventEmitter()
  app.getPath = () => localAppData
  app.getPreferredSystemLanguages = () => ['en']
  app.requestSingleInstanceLock = () => true
  app.whenReady = () => Promise.resolve()
  const ipcMain = new EventEmitter()
  ipcMain.handle = () => {}
  const established = []
  const loads = []
  const windows = []
  app.isReady = () => windows.length > 0
  class BrowserWindow extends EventEmitter {
    constructor() {
      super()
      this.webContents = new EventEmitter()
      windows.push(this)
    }
    isVisible() {
      return true
    }
    isMinimized() {
      return false
    }
    setAlwaysOnTop() {}
    show() {}
    focus() {}
    loadURL(url) {
      loads.push(url)
      return open(url)
    }
  }
  const main = readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  vm.runInNewContext(main, {
    __dirname,
    process: {
      argv: ['Valkama.exe', ...args],
      env: { LOCALAPPDATA: localAppData, VALKAMA_PORT: port },
      uptime: () => 1,
    },
    require(name) {
      if (name === 'electron') {
        return { app, BrowserWindow, ipcMain, Menu: { setApplicationMenu() {} } }
      }
      if (name === 'node:fs') {
        return {
          readFileSync: file,
          statSync(name) {
            file(name)
            return { isFile: () => true }
          },
        }
      }
      if (name === './preferences') return { readPreferences: () => ({}) }
      if (name === './startup_log') return { createStartupLog: () => () => {} }
      if (name === './server_startup') {
        return {
          async establishServer({ launcher }, { allowRestart }) {
            established.push(launcher?.shim ?? null)
            if (probe) return probe(allowRestart)
            return launcher
              ? { ok: true, mode: 'reused' }
              : { ok: false, phase: 'failed', kind: 'launcher', detail: 'missing launcher' }
          },
        }
      }
      return require(name)
    },
  })
  return {
    relaunch(...argv) {
      app.emit('second-instance', {}, ['Valkama.exe', ...argv])
    },
    ipcMain,
    established,
    loads,
    windows,
    restoreLauncher() {
      files.set(
        manifestPath,
        JSON.stringify({
          schema_version: 1,
          platform: 'nt',
          python,
          source_script: source,
          files: Object.fromEntries(
            [command, shim].map((name) => [
              name,
              createHash('sha256').update(file(path.join(directory, name))).digest('hex'),
            ]),
          ),
        }),
      )
      return path.join(directory, shim)
    },
  }
}

function retry(desktop) {
  const failurePage = decodeURIComponent(desktop.loads.at(-1))
  const retryLink = failurePage.match(/href="([^"]+\/retry)"/)?.[1]
  assert.ok(retryLink)
  desktop.windows[0].webContents.emit('will-navigate', {}, retryLink)
}

test('Retry recovers a repaired launcher in the same desktop window', async () => {
  const desktop = runDesktop()
  await setImmediate()
  assert.deepEqual(desktop.established, [null])
  assert.equal(desktop.windows.length, 1)
  assert.match(decodeURIComponent(desktop.loads.at(-1)), /missing launcher/)
  const shim = desktop.restoreLauncher()
  retry(desktop)
  await setImmediate()
  assert.deepEqual(desktop.established, [null, shim])
  assert.equal(desktop.windows.length, 1)
  assert.equal(desktop.loads.at(-1), 'http://127.0.0.1:8642/')
})

test('Retry keeps the requested card when its first navigation fails', async () => {
  const card = 'http://127.0.0.1:8642/open/MAIN-1?in=browser&reveal=question'
  let rejectLoad = true
  const desktop = runDesktop({
    args: ['valkama://open/MAIN-1?reveal=question'],
    open(url) {
      if (url === card && rejectLoad) {
        rejectLoad = false
        return Promise.reject(new Error('connection reset'))
      }
      return Promise.resolve()
    },
  })
  desktop.restoreLauncher()
  await setImmediate()
  assert.equal(desktop.loads.at(-2), card)
  assert.match(decodeURIComponent(desktop.loads.at(-1)), /connection reset/)
  retry(desktop)
  await setImmediate()
  assert.equal(desktop.loads.at(-1), card)
})

test('another launch rechecks a repaired launcher without reloading a healthy page', async () => {
  const desktop = runDesktop()
  await setImmediate()
  const shim = desktop.restoreLauncher()
  desktop.relaunch()
  await setImmediate()
  assert.deepEqual(desktop.established, [null, shim])
  const url = 'http://127.0.0.1:8642/'
  assert.equal(desktop.loads.at(-1), url)
  assert.equal(desktop.windows.length, 1)
  const { webContents } = desktop.windows[0]
  const sent = []
  webContents.send = (...args) => sent.push(args)
  desktop.ipcMain.emit('valkama:open-route-ready', {
    sender: webContents,
    senderFrame: { url, parent: null },
  })
  const before = desktop.loads.slice()
  desktop.relaunch()
  desktop.relaunch('valkama://open/MAIN-2')
  await setImmediate()
  assert.deepEqual(desktop.loads, before)
  assert.deepEqual(desktop.established, [null, shim])
  assert.deepEqual(sent, [['valkama:open-route', '/open/MAIN-2?in=browser']])
})

test('a refused relaunch keeps the requested card until the service is ready', async () => {
  const permissions = []
  const desktop = runDesktop({
    args: ['valkama://open/MAIN-1?reveal=question'],
    probe(allowRestart) {
      permissions.push(allowRestart)
      return permissions.length < 3
        ? { ok: false, phase: 'failed', kind: 'foreign', detail: 'foreign listener' }
        : { ok: true, mode: 'reused' }
    },
  })
  desktop.restoreLauncher()
  await setImmediate()
  desktop.relaunch()
  await setImmediate()
  assert.match(decodeURIComponent(desktop.loads.at(-1)), /foreign listener/)
  assert.ok(desktop.loads.every((url) => url.startsWith('data:')))
  desktop.relaunch()
  await setImmediate()
  assert.deepEqual(permissions, [false, false, false])
  assert.equal(desktop.loads.at(-1), 'http://127.0.0.1:8642/open/MAIN-1?in=browser&reveal=question')
})

test('relaunch checks stale service without approving restart and joins pending startup', async () => {
  const permissions = []
  const pending = Promise.withResolvers()
  const desktop = runDesktop({
    probe(allowRestart) {
      permissions.push(allowRestart)
      return permissions.length === 1 ? { ok: false, phase: 'stale' } : pending.promise
    },
  })
  desktop.restoreLauncher()
  await setImmediate()
  assert.match(decodeURIComponent(desktop.loads.at(-1)), /out of date/)
  desktop.relaunch('valkama://open/MAIN-2')
  desktop.relaunch('valkama://open/MAIN-3')
  desktop.relaunch()
  pending.resolve({ ok: true, mode: 'reused' })
  await setImmediate()
  assert.deepEqual(permissions, [false, false])
  assert.equal(desktop.loads.at(-1), 'http://127.0.0.1:8642/open/MAIN-3?in=browser')
})

test('a launch before app ready and a launch after close each reach their card', async () => {
  const desktop = runDesktop()
  desktop.restoreLauncher()
  desktop.relaunch('valkama://open/MAIN-1')
  await setImmediate()
  assert.equal(desktop.loads.at(-1), 'http://127.0.0.1:8642/open/MAIN-1?in=browser')
  desktop.windows[0].emit('closed')
  desktop.relaunch('valkama://open/MAIN-2')
  await setImmediate()
  assert.equal(desktop.windows.length, 2)
  assert.equal(desktop.loads.at(-1), 'http://127.0.0.1:8642/open/MAIN-2?in=browser')
})

test('desktop accepts only listener ports the launcher accepts', async () => {
  for (const [port, expected] of [
    ['09123', 9123], ['65535', 65535], ['1', 1], ['0', 8642],
    ['65536', 8642], ['000001', 8642], ['1e2', 8642], [' 80', 8642],
  ]) {
    const desktop = runDesktop({ port })
    desktop.restoreLauncher()
    await setImmediate()
    assert.equal(desktop.loads.at(-1), `http://127.0.0.1:${expected}/`, port)
  }
})
