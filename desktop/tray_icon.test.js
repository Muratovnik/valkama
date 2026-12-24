'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')

const { READ_MS, WORDS, showTrayIcon } = require('./tray_icon')

const GLANCE = {
  tightest: { verdict: 'lasts', used_percent: 42, state: 'fresh' },
  accounts: [{ label: 'Work', windows: [{ kind: 'week', used_percent: 42, verdict: 'lasts' }] }],
}
const turn = () => new Promise((resolve) => setImmediate(resolve))

/** The icon over fakes of Electron; `answers` are the reads of the listener, in order. */
function shown(answers) {
  const seen = { images: [], hints: [], left: 0 }
  class Tray extends EventEmitter {
    constructor(image) {
      super()
      seen.images.push(image)
    }
    setImage(image) { seen.images.push(image) }
    setToolTip(text) { seen.hints.push(text) }
    destroy() { seen.destroyed = true }
  }
  const screen = Object.assign(new EventEmitter(), {
    scale: 1,
    getPrimaryDisplay: () => ({ scaleFactor: screen.scale }),
  })
  const nativeTheme = Object.assign(new EventEmitter(), { shouldUseHighContrastColors: false })
  const icon = showTrayIcon({
    electron: {
      Tray, screen, nativeTheme,
      Menu: { buildFromTemplate: (template) => template },
      nativeImage: { createFromBitmap: (pixels, { width }) => ({ pixels, width }) },
    },
    locale: () => 'en',
    readGlance: async () => answers.shift() ?? null,
    sign: { leave: async () => { seen.left += 1 } },
    actions: { open() {}, remove() {}, quit() {} },
  })
  return { icon, nativeTheme, screen, seen }
}

test('every word of the icon is said in both languages', () => {
  assert.deepEqual(Object.keys(WORDS.ru), Object.keys(WORDS.en))
  for (const words of Object.values(WORDS)) {
    for (const [name, text] of Object.entries(words)) assert.ok(text.trim(), name)
  }
})

test('a listener that stops answering leaves the last number, marked, until it answers', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { icon, seen } = shown([GLANCE, null, GLANCE])
  await turn()
  assert.equal(seen.hints.at(-1), 'Work: week 42%')
  const fresh = seen.images.at(-1).pixels

  t.mock.timers.tick(READ_MS)
  await turn()
  assert.match(seen.hints.at(-1), /^Valkama does not answer\nWork: week 42%$/)
  assert.notDeepEqual(seen.images.at(-1).pixels, fresh)

  t.mock.timers.tick(READ_MS)
  await turn()
  assert.deepEqual(seen.images.at(-1).pixels, fresh)
  await icon.takeDown()
})

test('a change of scale or contrast draws the icon anew, and none after it is gone', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { icon, nativeTheme, screen, seen } = shown([GLANCE])
  await turn()
  assert.equal(seen.images.at(-1).width, 16)
  screen.scale = 1.5
  screen.emit('display-metrics-changed')
  assert.equal(seen.images.at(-1).width, 24)
  const coloured = seen.images.at(-1).pixels
  nativeTheme.shouldUseHighContrastColors = true
  nativeTheme.emit('updated')
  assert.notDeepEqual(seen.images.at(-1).pixels, coloured)

  await icon.takeDown()
  const drawn = seen.images.length
  screen.emit('display-metrics-changed')
  nativeTheme.emit('updated')
  t.mock.timers.tick(READ_MS)
  await turn()
  assert.equal(seen.images.length, drawn)
  assert.deepEqual([seen.destroyed, seen.left], [true, 1])
})
