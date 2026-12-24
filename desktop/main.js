'use strict'

// Native window for Valkama. The product itself stays where it is: this process
// only makes sure the local Python server is listening and shows its page in a
// Chromium window, so nothing here duplicates what the page already does.
//
// The window comes first. It used to be created only after every check had
// passed, so a click showed nothing for seconds and a failure arrived as the
// first sign of life. Now it opens on app-ready with a starting page, the
// server is found or started behind it, and the same window then shows
// Valkama, or the failure and its remedy.

const electron = require('electron')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { readFileSync, statSync } = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { raiseSign, signPath } = require('./icon_sign')
const {
  LAUNCHER_COMMAND_NAME,
  LAUNCHER_MANIFEST_NAME,
  LAUNCHER_SHIM_NAME,
  configuredPort,
  parseJsonObject,
  parseRuntimeJson,
  validateLauncherBootstrap,
} = require('./runtime_contract')
const { contextMenuTemplate, pageLocale } = require('./context_menu')
const {
  QUESTIONS_ROUTE,
  howToOpen,
  isAddress,
  openPathFromArgv,
  openPathUrl,
  refusesLaunch,
  saysItListens,
} = require('./open_path')
const { createLimitsWindows } = require('./limits_windows')
const { claudeLiveness } = require('./live_sessions')
const { readListener } = require('./listener_request')
const { discoverSupportedOpeners } = require('./opener_catalog')
const { fetchOpenPlan } = require('./open_plan_request')
const {
  establishServer,
  runJsonProcess,
  verifyStartedOwnership,
  watchEnsure,
} = require('./server_startup')
const {
  askedSwitches,
  iconSwitches,
  keepPreferences,
  readPreferences,
  rememberPreferences,
} = require('./preferences')
const { openSessionRequest } = require('./session_opener')
const { createStartupLog } = require('./startup_log')
const { resolveLocale, startupAction, startupPageUrl, startupView } = require('./startup_page')
const { showTrayIcon } = require('./tray_icon')
const { WAITING_PATH, waitingOf } = require('./waiting_questions')
const { guardWindow } = require('./window_policy')

const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, shell } = electron

const PORT = configuredPort(process.env)
const HOST = '127.0.0.1'
const URL = `http://${HOST}:${PORT}/`

const exeStartedAt = process.getCreationTime?.() ?? Date.now() - process.uptime() * 1000
const log = createStartupLog({ directory: os.tmpdir(), pid: process.pid, startedAt: exeStartedAt })
log('main-start', { port: PORT, packaged: app.isPackaged })

// The stable launcher is the desktop's only server identity. Its manifest and
// the hashes of its files are verified here before its Python/shim pair is
// invoked: that check is the trust root of the code it runs, so it cannot move
// into that code. A checkout move updates that one manifest; neither this app
// nor a running listener changes identity.
function fileExists(file) {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

function fileState(file) {
  try {
    return {
      exists: statSync(file).isFile(),
      sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
    }
  } catch {
    return { exists: false, sha256: '' }
  }
}

function readLauncherBootstrap() {
  const localAppData = process.env.LOCALAPPDATA || ''
  const directory = localAppData ? path.join(localAppData, 'Valkama', 'bin') : ''
  const manifestPath = directory ? path.join(directory, LAUNCHER_MANIFEST_NAME) : ''
  let manifest = null
  try {
    manifest = parseJsonObject(readFileSync(manifestPath, 'utf8'))
  } catch {
    // The validator below owns the actionable failure wording.
  }
  return validateLauncherBootstrap({
    directory,
    manifest,
    fileState: {
      [LAUNCHER_COMMAND_NAME]: fileState(path.join(directory, LAUNCHER_COMMAND_NAME)),
      [LAUNCHER_SHIM_NAME]: fileState(path.join(directory, LAUNCHER_SHIM_NAME)),
    },
    pythonExists: fileExists(manifest?.python || ''),
    sourceExists: fileExists(manifest?.source_script || ''),
  })
}

/** Retry can reuse a listener an earlier child still serves. Keep each child until it exits. */
const serverProcesses = new Set()
let mainWindow = null
/** What the starting page offers right now; a remedy link outside it is ignored. */
let offeredActions = []
let offeredOwner = null
/** The one startup in flight, so a second request joins it instead of racing it. */
let starting = null
let focusWhenCreated = false
let uiLoadedOnce = false
/** The card a launch asked for, until Valkama can be shown; the newest launch wins. */
let requestedPath = openPathFromArgv(process.argv)
/** Only this attempt may consume its route or replace the starting page. */
let activeLoad = null
/** The word a listener that collects all day starts the app with: its icon and no window. */
const ICON_ONLY = '--tray'
/** The word the installer asks the app by the clock to end with, for its files to be replaced. */
const LEAVE = '--leave'
/** The app's icon by the clock while it stands (`tray_icon.js`), or null. */
let trayIcon = null
/** Brings the window up, or opens it; set once this launch was accepted. */
let showWindow = null
/** Whether the app is ending: its windows then close for that alone. */
let quitting = false
/** Whether the window holds Valkama rather than the starting page. */
let showingValkama = false
/** Whether the page now in the window said it takes routes over the bridge. */
let pageListens = false

function isValkamaSender(event) {
  const senderUrl = event.senderFrame?.url || event.sender.getURL()
  return typeof senderUrl === 'string' && senderUrl.startsWith(URL)
}

ipcMain.on('valkama:open-route-ready', (event) => {
  if (saysItListens(event, { appUrl: URL, mainContents: mainWindow?.webContents })) {
    pageListens = true
    openRequestedPath()
  }
})

function protocolAvailability(protocol) {
  try {
    return app.getApplicationNameForProtocol(`${protocol}://`) ? 'available' : 'unavailable'
  } catch {
    return 'unknown'
  }
}

ipcMain.handle('valkama:open-session', async (event, request) => {
  const senderUrl = event.senderFrame?.url || event.sender.getURL()
  // The page names a target; the plan comes from the server, asked from here.
  return openSessionRequest({
    senderUrl,
    appUrl: URL,
    request,
    shell,
    clipboard,
    spawn,
    fetchPlan: (parameters) => fetchOpenPlan(URL, parameters),
    liveness: (session) => claudeLiveness(session),
    log,
  })
})

ipcMain.handle('valkama:list-session-openers', async (event) => {
  if (!isValkamaSender(event)) return []
  return discoverSupportedOpeners({
    protocolAvailability,
  })
})

async function runListenerJson(launcher, args, port) {
  const result = await runJsonProcess(launcher.python, [launcher.shim, ...args])
  const { payload } = result
  if (payload && payload.port !== port) {
    return { payload: null, detail: 'the launcher did not confirm the requested listener port' }
  }
  if (
    payload?.state === 'managed' &&
    (!Number.isInteger(payload.pid) ||
      payload.pid <= 0 ||
      typeof payload.executable_path !== 'string' ||
      !payload.executable_path ||
      typeof payload.process_identity !== 'string' ||
      !payload.process_identity)
  ) {
    return { payload: null, detail: 'the managed listener status lacked its process identity' }
  }
  return result
}

async function readListenerRuntime(timeout) {
  const { reachable, status, body } = await readListener(
    { host: HOST, port: PORT, path: '/api/runtime' },
    timeout,
  )
  return {
    reachable,
    incomplete: status === 0,
    payload: status === 200 ? parseRuntimeJson(body) : null,
  }
}

/**
 * Ask the launcher for the server, as a child this app owns: with `--serve`,
 * the same process becomes the server when the port is free. No port is passed:
 * the launcher reads the one configuration names and the answer is refused
 * unless it is the port this window uses.
 */
function spawnEnsure(launcher, { restart, expectedOwner }) {
  const args = [launcher.shim, 'launcher', 'ensure-listener', '--directory', launcher.directory, '--serve']
  if (restart) args.push('--restart', restart)
  if (expectedOwner) args.push('--expected-owner', JSON.stringify(expectedOwner))
  const child = spawn(launcher.python, args, {
    detached: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  serverProcesses.add(child)
  const watched = watchEnsure(child, { marker: `Valkama on ${URL}`, log })
  void watched.exited.then((exit) => {
    log('server-exited', {
      pid: child.pid,
      code: exit.code,
      signal: exit.signal,
      error: exit.error,
    })
    serverProcesses.delete(child)
  })
  return watched
}

function readOwnership(launcher, port) {
  const args = ['launcher', 'listener', 'status', '--directory', launcher.directory, '--port', String(port)]
  return runListenerJson(launcher, args, port)
}

function startupDeps({ launcher, detail }) {
  if (!launcher) return { launcher: null, bootstrapDetail: detail }
  return {
    launcher,
    port: PORT,
    spawnEnsure: (options) => spawnEnsure(launcher, options),
    readOwnership: () => readOwnership(launcher, PORT),
    probe: readListenerRuntime,
    // A wait never holds the process open: the decision's deadline outlives
    // every decision that ends in time.
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
    now: Date.now,
    log,
  }
}

// The starting page speaks the workspace's language and draws its rail where the
// workspace will from the first frame, from what the page last reported
// (`preferences.js`).
function preferencesFile() {
  return path.join(app.getPath('userData'), 'valkama-desktop.json')
}

function startupLocale() {
  return resolveLocale(
    readPreferences(preferencesFile()).locale ?? null,
    app.getPreferredSystemLanguages(),
  )
}

ipcMain.on('valkama:preferences', (event, reported) => {
  if (!isValkamaSender(event)) return
  try {
    rememberPreferences(preferencesFile(), reported)
  } catch {
    // Unwritable: the next start draws what it remembered before, or the defaults.
  }
})

/** What the main window and a document's own window have alike. */
const EVERY_WINDOW = {
  // The window is the chrome the workspace panel lies on, so this is
  // `--color-navigation` rather than `--color-canvas`: the frame paints before the shell
  // does, and the first thing drawn should be the ground it keeps.
  backgroundColor: '#030405', // --color-navigation
  autoHideMenuBar: true,
  // Packaged, `__dirname` is inside app.asar and the repository's
  // `windows/` is not shipped, so this path named nothing and the window
  // fell back to the icon electron-builder embeds in Valkama.exe from the
  // same file (`build.win.icon`). Only a run from source needs it: there
  // the executable is electron.exe, which carries Electron's own icon.
  icon: app.isPackaged ? undefined : path.join(__dirname, '..', 'windows', 'valkama.ico'),
  webPreferences: {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    preload: path.join(__dirname, 'preload.js'),
  },
}

/** What the listener says of the quota at a glance, or null when it gives no answer. */
async function readQuotaGlance() {
  const offset = -new Date().getTimezoneOffset()
  const { status, body } = await readListener(
    { host: HOST, port: PORT, path: `/api/analytics/quota/glance?utc_offset=${offset}` },
    15000,
  )
  if (status !== 200) return null
  // A small window whose page could not be shown before gets another try now.
  settleMini()
  return parseJsonObject(body)?.quota_glance ?? null
}

/** How many questions wait for the owner, or null when the listener gives no number. */
async function readWaiting() {
  const { status, body } = await readListener({ host: HOST, port: PORT, path: WAITING_PATH }, 15000)
  return status === 200 ? waitingOf(parseJsonObject(body)) : null
}

const switches = () => iconSwitches(readPreferences(preferencesFile()))

/** The limits' own windows: the panel at the icon, and the small one over the others. */
const limits = createLimitsWindows({
  electron,
  appUrl: URL,
  windowOptions: EVERY_WINDOW,
  log,
  openRoute: (route) => {
    limits.closePanel()
    openHere(route)
  },
  // The app's window finds or starts the server, and says what is wrong when it cannot.
  failed: (address) => {
    if (address === 'limits') showWindow?.()
  },
  readPlace: () => readPreferences(preferencesFile()).miniPlace,
  keepPlace: (miniPlace) => keepPreferences(preferencesFile(), { miniPlace }),
})

ipcMain.on('valkama:limits-height', (event, height) => {
  if (isValkamaSender(event)) limits.takeHeight(event.sender, height)
})

/** The small window stands while its switch is on and the icon, whose menu closes it, is up. */
function settleMini() {
  limits.settleMini(Boolean(trayIcon) && switches().mini)
}

/** Put the icon by the clock up or take it away, as the preference says now. */
async function settleTrayIcon() {
  const { tray } = switches()
  if (tray === Boolean(trayIcon)) {
    settleMini()
    return
  }
  if (!tray) {
    const leaving = trayIcon
    trayIcon = null
    limits.closeAll()
    await leaving.takeDown()
    log('icon-down')
    return
  }
  trayIcon = showTrayIcon({
    electron,
    locale: startupLocale,
    readGlance: readQuotaGlance,
    readWaiting,
    sign: raiseSign({ path: signPath(process.env), log }),
    isMini: () => switches().mini,
    actions: {
      toggleLimits: limits.togglePanel,
      openLimits: limits.openPanel,
      mini: () => void changeIconSwitches({ mini: !switches().mini }),
      open: () => showWindow?.(),
      questions: () => openHere(QUESTIONS_ROUTE),
      remove: () => void changeIconSwitches({ tray: false }),
      quit: () => void quitWithIcon(),
    },
  })
  log('icon-up')
  settleMini()
}

async function changeIconSwitches(asked) {
  keepPreferences(preferencesFile(), asked)
  await settleTrayIcon()
  if (!trayIcon && !mainWindow) app.quit()
}

/** Quit for good: whoever watches the icon is told first, or it would be started again. */
async function quitWithIcon() {
  const leaving = trayIcon
  trayIcon = null
  limits.closeAll()
  await leaving?.takeDown()
  app.quit()
}

ipcMain.handle('valkama:icon-switches', (event) =>
  isValkamaSender(event) ? switches() : null,
)

ipcMain.handle('valkama:change-icon-switches', async (event, asked) => {
  const change = askedSwitches(asked)
  if (!isValkamaSender(event) || !change) return null
  await changeIconSwitches(change)
  return switches()
})

/**
 * Offer what a right click can do where it landed, in the language the page speaks.
 *
 * The page names its language on `<html lang>` and changes it there when the
 * operator switches, so the menu follows a switch at once; the remembered locale
 * answers for a page that names neither.
 */
async function showContextMenu(webContents, params) {
  const lang = await webContents
    .executeJavaScript('document.documentElement.lang', false)
    .catch(() => '')
  const locale = pageLocale(lang) ?? startupLocale()
  const template = contextMenuTemplate(params, locale, (text) => clipboard.writeText(text))
  const window = BrowserWindow.fromWebContents(webContents)
  if (template.length === 0 || !window) return
  Menu.buildFromTemplate(template).popup({ window })
}

function navigationDetail(error) {
  return error?.message?.split(" loading 'data:", 1)[0].trim()
}

async function showStartupPage(state) {
  if (!mainWindow) return
  const window = mainWindow
  activeLoad = null
  showingValkama = false
  pageListens = false
  offeredActions = startupView(state).actions.map((item) => item.action)
  offeredOwner = state.owner ?? null
  const shown = Date.now()
  const pageUrl = startupPageUrl({
    ...state,
    locale: startupLocale(),
    navWidth: readPreferences(preferencesFile()).navWidth,
    port: PORT,
  })
  let timer
  try {
    const loading = window.loadURL(pageUrl).then(() => true)
    let loaded
    if (state.phase === 'starting' || state.phase === 'restarting') {
      const deadline = new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), 15000)
        timer.unref()
      })
      loaded = await Promise.race([loading, deadline])
    } else {
      loaded = await loading
    }
    if (window !== mainWindow) return
    if (!loaded) window.webContents.stop()
    log(loaded ? 'startup-page-shown' : 'startup-page-timeout', {
      phase: state.phase, ms: Date.now() - shown,
    })
  } catch (error) {
    log('startup-page-failed', { phase: state.phase, error: navigationDetail(error) })
  } finally {
    clearTimeout(timer)
  }
}

function launcherDetail(result, launcherCandidate) {
  if (result.kind !== 'launcher') return result.detail
  const attempted = launcherCandidate
    ? `${launcherCandidate.python}\n${launcherCandidate.shim}`
    : path.join(process.env.LOCALAPPDATA || '', 'Valkama', 'bin', LAUNCHER_MANIFEST_NAME)
  return `${result.detail}\n\nManaged launcher:\n${attempted}`
}

function cancelledStartupPage(error) {
  if (error?.url) return error.errno === -3 && error.url.startsWith('data:')
  return error?.message?.includes("(-3) loading 'data:")
}

async function loadValkama({ retryStartupAbort = true } = {}) {
  offeredActions = []
  const attempt = { route: requestedPath, blocked: false }
  activeLoad = attempt
  const address = requestedPath ? openPathUrl(URL, requestedPath) : URL
  const loadStarted = Date.now()
  try {
    await mainWindow.loadURL(address)
  } catch (error) {
    if (activeLoad !== attempt) return
    activeLoad = null
    const detail = navigationDetail(error)
    const elapsed = Date.now() - loadStarted
    // stop() can report the starting page's cancellation after the next
    // loadURL begins. Only that page's abort permits one automatic retry.
    if (retryStartupAbort && !showingValkama && !attempt.blocked && cancelledStartupPage(error)) {
      log('startup-page-aborted', { ms: elapsed })
      return loadValkama({ retryStartupAbort: false })
    }
    log('ui-load-failed', { ms: elapsed, error: detail })
    // An older page can veto the navigation to protect a draft. Neither
    // a retry page nor an automatic second load may overrule that choice.
    if (attempt.blocked || (showingValkama && error?.code === 'ERR_ABORTED')) return
    if (requestedPath !== attempt.route) {
      void loadValkama()
    } else {
      void showStartupPage({ phase: 'failed', kind: 'navigation', detail })
    }
    return
  }
  if (activeLoad !== attempt) return
  activeLoad = null
  showingValkama = true
  if (requestedPath === attempt.route) requestedPath = null
  log('ui-loaded', { ms: Date.now() - loadStarted, first: !uiLoadedOnce })
  uiLoadedOnce = true
  openRequestedPath()
}

/** Take the window to the route a launch asked for, in the way the page can bear. */
function openRequestedPath() {
  if (!requestedPath || activeLoad || !mainWindow) return
  const how = howToOpen({ showingValkama, pageListens })
  log('open-path', { how })
  if (how === 'load') {
    void loadValkama()
  } else if (how === 'hand-over') {
    try {
      mainWindow.webContents.send('valkama:open-route', requestedPath)
      requestedPath = null
    } catch (error) {
      // Only a navigation or renderer exit invalidates the bridge. A send
      // failure cannot authorize a reload on the next launch.
      log('open-path-failed', { error: error.message })
    }
  }
}

/** Bring the window up and, when the caller names a route, take it there. */
function openHere(route) {
  if (route) requestedPath = route
  const open = Boolean(mainWindow)
  showWindow()
  if (!open) return
  // A restart from the tray may have repaired an earlier failure. Never
  // reload a live workspace just because the tray brought it forward.
  if (offeredActions.length) void startValkama()
  else if (route) openRequestedPath()
}

/** Find or start the server, then show Valkama or say why it cannot be shown. */
function startValkama({ allowRestart = false, expectedOwner = null } = {}) {
  if (starting) return starting
  const page = showStartupPage({ phase: allowRestart ? 'restarting' : 'starting' })
  starting = (async () => {
    const deps = startupDeps(readLauncherBootstrap())
    if (!deps.launcher) log('launcher-missing', { detail: deps.bootstrapDetail })
    const begun = Date.now()
    // Electron applies a main-frame failure to every pending loadURL in the
    // window. Check the server in parallel, but let the starting page finish
    // before replacing it with either the workspace or a remedy.
    const result = await establishServer(deps, { allowRestart, expectedOwner })
    const elapsed = Date.now() - begun
    await page
    if (!mainWindow) return
    if (!result.ok) {
      log('failure-shown', { phase: result.phase, kind: result.kind, ms: elapsed })
      log('failure-detail', { detail: result.detail })
      void showStartupPage({ ...result, detail: launcherDetail(result, deps.launcher) })
      return
    }
    log('server-ready', { mode: result.mode, pid: result.pid, ms: elapsed })
    void loadValkama()
    if (result.mode === 'started') {
      // The child was trusted because it is ours; the ownership proof is
      // still taken, after the window has what it needs.
      void verifyStartedOwnership(deps, result.pid)
        .then((proof) =>
          log(proof.verified ? 'ownership-verified' : 'ownership-unverified', {
            state: proof.state,
            pid: proof.pid,
            detail: proof.verified ? '' : proof.detail,
          }),
        )
        .catch((error) => log('ownership-unverified', { detail: error.message }))
    }
  })()
    .catch(async (error) => {
      log('failure-detail', { detail: error.message })
      await page
      void showStartupPage({ phase: 'failed', kind: 'startup', detail: error.message })
    })
    .finally(() => {
      starting = null
    })
  return starting
}

/**
 * Bring the window up for someone who asked for it from elsewhere.
 *
 * Windows gives the foreground only to the process that got the last input, and
 * a link is clicked in another application, so `show`, `focus` and `moveTop`
 * alone leave this window behind the one in use. Passing through the topmost band
 * lifts it above that window; the keyboard stays where it was until a click here.
 */
function raiseWindow() {
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.setAlwaysOnTop(true)
  mainWindow.show()
  mainWindow.focus()
  mainWindow.setAlwaysOnTop(false)
}

/** Say once that the app is still there, by its icon, after its window closed. */
function hintAtIcon() {
  if (readPreferences(preferencesFile()).trayHinted) return
  keepPreferences(preferencesFile(), { trayHinted: true })
  trayIcon.hint()
}

function createWindow() {
  showingValkama = false
  pageListens = false
  uiLoadedOnce = false
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 720,
    minHeight: 480,
    title: 'Valkama',
    ...EVERY_WINDOW,
  })
  log('window-created', { visible: mainWindow.isVisible() })
  mainWindow.once('ready-to-show', () => log('window-painted'))
  if (focusWhenCreated || requestedPath) raiseWindow()

  mainWindow.webContents.on('will-navigate', (_event, url) => {
    // A remedy link on the starting page: the main process acts, the page never
    // navigates (`guardWindow`), and a link the page does not currently offer is inert.
    const action = startupAction(url)
    if (!action || !offeredActions.includes(action)) return
    log('remedy-chosen', { action })
    const allowRestart = action === 'restart'
    void startValkama({ allowRestart, expectedOwner: allowRestart ? offeredOwner : null })
  })
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) pageListens = false
  })
  mainWindow.webContents.on('render-process-gone', () => {
    pageListens = false
  })
  mainWindow.webContents.on('will-prevent-unload', () => {
    if (activeLoad) activeLoad.blocked = true
  })

  mainWindow.on('closed', () => {
    activeLoad = null
    showingValkama = false
    pageListens = false
    mainWindow = null
    // Not `window-all-closed`: the limits' small window may still stand.
    if (trayIcon && !quitting) hintAtIcon()
  })
  void startValkama()
}

// A second instance can belong to a different store. Never navigate this
// window, start a server with its environment, or forward a raw argument.
async function openOtherPort(port, route) {
  try {
    const { launcher, detail } = readLauncherBootstrap()
    if (!launcher) throw new Error(detail)
    const owner = await readOwnership(launcher, port)
    if (owner.payload?.state !== 'managed') {
      throw new Error(owner.detail || owner.payload?.detail || 'No managed listener')
    }
    // openPathFromArgv supplies a full route or an /open/ link with in=browser.
    // The listener must not hand the browser back to the desktop.
    const origin = 'http://' + HOST + ':' + port + '/'
    await shell.openExternal(route ? openPathUrl(origin, route) : origin)
    log('other-port-opened', { port })
  } catch (error) {
    log('other-port-failed', { port, detail: error.message })
    const message = startupLocale() === 'ru'
      ? 'Не удалось открыть Valkama на порту ' + port + '. Проверьте сервер и повторите попытку.'
      : 'Could not open Valkama on port ' + port + '. Check the server and try again.'
    dialog.showErrorBox('Valkama', message)
  }
}

if (refusesLaunch(process.argv)) {
  log('address-refused', {})
  app.quit()
} else if (!app.requestSingleInstanceLock({ port: PORT })) {
  log('second-launch', { outcome: 'handed to the running window' })
  app.quit()
} else if (process.argv.includes(LEAVE)) {
  app.quit() // nothing was running
} else {
  // Every window, as it is created: anything that is not Valkama opens in the real browser,
  // never in here.
  app.on('web-contents-created', (_event, contents) => {
    guardWindow(contents, {
      appUrl: URL,
      openExternal: (url) => shell.openExternal(url),
      showContextMenu,
      windowOptions: { width: 1000, height: 900, ...EVERY_WINDOW },
    })
  })

  showWindow = () => {
    if (mainWindow) {
      raiseWindow()
      return
    }
    focusWhenCreated = true
    if (app.isReady()) createWindow()
  }

  app.on('second-instance', (_event, argv, _cwd, additionalData) => {
    if (Array.isArray(argv) && argv.includes(LEAVE)) {
      // A window may hold words nobody has saved, so only the person closes it.
      log('leave-asked', { window: Boolean(mainWindow) })
      if (!mainWindow) void quitWithIcon()
      return
    }
    // The window exists from app-ready on, so a click during startup lands
    // here and brings the starting window forward instead of being lost.
    const requested = openPathFromArgv(argv)
    const port = additionalData?.port
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      log('second-instance-refused', { reason: 'missing or invalid port' })
      return
    }
    if (port !== PORT) {
      if (!requested && (!Array.isArray(argv) || argv.some(isAddress))) return
      void openOtherPort(port, requested)
      return
    }
    if (argv.includes(ICON_ONLY)) return // the icon is this instance's own to show
    log('second-instance', { window: Boolean(mainWindow), path: requested })
    openHere(requested)
  })

  app.whenReady().then(() => {
    log('app-ready', { path: requestedPath })
    Menu.setApplicationMenu(null)
    const iconOnly = process.argv.includes(ICON_ONLY)
    if (!iconOnly && !mainWindow) createWindow()
    void settleTrayIcon()
      .catch((error) => log('icon-failed', { error: error.message }))
      .then(() => {
        // Started for an icon that was switched off meanwhile, or could not be shown.
        if (iconOnly && !trayIcon && !mainWindow) app.quit()
      })
    app.on('activate', () => {
      if (!mainWindow) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (!trayIcon) app.quit()
  })

  // Leave a server that was already running alone: the session hook and the
  // agents share it, and closing the window must not take the server down.
  app.on('before-quit', () => {
    quitting = true
    for (const child of serverProcesses) {
      if (child.exitCode === null && child.signalCode === null && Number.isInteger(child.pid) && !child.killed) {
        child.kill()
      }
    }
  })
}
