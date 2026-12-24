'use strict'

// The app's icon by the clock: while it stands, closing the last window leaves the app
// running. It is off until the person switches it on in Settings. It shows the tightest
// subscription quota window (`quota_icon.js`), read from the listener once a minute.

const { drawIcon, iconHint, iconLook } = require('./quota_icon')

/** The listener's own reader looks for new readings once a minute, so no reading is missed. */
const READ_MS = 60_000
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
 * gave none; `sign` tells Valkama's other processes that it stands (`icon_sign.js`);
 * `isMini` says whether the small window of the limits is switched on; `actions` are the
 * app's: `toggleLimits` and `openLimits` show the limits beside the icon's bounds they are
 * handed, `mini` switches the small window, `open` shows the app's window, `remove` switches
 * the icon off, and `quit` ends the app.
 */
function showTrayIcon({ electron, locale, actions, sign, isMini, readGlance }) {
  const { Menu, Tray, nativeImage, nativeTheme, screen } = electron
  /** The last glance the listener gave, and whether the latest read of it failed. */
  let glance = null
  let failed = false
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
    tray.setToolTip(iconHint(glance, locale(), { failed }))
  }

  async function read() {
    const answer = await readGlance()
    failed = answer === null
    glance = answer ?? glance
    draw()
  }

  function menu() {
    const words = WORDS[locale()]
    return Menu.buildFromTemplate([
      // First, since Enter on the icon opens this menu: the limits are two presses away.
      { label: words.limits, click: () => actions.openLimits(tray.getBounds()) },
      { label: words.open, click: actions.open },
      { type: 'separator' },
      { label: words.mini, type: 'checkbox', checked: isMini(), click: actions.mini },
      { label: words.remove, click: actions.remove },
      { label: words.quit, click: actions.quit },
    ])
  }

  tray.setToolTip('Valkama')
  void read()
  const timer = setInterval(() => void read(), READ_MS)
  timer.unref() // the icon keeps the app running, not this
  screen.on('display-metrics-changed', draw)
  nativeTheme.on('updated', draw)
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

module.exports = { READ_MS, WORDS, showTrayIcon }
