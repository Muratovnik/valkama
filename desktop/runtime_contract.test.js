'use strict'

// Which listener is reused, restarted or refused, and why it is stale, is the
// launcher's decision (`launcher ensure-listener`, `tests/test_listener_ensure.py`).
const assert = require('node:assert/strict')
const test = require('node:test')
const {
  configuredPort,
  parseRuntimeJson,
  runtimeMatches,
  validateLauncherBootstrap,
} = require('./runtime_contract')

const CURRENT = { interface_version: 'runtime', identity: 'a'.repeat(64) }
const DIRECTORY = 'C:\\Users\\operator\\AppData\\Local\\Valkama\\bin'
const PYTHON = 'C:\\Python313\\python.exe'
const SOURCE = 'D:\\src\\valkama\\valkama.py'
const COMMAND_HASH = 'c'.repeat(64)
const SHIM_HASH = 's'.repeat(64)

function bootstrap(overrides = {}) {
  return validateLauncherBootstrap({
    directory: DIRECTORY,
    manifest: {
      schema_version: 1,
      platform: 'nt',
      python: PYTHON,
      source_script: SOURCE,
      files: {
        'valkama.cmd': COMMAND_HASH,
        'valkama-launcher.py': SHIM_HASH,
      },
      ...overrides.manifest,
    },
    fileState: {
      'valkama.cmd': { exists: true, sha256: COMMAND_HASH },
      'valkama-launcher.py': { exists: true, sha256: SHIM_HASH },
      ...overrides.fileState,
    },
    pythonExists: overrides.pythonExists ?? true,
    sourceExists: overrides.sourceExists ?? true,
  })
}

test('runtime matching requires the unnumbered public marker and a complete identity', () => {
  assert.equal(
    runtimeMatches(CURRENT, {
      interface_version: 'runtime',
      identity: 'a'.repeat(63),
    }),
    false,
  )
  assert.equal(
    runtimeMatches(CURRENT, {
      interface_version: 'wrong',
      identity: CURRENT.identity,
    }),
    false,
  )
  assert.equal(runtimeMatches(CURRENT, { ...CURRENT, identity: 'b'.repeat(64) }), false)
  assert.equal(runtimeMatches(CURRENT, CURRENT), true)
})

test('malformed CLI output is never trusted as a runtime identity', () => {
  assert.equal(parseRuntimeJson('not json'), null)
  assert.equal(parseRuntimeJson('[]'), null)
  assert.deepEqual(parseRuntimeJson(JSON.stringify(CURRENT)), CURRENT)
})

test('the verified launcher manifest supplies the only desktop runtime invocation', () => {
  const reading = bootstrap()
  assert.equal(reading.ok, true)
  assert.deepEqual(reading.launcher, {
    directory: DIRECTORY,
    command: `${DIRECTORY}\\valkama.cmd`,
    shim: `${DIRECTORY}\\valkama-launcher.py`,
    manifest: `${DIRECTORY}\\valkama-launcher.json`,
    python: PYTHON,
    sourceScript: SOURCE,
  })
})

test('a drifted shim or missing relocated source fails launcher bootstrap closed', () => {
  assert.equal(
    bootstrap({
      fileState: { 'valkama-launcher.py': { exists: true, sha256: 'changed' } },
    }).ok,
    false,
  )
  const missing = bootstrap({ sourceExists: false })
  assert.equal(missing.ok, false)
  assert.match(missing.detail, /reinstall the launcher/)
})

test('the port is the one VALKAMA_PORT names in decimal, or the default', () => {
  for (const [raw, port] of [
    ['1', 1],
    ['00420', 420],
    ['65535', 65535],
    ['65536', 8642],
    ['0', 8642],
    ['1e4', 8642],
    ['-1', 8642],
    [' 8675', 8642],
    ['000001', 8642],
    ['', 8642],
    [undefined, 8642],
  ]) {
    assert.equal(configuredPort({ VALKAMA_PORT: raw }), port, String(raw))
  }
  assert.equal(configuredPort({}), 8642)
})
