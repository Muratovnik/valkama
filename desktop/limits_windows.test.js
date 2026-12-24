'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')

const { SAME_CLICK_MS, SHOW_MS, createLimitsWindows } = require('./limits_windows')

const APP = 'http://127.0.0.1:9102/'
const ICON = { x: 1000, y: 1036, width: 32, height: 40 }
const display = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1032 },
}
const second = {
  id: 2,
  bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
}
const turn = () => new Promise((resolve) => setImmediate(resolve))

function limits(place) {
  const run = { windows: [], routes: [], failed: [], place, displays: [display] }
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super()
      Object.assign(this, { options, did: [], webContents: new EventEmitter() })
      this.loading = Promise.withResolvers()
      run.windows.push(this)
    }
    loadURL(url) {
      this.url = url
      return this.loading.promise
    }
    show() { this.did.push('show') }
    showInactive() { this.did.push('showInactive') }
    focus() { this.did.push('focus') }
    setBounds(bounds) { this.bounds = bounds }
    getBounds() { return this.bounds }
    isDestroyed() { return this.gone === true }
    destroy() {
      this.gone = true
      this.emit('closed')
    }
  }
  const at = ({ x }) => run.displays.find(({ bounds }) => x >= bounds.x && x < bounds.x + 1920)
  run.screen = Object.assign(new EventEmitter(), {
    getAllDisplays: () => run.displays,
    getPrimaryDisplay: () => display,
    getDisplayMatching: (bounds) => at(bounds) ?? display,
  })
  run.limits = createLimitsWindows({
    electron: { BrowserWindow, screen: run.screen },
    appUrl: APP,
    windowOptions: { webPreferences: { sandbox: true } },
    openRoute: (route) => run.routes.push(route),
    failed: (address) => run.failed.push(address),
    readPlace: () => run.place,
    keepPlace: (kept) => { run.place = kept },
    log() {},
  })
  return run
}

const press = (window, key) => {
  let taken = false
  window.webContents.emit('before-input-event', { preventDefault() { taken = true } }, {
    type: 'keyDown', key,
  })
  return taken
}

test('the panel opens at the icon once its page says its height, and takes the keyboard', () => {
  const run = limits()
  run.limits.togglePanel(ICON)
  const [panel] = run.windows
  assert.equal(panel.url, `${APP}limits`)
  assert.equal(panel.options.webPreferences.sandbox, true)
  assert.deepEqual([panel.options.frame, panel.options.skipTaskbar], [false, true])
  assert.deepEqual(panel.did, [])

  run.limits.takeHeight(panel.webContents, 300.4)
  assert.deepEqual(panel.did, ['show', 'focus'])
  assert.equal(panel.bounds.height, 301)
  assert.equal(panel.bounds.y + 301 + 8, ICON.y)
  run.limits.takeHeight(panel.webContents, 200)
  assert.equal(panel.bounds.y + 200 + 8, ICON.y, 'it stays by the icon as it changes')
  assert.deepEqual(panel.did, ['show', 'focus'])
  run.limits.closeAll()
})

test('a page slow to say its height is shown as it stands', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const run = limits()
  run.limits.openPanel(ICON)
  t.mock.timers.tick(SHOW_MS)
  assert.deepEqual(run.windows[0].did, ['show', 'focus'])
  run.limits.closeAll()
})

test('Escape, the loss of focus and a second click each close the panel', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const run = limits()
  const open = () => {
    t.mock.timers.tick(SAME_CLICK_MS)
    run.limits.togglePanel(ICON)
    return run.windows.at(-1)
  }
  const first = open()
  assert.equal(press(first, 'a'), false)
  assert.equal(first.gone, undefined)
  assert.equal(press(first, 'Escape'), true)
  assert.equal(first.gone, true)

  const next = open()
  next.emit('blur')
  assert.equal(next.gone, true)
  // The click that took the focus away arrives after the blur it caused.
  run.limits.togglePanel(ICON)
  assert.equal(run.windows.length, 2)

  const third = open()
  run.limits.togglePanel(ICON)
  assert.equal(third.gone, true)
  assert.equal(run.windows.length, 3)
})

test('a link leads to the app\'s window, and a page that cannot load says so once', async () => {
  const run = limits()
  run.limits.openPanel(ICON)
  const [panel] = run.windows
  const go = (url) => {
    let stopped = false
    panel.webContents.emit('will-navigate', { preventDefault() { stopped = true } }, url)
    return stopped
  }
  assert.equal(go(`${APP}modules/analytics/global?by=quota_five_hour`), true)
  assert.deepEqual(run.routes, ['/modules/analytics/global?by=quota_five_hour'])
  assert.equal(go(`${APP}limits`), false)
  assert.equal(go('https://elsewhere.invalid/'), false, 'the policy of every window answers')
  assert.equal(run.routes.length, 1)

  panel.loading.reject(new Error('refused'))
  await turn()
  assert.deepEqual([panel.gone, run.failed], [true, ['limits']])

  run.limits.openPanel(ICON)
  run.windows[1].emit('blur')
  run.windows[1].loading.reject(new Error('aborted'))
  await turn()
  assert.equal(run.failed.length, 1, 'a panel closed while it loads is no failure')
})

test('the small window never takes the keyboard and stands over the others once', () => {
  const run = limits()
  run.limits.settleMini(true)
  run.limits.settleMini(true)
  assert.equal(run.windows.length, 1)
  const [mini] = run.windows
  assert.equal(mini.url, `${APP}limits?mini`)
  assert.deepEqual([mini.options.focusable, mini.options.alwaysOnTop], [false, true])
  run.limits.takeHeight(mini.webContents, 150)
  assert.deepEqual(mini.did, ['showInactive'])

  run.limits.takeHeight(new EventEmitter(), 900)
  run.limits.takeHeight(mini.webContents, 'tall')
  assert.equal(mini.bounds.height, 150)
  run.limits.settleMini(false)
  assert.equal(mini.gone, true)
  assert.equal(run.screen.listenerCount('display-removed'), 0)
})

test('it is put back in sight when its monitor goes, and returns with it', () => {
  const run = limits()
  run.displays = [display, second]
  run.limits.settleMini(true)
  const [mini] = run.windows
  mini.bounds = { x: 2500, y: 300, width: 280, height: 120 }
  mini.emit('moved')
  const put = { ...mini.bounds }
  assert.equal(put.x, 2500)

  run.displays = [display]
  run.screen.emit('display-removed')
  assert.ok(mini.bounds.x + mini.bounds.width <= 1920)
  run.displays = [display, second]
  run.screen.emit('display-added')
  assert.deepEqual(mini.bounds, put)

  run.limits.closeAll()
  run.limits.settleMini(true)
  assert.deepEqual(run.windows[1].bounds, put, 'and the next start finds it there')
  run.limits.closeAll()
})

test('a small window whose page died is taken away and may be opened again', () => {
  const run = limits()
  run.limits.settleMini(true)
  run.windows[0].webContents.emit('render-process-gone')
  assert.equal(run.windows[0].gone, true)
  run.limits.settleMini(true)
  assert.equal(run.windows.length, 2)
  run.limits.closeAll()
})
