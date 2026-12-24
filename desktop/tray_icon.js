'use strict'

// The app's icon by the clock: while it stands, closing the last window leaves the app
// running. It is off until the person switches it on in Settings.

const WORDS = {
  en: {
    tooltip: 'Valkama',
    open: 'Open Valkama',
    remove: 'Remove the icon',
    quit: 'Quit Valkama',
    hintTitle: 'Valkama stays by the clock',
    hint: 'To keep the icon in sight, drag it from the hidden icons onto the taskbar.',
  },
  ru: {
    tooltip: 'Valkama',
    open: 'Открыть Valkama',
    remove: 'Убрать значок',
    quit: 'Выйти из Valkama',
    hintTitle: 'Valkama осталась у часов',
    hint: 'Чтобы значок был всегда на виду, перетащите его из скрытых значков на панель задач.',
  },
}

/**
 * Put the icon up. `sign` tells Valkama's other processes that it stands (`icon_sign.js`);
 * `actions` are the app's: `open` shows the window, `remove` switches the icon off, and
 * `quit` ends the app.
 */
function showTrayIcon({ electron, image, locale, actions, sign }) {
  const { Menu, Tray } = electron
  const tray = new Tray(image)

  function menu() {
    const words = WORDS[locale()]
    return Menu.buildFromTemplate([
      { label: words.open, click: actions.open },
      { type: 'separator' },
      { label: words.remove, click: actions.remove },
      { label: words.quit, click: actions.quit },
    ])
  }

  tray.setToolTip(WORDS[locale()].tooltip)
  tray.on('click', actions.open)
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
      tray.destroy()
      await sign.leave()
    },
  }
}

module.exports = { WORDS, showTrayIcon }
