import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** One run of ESLint over the tree: its passes, by their arguments, and the threads they take. */
export interface EslintRun {
  passes: string[][]
  threads: number
}

/** What a run that judges every file takes: two threads gain nothing, and eight took 9.4 GB. */
const FULL_RUN_THREADS = 4

/** The configuration and the local rules beside it, by the name each of them has. */
const CONFIGURATION = /^eslint.*\.[jt]s$/u

/** What else decides a verdict: the dependencies asked for, and the ones npm installed. */
const DEPENDENCIES = ['package.json', 'package-lock.json', 'node_modules/.package-lock.json']

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

/**
 * Where the cache of the checkout holding `web` lies. ESLint starts over by itself when its own
 * version, Node's or the serialized configuration changes, but not when the code of a local rule
 * or an installed plugin does, so the file is named by the content of both.
 */
export function eslintCacheFile(web: string): string {
  const configuration = readdirSync(web).filter((name) => CONFIGURATION.test(name))
  const inputs = [...configuration.toSorted(), ...DEPENDENCIES]
    .filter((name) => existsSync(join(web, name)))
    .map((name) => `${name} ${digest(readFileSync(join(web, name)))}`)
  return resolve(web, '../.cache/eslint', digest(inputs.join('\n')).slice(0, 16))
}

/** Removes the caches an earlier configuration left, so a checkout keeps one. */
export function removeReplacedCaches(web: string): void {
  const file = eslintCacheFile(web)
  const directory = dirname(file)
  if (existsSync(file) || !existsSync(directory)) return
  for (const name of readdirSync(directory)) rmSync(join(directory, name), { force: true })
}

const threads = (count: number) => (count > 1 ? ['--concurrency', String(count)] : [])

/**
 * The passes for `args`, the arguments a script gives ESLint. With `--cache`, unless a later
 * `--no-cache` takes it back, the rules that read one file go through the cache and those that
 * read others run without it (`eslint-cross-file.js`). Otherwise one pass holds every rule.
 */
export function eslintRun(args: readonly string[], web: string): EslintRun {
  const stop = args.indexOf('--')
  const options = stop === -1 ? args : args.slice(0, stop)
  const cached = options.lastIndexOf('--cache') > options.lastIndexOf('--no-cache')
  const plain = args.filter(
    (arg, index) => index >= options.length || (arg !== '--cache' && arg !== '--no-cache'),
  )
  // A script's own options come first, so one given to npm wins over them.
  if (!cached)
    return { passes: [[...threads(FULL_RUN_THREADS), ...plain]], threads: FULL_RUN_THREADS }

  const file = eslintCacheFile(web)
  const warm = existsSync(file)
  const count = warm ? 1 : FULL_RUN_THREADS
  const cache = ['--cache', '--cache-strategy', 'content', '--cache-location', file]
  return {
    passes: [
      ['--config', 'eslint.own-file.config.ts', ...cache, ...threads(count), ...plain],
      ['--config', 'eslint.cross-file.config.ts', ...threads(count), ...plain],
    ],
    threads: count,
  }
}
