'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { setImmediate } = require('node:timers/promises')
const vm = require('node:vm')

function runDesktop() {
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
  class BrowserWindow extends EventEmitter {
    constructor() {
      super()
      this.webContents = new EventEmitter()
      windows.push(this)
    }
    isVisible() {
      return true
    }
    loadURL(url) {
      loads.push(url)
      return Promise.resolve()
    }
  }
  const main = readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  vm.runInNewContext(main, {
    __dirname,
    process: { argv: ['Valkama.exe'], env: { LOCALAPPDATA: localAppData }, uptime: () => 1 },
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
          async establishServer({ launcher }) {
            established.push(launcher?.shim ?? null)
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

test('Retry recovers a repaired launcher in the same desktop window', async () => {
  const desktop = runDesktop()
  await setImmediate()
  assert.deepEqual(desktop.established, [null])
  assert.equal(desktop.windows.length, 1)
  const failurePage = decodeURIComponent(desktop.loads.at(-1))
  assert.match(failurePage, /missing launcher/)
  const retryLink = failurePage.match(/href="([^"]+\/retry)"/)?.[1]
  assert.ok(retryLink)
  const shim = desktop.restoreLauncher()
  desktop.windows[0].webContents.emit('will-navigate', {}, retryLink)
  await setImmediate()
  assert.deepEqual(desktop.established, [null, shim])
  assert.equal(desktop.windows.length, 1)
  assert.equal(desktop.loads.at(-1), 'http://127.0.0.1:8642/')
})
