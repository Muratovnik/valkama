'use strict'

// The app's icon by the clock: while it stands, closing the last window leaves the app
// running. It is off until the person switches it on in Settings. It shows the tightest
// subscription quota window (`quota_icon.js`), read from the listener once a minute. How many
// questions wait for the owner stands in its hint and menu (`waiting_questions.js`) and not in
// the drawing: a second number at 16 pixels would read as the quota.

const { drawIcon, iconHint, iconLook } = require('./quota_icon')
const { waitingLine } = require('./waiting_questions')

/** The listener's own reader looks for new readings once a minute, so no reading is missed. */
const READ_MS = 60_000
/** The pointer over the icon asks for the questions again, unless they were just read. */
const HOVER_READ_MS = 5_000
/** Windows' tray icon at 100 %; another scale of the main screen multiplies it. */
const ICON_SIZE = 16

const WORDS = {
  en: {
    limits: 'Limits',
    open: 'Open Valkama',
    mini: 'Limits over other windows',
    remove: 'Remove the icon',
    quit: 'Quit Valkama',
    hintTitle: 'Valkama stays by the clock',
    hint: 'To keep the icon in sight, drag it from the hidden icons onto the taskbar.',
  },
  ru: {
    limits: 'Лимиты',
    open: 'Открыть Valkama',
    mini: 'Лимиты поверх окон',
    remove: 'Убрать значок',
    quit: 'Выйти из Valkama',
    hintTitle: 'Valkama осталась у часов',
    hint: 'Чтобы значок был всегда на виду, перетащите его из скрытых значков на панель задач.',
  },
}

/**
 * Put the icon up. `readGlance` answers the quota at a glance, or null when the listener
 * gave none, and `readWaiting` the questions waiting for the owner, or null likewise; `sign` tells Valkama's other processes that it stands (`icon_sign.js`);
 * `isMini` says whether the small window of the limits is switched on; `actions` are the
 * app's: `toggleLimits` and `openLimits` show the limits beside the icon's bounds they are
 * handed, `mini` switches the small window, `open` shows the app's window, `questions` the
 * questions in it, `remove` switches
 * the icon off, and `quit` ends the app.
 */
function showTrayIcon({ electron, locale, actions, sign, isMini, readGlance, readWaiting }) {
  const { Menu, Tray, nativeImage, nativeTheme, screen } = electron
  /** The last glance the listener gave, and whether the latest read of it failed. */
  let glance = null
  let failed = false
  /** The questions as last read: null when that read failed, undefined before the first. */
  let waiting
  let askedAt = 0
  let asked = 0
  let down = false

  function image() {
    const size = Math.round(ICON_SIZE * screen.getPrimaryDisplay().scaleFactor)
    const look = iconLook(glance, { failed, contrast: nativeTheme.shouldUseHighContrastColors })
    return nativeImage.createFromBitmap(drawIcon(look, size), { width: size, height: size })
  }

  const tray = new Tray(image())

  function draw() {
    if (down) return
    tray.setImage(image())
    // Before the first answer nothing is said, and a listener that does not answer says so itself.
    const silent = waiting === undefined || (waiting === null && failed)
    const lead = silent ? '' : waitingLine(waiting, locale())
    tray.setToolTip(iconHint(glance, locale(), { failed, lead }))
  }

  async function read() {
    const answer = await readGlance()
    failed = answer === null
    glance = answer ?? glance
    draw()
  }

  async function readQuestions() {
    askedAt = Date.now()
    const own = (asked += 1)
    const answer = await readWaiting()
    // A slower read started earlier must not bring an answered question back.
    if (own !== asked) return
    waiting = answer
    draw()
  }

  function readAll() {
    void read()
    void readQuestions()
  }

  function menu() {
    const words = WORDS[locale()]
    const questions = waitingLine(waiting, locale())
    return Menu.buildFromTemplate([
      // First, since Enter on the icon opens this menu: the limits are two presses away.
      { label: words.limits, click: () => actions.openLimits(tray.getBounds()) },
      ...(questions ? [{ label: questions, click: actions.questions }] : []),
      { label: words.open, click: actions.open },
      { type: 'separator' },
      { label: words.mini, type: 'checkbox', checked: isMini(), click: actions.mini },
      { label: words.remove, click: actions.remove },
      { label: words.quit, click: actions.quit },
    ])
  }

  tray.setToolTip('Valkama')
  readAll()
  const timer = setInterval(readAll, READ_MS)
  timer.unref() // the icon keeps the app running, not this
  screen.on('display-metrics-changed', draw)
  nativeTheme.on('updated', draw)
  tray.on('mouse-move', () => {
    if (!down && Date.now() - askedAt >= HOVER_READ_MS) void readQuestions()
  })
  tray.on('click', () => actions.toggleLimits(tray.getBounds()))
  // Built for each opening, in the language the workspace speaks then. The keyboard's
  // way in arrives here too: Windows sends an icon of this kind Enter as a mouse button.
  tray.on('right-click', () => tray.popUpContextMenu(menu()))

  return {
    /** Say once that the app is still there, when its last window has just closed. */
    hint() {
      const words = WORDS[locale()]
      tray.displayBalloon({ title: words.hintTitle, content: words.hint, iconType: 'info' })
    },
    /** Take the icon away on purpose; resolves once the other processes were told. */
    async takeDown() {
      down = true
      clearInterval(timer)
      screen.off('display-metrics-changed', draw)
      nativeTheme.off('updated', draw)
      tray.destroy()
      await sign.leave()
    },
  }
}

module.exports = { HOVER_READ_MS, READ_MS, WORDS, showTrayIcon }
