'use strict'

// The two windows of the workspace's limits page (`/limits`): the panel that opens at the
// icon by the clock and closes when it is left, and the small window that stays over every
// other and never takes the keyboard. Neither has a frame or a taskbar button, and each is
// as tall as its page says it needs.

const { keptPlace, miniPlace, panelPlace } = require('./limits_place')

const PANEL = { width: 380, height: 240 }
const MINI = { width: 280, height: 120 }
/** How long the panel waits for its page to say its height before it shows as it stands. */
const SHOW_MS = 700
/**
 * A click on the icon takes the focus from the open panel, which closes it before the
 * click arrives: a click this soon after meant to close it, not to open it again.
 */
const SAME_CLICK_MS = 300

const LOOK = {
  frame: false,
  show: false,
  resizable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  skipTaskbar: true,
  alwaysOnTop: true,
}

/**
 * `windowOptions` are what every window of the app has; `openRoute` shows a route of the
 * workspace in its window; `failed` hears that the page could not be shown; `readPlace` and
 * `keepPlace` hold the small window's place between runs.
 */
function createLimitsWindows({
  electron, appUrl, windowOptions, openRoute, failed, readPlace, keepPlace, log,
}) {
  const { BrowserWindow, screen } = electron
  let panel = null
  let panelLeft = Number.NEGATIVE_INFINITY
  let mini = null

  function open(address, size, extra) {
    const window = new BrowserWindow({ ...windowOptions, ...LOOK, ...size, ...extra })
    window.webContents.on('will-navigate', (event, url) => {
      const { origin, pathname, search } = new URL(url)
      if (origin !== new URL(appUrl).origin || pathname === '/limits') return
      event.preventDefault()
      openRoute(`${pathname}${search}`)
    })
    // Its page gone, a window that stands over every other would be an empty plate.
    window.webContents.on('render-process-gone', () => window.destroy())
    // A window closed while its page still loads rejects the load; nothing is wrong then.
    window.loadURL(`${appUrl}${address}`).catch((error) => {
      if (window.isDestroyed()) return
      log('limits-failed', { address, error: error.message })
      window.destroy()
      failed(address)
    })
    return window
  }

  function closePanel() {
    if (!panel) return
    const { window, timer } = panel
    panel = null
    panelLeft = Date.now()
    clearTimeout(timer)
    if (!window.isDestroyed()) window.destroy()
  }

  function placePanel() {
    const { window, icon, height } = panel
    const display = icon?.width ? screen.getDisplayMatching(icon) : screen.getPrimaryDisplay()
    window.setBounds(panelPlace(icon, display, { width: PANEL.width, height }))
  }

  function showPanel() {
    if (!panel || panel.shown) return
    panel.shown = true
    panel.window.show()
    panel.window.focus()
  }

  /** Open the panel beside the icon at `icon`, or close the one that stands. */
  function togglePanel(icon) {
    if (panel) {
      closePanel()
      return
    }
    if (Date.now() - panelLeft < SAME_CLICK_MS) return
    openPanel(icon)
  }

  function openPanel(icon) {
    closePanel()
    const window = open('limits', PANEL)
    panel = { window, icon, height: PANEL.height, shown: false, timer: null }
    panel.timer = setTimeout(showPanel, SHOW_MS)
    placePanel()
    window.on('blur', closePanel)
    window.on('closed', closePanel)
    window.webContents.on('before-input-event', (event, { type, key }) => {
      if (type !== 'keyDown' || key !== 'Escape') return
      event.preventDefault()
      closePanel()
    })
  }

  function placeMini() {
    if (!mini) return
    const size = { width: MINI.width, height: mini.height }
    mini.window.setBounds(
      miniPlace(readPlace(), screen.getAllDisplays(), screen.getPrimaryDisplay(), size),
    )
  }

  function closeMini() {
    if (!mini) return
    const { window } = mini
    mini = null
    for (const change of SCREEN_CHANGES) screen.off(change, placeMini)
    if (!window.isDestroyed()) window.destroy()
  }

  /** Show the small window or take it away. */
  function settleMini(on) {
    if (!on) closeMini()
    if (!on || mini) return
    // Windows never activates a window that cannot be focused: not when it appears, not
    // on a click, not while it is dragged. The panel is the keyboard's way to the same page.
    const window = open('limits?mini', MINI, { focusable: false })
    mini = { window, height: MINI.height }
    placeMini()
    for (const change of SCREEN_CHANGES) screen.on(change, placeMini)
    // Sent when a drag ends, so only by the person; not when Windows or this app moves it.
    window.on('moved', () => {
      const bounds = window.getBounds()
      keepPlace(keptPlace(readPlace(), screen.getDisplayMatching(bounds), bounds))
      placeMini()
    })
    window.on('closed', closeMini)
  }

  /** A page of either window said how tall it is. */
  function takeHeight(contents, height) {
    if (!Number.isFinite(height) || height <= 0) return
    const tall = Math.ceil(height)
    if (panel?.window.webContents === contents) {
      panel.height = tall
      placePanel()
      showPanel()
    } else if (mini?.window.webContents === contents) {
      mini.height = tall
      placeMini()
      mini.window.showInactive()
    }
  }

  return {
    closeAll() {
      closePanel()
      closeMini()
    },
    closePanel,
    openPanel,
    settleMini,
    takeHeight,
    togglePanel,
  }
}

const SCREEN_CHANGES = ['display-added', 'display-removed', 'display-metrics-changed']

module.exports = { SAME_CLICK_MS, SHOW_MS, createLimitsWindows }
