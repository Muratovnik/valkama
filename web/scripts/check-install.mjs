/**
 * A standalone npm test can run without Python and must not load any installed
 * tool to check the install. ModulesComparisonTests exercises this check and
 * tests/isolated.py against the same lockfiles.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'

const pins = ['version', 'resolved', 'integrity']

function packages(path) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
  const entries = JSON.parse(text)?.packages
  if (
    !entries ||
    typeof entries !== 'object' ||
    Array.isArray(entries) ||
    !Object.keys(entries).length
  )
    throw new Error(`${path} lists no packages`)
  for (const [name, entry] of Object.entries(entries)) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      (name && !pins.some((pin) => Object.hasOwn(entry, pin)))
    )
      throw new Error(`${path} has no valid entry for ${name}`)
  }
  return entries
}

function checkInstall() {
  const locked = packages('package-lock.json')
  const installed = packages('node_modules/.package-lock.json')
  for (const [name, expected] of Object.entries(locked)) {
    // Only the project lock has a root. npm omits optional binaries for other platforms.
    if (!name) continue
    if (!Object.hasOwn(installed, name)) {
      if (!expected.optional) throw new Error(`${name} is missing`)
      continue
    }
    const actual = installed[name]
    if (actual.version !== expected.version)
      throw new Error(`${name} is ${actual.version}, locked ${expected.version}`)
    if (pins.some((pin) => actual[pin] !== expected[pin]))
      throw new Error(`${name} came from another source than locked`)
  }
  for (const name of Object.keys(installed)) {
    if (!Object.hasOwn(locked, name)) throw new Error(`${name} is not in the lockfile`)
  }
}

try {
  checkInstall()
} catch (error) {
  const here = realpathSync('.')
  const modules = join(here, 'node_modules')
  let advice = `run npm ci in ${here}`
  try {
    const target = realpathSync(modules)
    if (target !== modules)
      advice = `shared modules from ${dirname(target)}; remove only the link before you ${advice}`
  } catch {
    // No install to resolve. The original read error identifies what is missing.
  }
  process.stderr.write(`${error.message}; ${advice} when no tests are using these modules.\n`)
  process.exitCode = 1
}
