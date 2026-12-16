/**
 * A standalone npm test can run without Python and must not load any installed
 * tool to check the install. The Python gate asks only for the problem text.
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
  let locked, installed
  try {
    locked = packages('package-lock.json')
    installed = packages('node_modules/.package-lock.json')
  } catch (error) {
    throw new Error(`its modules could not be compared with its lockfile: ${error.message}`, {
      cause: error,
    })
  }
  const differences = compare(locked, installed)
  const more = differences.length - 3
  if (differences.length) {
    throw new Error(differences.slice(0, 3).join('; ') + (more > 0 ? `; and ${more} more` : ''))
  }
}

function compare(locked, installed) {
  const differences = []
  for (const [name, expected] of Object.entries(locked)) {
    // Only the project lock has a root. npm omits optional binaries for other platforms.
    if (!name) continue
    if (!Object.hasOwn(installed, name)) {
      if (!expected.optional) differences.push(`${name} is not installed`)
      continue
    }
    const actual = installed[name]
    if (actual.version !== expected.version)
      differences.push(`${name} is ${actual.version}, locked ${expected.version}`)
    else if (pins.some((pin) => actual[pin] !== expected[pin]))
      differences.push(`${name} came from another source than locked`)
  }
  for (const name of Object.keys(installed)) {
    if (!Object.hasOwn(locked, name)) differences.push(`${name} is not in the lockfile`)
  }
  return differences
}

try {
  checkInstall()
} catch (error) {
  if (process.argv[2] === '--problem') {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  } else {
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
}
