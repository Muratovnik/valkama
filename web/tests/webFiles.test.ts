/**
 * `npm run check:files` and `npm run format:files`: the files named and no other, and nothing
 * started on a list that names no file of `web/`. `--write` over a word that is a directory
 * formats all of it, so the words a shell made of one name are refused before a tool starts.
 */
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { commandsFor, runWebFiles, strayEndings } from './webFiles.ts'

const web = fileURLToPath(new URL('..', import.meta.url))
const file = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url))

/** A run, the commands it started, each as its tool and words, and what it said. */
function run(changed: string[] = [], code = 0) {
  const started: string[][] = []
  const said: string[] = []
  const io = {
    caller: web,
    changed: () => changed,
    spawn: (command: string[]) => {
      started.push(named(command))
      return Promise.resolve(code)
    },
    write: (text: string) => said.push(text),
  }
  return { io, said, started }
}

const named = ([, program = '', ...args]: string[]) => [
  /node_modules[\\/]([^\\/]+)/.exec(program)?.[1] ?? program.replace(/.*[\\/]/, ''),
  ...args,
]

describe('the files a static check names', () => {
  it.each([
    ['the letters PowerShell makes of one splatted string', ['t', 'e', '/', '.']],
    ['the whole directory', ['.']],
    ['a directory', ['src']],
    ['a glob', ['src/**/*.vue']],
    ['a file that is not there beside one that is', ['tests/unitRun.ts', 'tests/none.ts']],
    ['no word', []],
    ['a blank word', [' ', '\n']],
    ['a file outside web/', ['../valkama.py']],
    ['an option of a tool', ['--write', 'tests/unitRun.ts']],
    ['the changed files and a name', ['--changed', 'tests/unitRun.ts']],
  ])('formats nothing for %s', async (_, words) => {
    const { io, said, started } = run()
    expect(await runWebFiles('format', words, io)).toBe(2)
    expect(started).toEqual([])
    expect(said.join('')).toMatch(/^Refused, no file was read or written: /)
  })

  it('formats the one file and the several named, and no other', async () => {
    const { io, started } = run()
    expect(await runWebFiles('format', ['tests/unitRun.ts'], io)).toBe(0)
    expect(await runWebFiles('format', ['tests/unitRun.ts\ntests/unitFiles.ts'], io)).toBe(0)
    expect(started).toEqual([
      ['prettier', '--write', 'tests/unitRun.ts'],
      ['prettier', '--write', 'tests/unitRun.ts', 'tests/unitFiles.ts'],
    ])
  })

  it('checks with the thresholds of the whole lint, and goes on past a finding', async () => {
    const { io, started } = run(['src/app/App.vue', 'package.json'], 1)
    expect(await runWebFiles('check', ['--changed'], io)).toBe(1)
    expect(started).toEqual([
      ['prettier', '--check', 'src/app/App.vue', 'package.json'],
      ['stylelint', '--allow-empty-input', 'src/app/App.vue'],
      ['oxlint', '--type-aware', '--no-error-on-unmatched-pattern', 'src/app/App.vue'],
      ['eslint', '--max-warnings', '0', '--no-warn-ignored', 'src/app/App.vue'],
      ['check-ui-system.mjs'],
    ])
  })

  it('starts no linter that reads none of the files', () => {
    expect(commandsFor('check', [file('package.json')]).map((one) => named(one)[0])).toEqual([
      'prettier',
    ])
  })

  it('says so when nothing changed', async () => {
    const { io, said, started } = run()
    expect(await runWebFiles('check', ['--changed'], io)).toBe(0)
    expect([started, said]).toEqual([[], ['No file of web/ differs from HEAD\n']])
  })
})

it('a file whose line endings on the disk are not those in Git is one that changed', () => {
  expect(
    strayEndings([
      'i/lf    w/crlf  attr/text=auto eol=lf \tsrc/a file.ts',
      'i/lf    w/mixed attr/text=auto eol=lf \tsrc/b.ts',
      'i/lf    w/lf    attr/text=auto eol=lf \tsrc/c.ts',
      'i/-text w/-text attr/-text            \tpublic/icon.png',
      'i/lf    w/      attr/text=auto eol=lf \tsrc/removed.ts',
    ]),
  ).toEqual(['src/a file.ts', 'src/b.ts'])
})
