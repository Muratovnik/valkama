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

const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, shell } = require('electron')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { readFileSync, statSync } = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {
  LAUNCHER_COMMAND_NAME,
  LAUNCHER_MANIFEST_NAME,
  LAUNCHER_SHIM_NAME,
  parseJsonObject,
  parseRuntimeJson,
  validateLauncherBootstrap,
} = require('./runtime_contract')
const { contextMenuTemplate, pageLocale } = require('./context_menu')
const {
  howToOpen,
  isAddress,
  openPathFromArgv,
  openPathUrl,
  refusesLaunch,
  saysItListens,
} = require('./open_path')
const { claudeLiveness } = require('./live_sessions')
const { readListener } = require('./listener_request')
const { discoverSupportedOpeners } = require('./opener_catalog')
const { fetchOpenPlan } = require('./open_plan_request')
const { establishServer, runJsonProcess, verifyStartedOwnership } = require('./server_startup')
const { readPreferences, rememberPreferences } = require('./preferences')
const { openSessionRequest } = require('./session_opener')
const { createStartupLog } = require('./startup_log')
const { resolveLocale, startupAction, startupPageUrl } = require('./startup_page')
const { guardWindow } = require('./window_policy')

// The same decimal input accepted by server.ops.configuration.listener_port.
const rawPort = process.env.VALKAMA_PORT || ''
const configuredPort = /^[0-9]{1,5}$/.test(rawPort) ? Number(rawPort) : 0
const PORT = configuredPort >= 1 && configuredPort <= 65535 ? configuredPort : 8642
const HOST = '127.0.0.1'
const URL = `http://${HOST}:${PORT}/`

const exeStartedAt = process.getCreationTime?.() ?? Date.now() - process.uptime() * 1000
const log = createStartupLog({ directory: os.tmpdir(), pid: process.pid, startedAt: exeStartedAt })
log('main-start', { port: PORT, packaged: app.isPackaged })

// The stable launcher is the desktop's only server identity. Its manifest is
// verified before its Python/shim pair is invoked, and the launcher's own
// status command confirms the same paths. A checkout move updates that one
// manifest; neither this app nor a running listener changes identity.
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

/** A process we started ourselves, and are therefore allowed to stop. */
let serverProcess = null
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

function runLauncherJson(launcher, args) {
  return runJsonProcess(launcher.python, [launcher.shim, ...args])
}

async function runListenerJson(launcher, args, port = PORT) {
  const result = await runLauncherJson(launcher, args)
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
 * Start `serve` through the managed shim, as a child this app owns.
 *
 * Its stderr is kept (the tail only) for two reasons: the line the server
 * prints once it is bound is the readiness signal, and the last lines before
 * an early exit are the failure the owner needs to read. The pipe is drained
 * for the server's whole life, so it can never fill and stall the server.
 */
function spawnServer(launcher) {
  const child = spawn(launcher.python, [launcher.shim, 'serve', '--port', String(PORT)], {
    detached: false,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  })
  serverProcess = child
  const marker = `Valkama on ${URL}`
  let tail = ''
  let announce
  const announced = new Promise((resolve) => {
    announce = resolve
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    tail = (tail + chunk).slice(-4000)
    if (tail.includes(marker)) announce()
  })
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }))
    child.once('error', (error) => resolve({ code: null, error: error.message }))
  })
  void exited.then((exit) => {
    log('server-exited', {
      pid: child.pid,
      code: exit.code,
      signal: exit.signal,
      error: exit.error,
    })
    if (serverProcess === child) serverProcess = null
  })
  return {
    pid: child.pid,
    announced,
    exited,
    isAlive: () => child.exitCode === null && child.signalCode === null,
    tail: () => tail.trim(),
    kill: () => child.kill(),
  }
}

function readOwnership(launcher, port) {
  const args = ['launcher', 'listener', 'status', '--directory', launcher.directory, '--port', String(port)]
  return runListenerJson(launcher, args, port)
}

function startupDeps(launcher) {
  return {
    launcher,
    readStatus: () =>
      runLauncherJson(launcher, ['launcher', 'status', '--directory', launcher.directory]),
    readRuntime: () => runLauncherJson(launcher, ['runtime']),
    readOwnership: () => readOwnership(launcher, PORT),
    stopListener: (owner) =>
      runListenerJson(launcher, [
        'launcher',
        'listener',
        'stop',
        '--directory',
        launcher.directory,
        '--port',
        String(PORT),
        '--expected-owner',
        JSON.stringify(owner),
      ]),
    probe: readListenerRuntime,
    spawnServer: () => spawnServer(launcher),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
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

function showStartupPage(state) {
  if (!mainWindow) return
  showingValkama = false
  pageListens = false
  offeredActions = state.phase === 'stale' ? ['restart'] : state.phase === 'failed' ? ['retry'] : []
  offeredOwner = state.owner ?? null
  const shown = Date.now()
  const pageUrl = startupPageUrl({
    ...state,
    locale: startupLocale(),
    navWidth: readPreferences(preferencesFile()).navWidth,
    port: PORT,
  })
  void mainWindow.loadURL(pageUrl).then(
    () => log('startup-page-shown', { phase: state.phase, ms: Date.now() - shown }),
    () => {}, // replaced before it finished loading: nothing was shown
  )
}

function launcherDetail(result, launcherCandidate) {
  if (result.kind !== 'launcher') return result.detail
  const attempted = launcherCandidate
    ? `${launcherCandidate.python}\n${launcherCandidate.shim}`
    : path.join(process.env.LOCALAPPDATA || '', 'Valkama', 'bin', LAUNCHER_MANIFEST_NAME)
  return `${result.detail}\n\nManaged launcher:\n${attempted}`
}

async function loadValkama() {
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
    log('ui-load-failed', { ms: Date.now() - loadStarted, error: error?.message })
    // An older page can veto the navigation to protect a draft. Neither
    // a retry page nor an automatic second load may overrule that choice.
    if (attempt.blocked || (showingValkama && error?.code === 'ERR_ABORTED')) return
    if (requestedPath !== attempt.route) {
      void loadValkama()
    } else {
      showStartupPage({ phase: 'failed', kind: 'navigation', detail: error?.message })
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

/** Find or start the server, then show Valkama or say why it cannot be shown. */
function startValkama({ allowRestart = false, expectedOwner = null } = {}) {
  if (starting) return starting
  starting = (async () => {
    showStartupPage({ phase: allowRestart ? 'restarting' : 'starting' })
    const launcherBootstrap = readLauncherBootstrap()
    const launcherCandidate = launcherBootstrap.launcher
    if (!launcherCandidate) log('launcher-missing', { detail: launcherBootstrap.detail })
    const begun = Date.now()
    const result = launcherCandidate
      ? await establishServer(startupDeps(launcherCandidate), { allowRestart, expectedOwner })
      : await establishServer({ launcher: null, bootstrapDetail: launcherBootstrap.detail })
    if (!mainWindow) return
    if (!result.ok) {
      log('failure-shown', { phase: result.phase, kind: result.kind, ms: Date.now() - begun })
      log('failure-detail', { detail: result.detail })
      showStartupPage({ ...result, detail: launcherDetail(result, launcherCandidate) })
      return
    }
    log('server-ready', { mode: result.mode, pid: result.pid, ms: Date.now() - begun })
    void loadValkama()
    if (result.mode === 'started' && launcherCandidate) {
      // The child was trusted because it is ours; the ownership proof is
      // still taken, after the window has what it needs.
      void verifyStartedOwnership(startupDeps(launcherCandidate), result.pid)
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
    .catch((error) => {
      log('failure-detail', { detail: error.message })
      showStartupPage({ phase: 'failed', kind: 'startup', detail: error.message })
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

function createWindow() {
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
    void startValkama({ allowRestart: action === 'restart', expectedOwner: offeredOwner })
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
  })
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

  app.on('second-instance', (_event, argv, _cwd, additionalData) => {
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
    log('second-instance', { window: Boolean(mainWindow), path: requested })
    if (requested) requestedPath = requested
    if (!mainWindow) {
      focusWhenCreated = true
      return
    }
    raiseWindow()
    // A restart from the tray may have repaired an earlier failure. Never
    // reload a live workspace just because the tray brought it forward.
    if (offeredActions.length) void startValkama()
    else if (requested) openRequestedPath()
  })

  app.whenReady().then(() => {
    log('app-ready', { path: requestedPath })
    Menu.setApplicationMenu(null)
    createWindow()
    void startValkama()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
        void startValkama()
      }
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  // Leave a server that was already running alone: the session hook and the
  // agents share it, and closing the window must not take the server down.
  app.on('before-quit', () => {
    if (
      serverProcess &&
      serverProcess.exitCode === null &&
      Number.isInteger(serverProcess.pid) &&
      !serverProcess.killed
    ) {
      serverProcess.kill()
    }
  })
}
