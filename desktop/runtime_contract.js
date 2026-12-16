'use strict'

const path = require('node:path')

const RUNTIME_INTERFACE_VERSION = 'runtime'
const LAUNCHER_SCHEMA_VERSION = 1
const LAUNCHER_COMMAND_NAME = 'valkama.cmd'
const LAUNCHER_MANIFEST_NAME = 'valkama-launcher.json'
const LAUNCHER_SHIM_NAME = 'valkama-launcher.py'
const DEFAULT_PORT = 8642

/**
 * The port `VALKAMA_PORT` names, or the default: `configuration.listener_port`'s
 * rule, read here only because the window needs its address before any child
 * can answer. The launcher resolves the port it acts on itself, and the answer
 * is refused when the two disagree; `tests/test_listener_ensure.py` runs both
 * readings over the same values.
 */
function configuredPort(env) {
  const raw = String(env?.VALKAMA_PORT ?? '')
  const port = /^[0-9]{1,5}$/.test(raw) ? Number(raw) : 0
  return port >= 1 && port <= 65535 ? port : DEFAULT_PORT
}

function runtimeMatches(expected, actual) {
  return Boolean(
    expected &&
    actual &&
    expected.interface_version === RUNTIME_INTERFACE_VERSION &&
    actual.interface_version === RUNTIME_INTERFACE_VERSION &&
    typeof expected.identity === 'string' &&
    expected.identity.length === 64 &&
    expected.identity === actual.identity,
  )
}

function parseJsonObject(text) {
  try {
    const payload = JSON.parse(String(text || ''))
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null
  } catch {
    return null
  }
}

function parseRuntimeJson(text) {
  return parseJsonObject(text)
}

function invalidLauncher(detail) {
  return { ok: false, detail, launcher: null }
}

function validateLauncherBootstrap({ directory, manifest, fileState, pythonExists, sourceExists }) {
  if (!path.win32.isAbsolute(directory || '')) {
    return invalidLauncher('LOCALAPPDATA does not resolve to an absolute launcher directory')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return invalidLauncher('the managed launcher manifest is missing or malformed')
  }
  if (manifest.schema_version !== LAUNCHER_SCHEMA_VERSION || manifest.platform !== 'nt') {
    return invalidLauncher('the managed launcher manifest has an unsupported schema or platform')
  }
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    return invalidLauncher('the managed launcher manifest has no file hashes')
  }
  for (const name of [LAUNCHER_COMMAND_NAME, LAUNCHER_SHIM_NAME]) {
    const expected = manifest.files[name]
    const actual = fileState && fileState[name]
    if (typeof expected !== 'string' || !actual || actual.exists !== true) {
      return invalidLauncher(`managed launcher file is missing: ${name}`)
    }
    if (
      typeof actual.sha256 !== 'string' ||
      actual.sha256.toLowerCase() !== expected.toLowerCase()
    ) {
      return invalidLauncher(`managed launcher file was modified: ${name}`)
    }
  }
  if (
    typeof manifest.python !== 'string' ||
    !path.win32.isAbsolute(manifest.python) ||
    pythonExists !== true
  ) {
    return invalidLauncher('the Python interpreter recorded by the managed launcher is missing')
  }
  if (
    typeof manifest.source_script !== 'string' ||
    !path.win32.isAbsolute(manifest.source_script) ||
    sourceExists !== true
  ) {
    return invalidLauncher(
      'the source recorded by the managed launcher is missing; reinstall the launcher from the current checkout',
    )
  }
  return {
    ok: true,
    detail: '',
    launcher: {
      directory: path.win32.normalize(directory),
      command: path.win32.join(directory, LAUNCHER_COMMAND_NAME),
      shim: path.win32.join(directory, LAUNCHER_SHIM_NAME),
      manifest: path.win32.join(directory, LAUNCHER_MANIFEST_NAME),
      python: path.win32.normalize(manifest.python),
      sourceScript: path.win32.normalize(manifest.source_script),
    },
  }
}

module.exports = {
  LAUNCHER_COMMAND_NAME,
  LAUNCHER_MANIFEST_NAME,
  LAUNCHER_SHIM_NAME,
  configuredPort,
  parseJsonObject,
  parseRuntimeJson,
  runtimeMatches,
  validateLauncherBootstrap,
}
