'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')

const { HOVER_READ_MS, READ_MS, WORDS, showTrayIcon } = require('./tray_icon')

const GLANCE = {
  tightest: { verdict: 'lasts', used_percent: 42, state: 'fresh' },
  accounts: [{ label: 'Work', windows: [{ kind: 'week', used_percent: 42, verdict: 'lasts' }] }],
}
const NONE = { count: 0, more: false }
const turn = () => new Promise((resolve) => setImmediate(resolve))

/**
 * The icon over fakes of Electron; `answers` are the reads of the quota, in order, and
 * `questions` those of what waits for the owner, the last of them repeated.
 */
function shown(answers, { questions = [NONE], locale = 'en' } = {}) {
  const seen = { images: [], hints: [], left: 0, opened: 0, asked: 0 }
  class Tray extends EventEmitter {
    constructor(image) {
      super()
      seen.tray = this
      seen.images.push(image)
    }
    setImage(image) { seen.images.push(image) }
    setToolTip(text) { seen.hints.push(text) }
    destroy() { seen.destroyed = true }
    popUpContextMenu(menu) { seen.menu = menu }
    getBounds() { return 'the icon' }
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
    locale: () => locale,
    readGlance: async () => answers.shift() ?? null,
    readWaiting: async () => {
      seen.asked += 1
      return questions.length > 1 ? questions.shift() : questions[0]
    },
    sign: { leave: async () => { seen.left += 1 } },
    isMini: () => false,
    actions: { questions: () => { seen.opened += 1 } },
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

/** The menu a right press opens, by its labels. */
function menuOf(seen) {
  seen.tray.emit('right-click')
  return seen.menu
}

test('the questions waiting lead the hint and open from the menu, and none leaves neither', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const questions = [{ count: 3, more: false }, { count: 1, more: true }, NONE]
  const { icon, seen } = shown([GLANCE, GLANCE, GLANCE], { questions, locale: 'ru' })
  await turn()
  assert.equal(seen.hints.at(-1), 'Ждут вашего ответа: 3\nWork: неделя 42\u00A0%')
  const [first, waiting] = menuOf(seen)
  assert.deepEqual([first.label, waiting.label], ['Лимиты', 'Ждут вашего ответа: 3'])
  waiting.click()
  assert.equal(seen.opened, 1)

  t.mock.timers.tick(READ_MS)
  await turn()
  assert.match(seen.hints.at(-1), /^Ждут вашего ответа: 1\+\n/)

  t.mock.timers.tick(READ_MS)
  await turn()
  assert.equal(seen.hints.at(-1), 'Work: неделя 42\u00A0%')
  assert.equal(menuOf(seen).some(({ label }) => label?.startsWith('Ждут')), false)
  await icon.takeDown()
})

test('a number of questions not read is never said as none', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const { icon, seen } = shown([GLANCE, null], { questions: [null] })
  await turn()
  assert.equal(seen.hints.at(-1), 'Waiting for your answer: ?\nWork: week 42%')
  // A listener that answers nothing says why both are missing, once.
  t.mock.timers.tick(READ_MS)
  await turn()
  assert.equal(seen.hints.at(-1), 'Valkama does not answer\nWork: week 42%')
  assert.equal(menuOf(seen)[1].label, 'Waiting for your answer: ?')
  await icon.takeDown()
})

test('pointing at the icon reads the questions again, and a late older answer changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const slow = Promise.withResolvers()
  const { icon, seen } = shown([GLANCE], { questions: [slow.promise, NONE] })
  await turn()
  seen.tray.emit('mouse-move')
  assert.equal(seen.asked, 1, 'they were just asked for')
  t.mock.timers.tick(HOVER_READ_MS)
  seen.tray.emit('mouse-move')
  seen.tray.emit('mouse-move')
  assert.equal(seen.asked, 2)
  await turn()
  slow.resolve({ count: 1, more: false })
  await turn()
  assert.equal(seen.hints.at(-1), 'Work: week 42%')
  await icon.takeDown()
})
