/**
 * `npm run lint:js` over a checkout linted before: what it may take from ESLint's cache, what it
 * judges again, and what starts the cache over.
 */

import { spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ESLint } from 'eslint'
import eslintPackage from 'eslint/package.json' with { type: 'json' }
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import webPackage from '../package.json' with { type: 'json' }
import { eslintCacheFile, eslintRun, removeReplacedCaches } from './eslintCache.ts'

const web = fileURLToPath(new URL('..', import.meta.url))
const configuration = readdirSync(web).filter((name) => /^eslint.*\.[jt]s$/u.test(name))
const runner = fileURLToPath(new URL('staticCheck.ts', import.meta.url))
const eslint = fileURLToPath(
  new URL(eslintPackage.bin.eslint, import.meta.resolve('eslint/package.json')),
)

let checkout = ''
let copy = ''

const write = (name: string, text: string) => {
  mkdirSync(dirname(join(copy, name)), { recursive: true })
  writeFileSync(join(copy, name), text)
}

// A checkout with this one's configuration and a `src` of its own. It lies under `web/`, so the
// configuration finds its plugins in `web/node_modules`.
beforeEach(() => {
  mkdirSync(join(web, 'test-results'), { recursive: true })
  checkout = mkdtempSync(join(web, 'test-results', 'eslint-cache-'))
  copy = join(checkout, 'web')
  mkdirSync(copy)
  for (const name of [...configuration, 'package.json', 'package-lock.json'])
    copyFileSync(join(web, name), join(copy, name))
})

afterEach(() => rmSync(checkout, { recursive: true, force: true }))

/** The files a run reports an import cycle in, from the JSON each of its passes prints. */
function cyclesFound(command: readonly string[]): Promise<string[]> {
  const child = spawn(process.execPath, [...command, '--format', 'json'], {
    cwd: copy,
    env: { ...process.env, HEAVY_GATE_LEASE: 'this-test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const [printed, said]: [Buffer[], Buffer[]] = [[], []]
  child.stdout.on('data', (chunk: Buffer) => printed.push(chunk))
  child.stderr.on('data', (chunk: Buffer) => said.push(chunk))
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', () => {
      const reports = Buffer.concat(printed)
        .toString()
        .split('\n')
        .filter((line) => line.startsWith('['))
      if (reports.length === 0) reject(new Error(Buffer.concat(said).toString()))
      const results = reports.flatMap((report) => JSON.parse(report) as ESLint.LintResult[])
      resolve(
        results
          .filter(({ messages }) =>
            messages.some((found) => found.ruleId === 'layers/runtime-cycle'),
          )
          .map(({ filePath }) => filePath.slice(copy.length + 1).replaceAll('\\', '/'))
          .toSorted(),
      )
    })
  })
}

describe('a run over a warm cache', () => {
  it('finds in an unchanged file the cycle an edit of another file closed', async () => {
    const cachedRun = [runner, 'eslint', '.', '--cache']
    // The control: the whole configuration through a cache of its own, without the second pass.
    const control = [
      ...[eslint, '.', '--config', 'eslint.config.ts', '--cache', '--cache-strategy', 'content'],
      ...['--cache-location', join(checkout, 'control')],
    ]
    write('src/shared/lib/first.ts', "export { second } from '@/shared/lib/second.ts'\n")
    write('src/shared/lib/second.ts', 'export const second = 1\n')
    expect(await Promise.all([cyclesFound(cachedRun), cyclesFound(control)])).toEqual([[], []])
    expect(existsSync(eslintCacheFile(copy))).toBe(true)

    write(
      'src/shared/lib/second.ts',
      "import * as first from '@/shared/lib/first.ts'\n\nexport const second = () => first\n",
    )
    expect(eslintRun(['.', '--cache'], copy).threads).toBe(1)
    expect(await Promise.all([cyclesFound(cachedRun), cyclesFound(control)])).toEqual([
      ['src/shared/lib/first.ts', 'src/shared/lib/second.ts'],
      ['src/shared/lib/second.ts'],
    ])
  }, 300_000)
})

describe('the cache of a checkout', () => {
  it.each([
    ['the configuration', 'eslint.config.ts'],
    ['a local rule', 'eslint-layers.js'],
    ['a local rule added beside it', 'eslint-new-rule.js'],
    ['the lockfile', 'package-lock.json'],
    ['what npm installed', 'node_modules/.package-lock.json'],
  ])('starts over after an edit of %s', (_what, name) => {
    const before = eslintCacheFile(copy)
    mkdirSync(dirname(before), { recursive: true })
    writeFileSync(before, '[]')
    expect(eslintRun(['.', '--cache'], copy).threads).toBe(1)

    const text = existsSync(join(copy, name)) ? readFileSync(join(copy, name), 'utf8') : ''
    write(name, `${text}\n`)
    const { passes, threads } = eslintRun(['.', '--cache'], copy)
    expect(threads).toBe(4)
    expect(passes[0]).toContain(eslintCacheFile(copy))
    expect(passes[0]).not.toContain(before)

    removeReplacedCaches(copy)
    expect(existsSync(before)).toBe(false)
  })

  it('lasts through an edit of a source, and lies in the ignored directory of its checkout', () => {
    const before = eslintCacheFile(copy)
    write('src/shared/lib/first.ts', 'export const first = 1\n')
    expect(eslintCacheFile(copy)).toBe(before)
    expect(dirname(before)).toBe(join(checkout, '.cache', 'eslint'))
  })

  it('is named by every file of the configuration', () => {
    const imported = configuration.flatMap((name) =>
      [...readFileSync(join(web, name), 'utf8').matchAll(/^import .*'(\.[^']*)'/gmu)].map(
        ([, path = '']) => path,
      ),
    )
    expect(imported).toContain('./eslint-layers.js')
    expect(imported.filter((path) => !configuration.includes(path.slice(2)))).toEqual([])
  })
})

/** What ESLint is given by a script, with what another script adds to it. */
const given = (script: string, added: string[] = []) => {
  const [, args = ''] = /staticCheck\.ts eslint ([^&]*)/u.exec(script) ?? []
  return eslintRun([...args.trim().split(' '), ...added], web).passes
}

describe('the scripts of the package', () => {
  const { format, lint, 'lint:js': lintJs, test } = webPackage.scripts

  it('judge every file again, by every rule, in the full check and in format', () => {
    expect(test).toContain('npm run lint &&')
    const [, added = ''] = /npm run lint:js -- (\S+)/u.exec(lint) ?? []
    expect(given(lintJs, [added])).toEqual([['--concurrency', '4', '.', '--max-warnings', '0']])
    expect(given(format)).toEqual([['--concurrency', '4', '.', '--fix']])
  })

  it('use the cache in lint:js alone', () => {
    const [own = [], cross = []] = given(lintJs)
    expect(own).toContain('--cache')
    expect(cross).not.toContain('--cache')
    expect(cross).toContain('eslint.cross-file.config.ts')
  })
})
