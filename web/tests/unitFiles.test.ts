/**
 * `npm run test:unit:files`: the files named run, those and no other, and a list that came out
 * empty starts nothing, where Vitest given no file would run the whole suite. Vitest and the gate
 * are stood in for: what is checked is the command started, or that none was.
 */

import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { describe, expect, it, vi } from 'vitest'

import { runFiles } from './unitFiles.ts'

const vitest = [
  process.execPath,
  fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)),
  'run',
  '--config',
  'vitest.config.ts',
]
const unitRunTest = fileURLToPath(new URL('unitRun.test.ts', import.meta.url))
const allowedRunTest = fileURLToPath(new URL('allowedRun.test.ts', import.meta.url))
const repository = fileURLToPath(new URL('../..', import.meta.url))
const web = fileURLToPath(new URL('..', import.meta.url))

/** A run started from `caller`, the commands it started and what it said. */
function run(caller = web, lists: Record<string, string> = {}) {
  const kept: (readonly string[])[] = []
  const started: (readonly string[])[] = []
  const said: string[] = []
  const canLock = vi.fn(() => true)
  const io = {
    caller,
    canLock,
    holder: () => '',
    readList: (file: string) => lists[file] ?? null,
    spawn: (command: readonly string[]) => {
      started.push(command)
      return Promise.resolve(0)
    },
    write: (text: string) => said.push(text),
    writeList: (files: readonly string[]) => {
      kept.push(files)
      return 'kept.txt'
    },
  }
  return { canLock, io, kept, said, started }
}

describe('the Vitest files a run names', () => {
  it('runs exactly the files named from web/, without a lease', async () => {
    const { canLock, io, said, started } = run()
    expect(await runFiles(['tests/unitRun.test.ts', 'tests/allowedRun.test.ts'], io)).toBe(0)
    expect(started).toEqual([[...vitest, unitRunTest, allowedRunTest]])
    expect(canLock).not.toHaveBeenCalled()
    expect(said).toEqual([])
  })

  it('finds a name from the directory the command started in', async () => {
    const { io, started } = run(repository)
    expect(await runFiles(['web/tests/unitRun.test.ts'], io)).toBe(0)
    expect(started).toEqual([[...vitest, unitRunTest]])
  })

  it('reads one word of several lines, as a quoted search output, as one name a line', async () => {
    const { io, started } = run()
    expect(await runFiles(['tests/unitRun.test.ts\ntests/allowedRun.test.ts\n'], io)).toBe(0)
    expect(started).toEqual([[...vitest, unitRunTest, allowedRunTest]])
  })

  it('passes an option to Vitest after the files', async () => {
    const { io, started } = run()
    expect(await runFiles(['--reporter=dot', 'tests/unitRun.test.ts'], io)).toBe(0)
    expect(started).toEqual([[...vitest, unitRunTest, '--reporter=dot']])
  })
})

describe('a list of files kept in a file', () => {
  const listed = [
    process.execPath,
    fileURLToPath(new URL('vitestListed.ts', import.meta.url)),
    'kept.txt',
  ]
  const text = '# chosen\r\ntests/unitRun.test.ts\r\n\r\ntests/allowedRun.test.ts\r\n'
  const lists = { [resolve(repository, 'list.txt')]: text }

  it.each([[['--files=list.txt']], [['--files', 'list.txt']]])(
    'runs exactly the files %j names, read from where the command started',
    async (args) => {
      const { canLock, io, kept, started } = run(repository, lists)
      expect(await runFiles([...args, '--reporter=dot'], io)).toBe(0)
      expect(kept).toEqual([[unitRunTest, allowedRunTest]])
      expect(started).toEqual([
        [...listed, 'run', '--config', 'vitest.config.ts', '--reporter=dot'],
      ])
      expect(canLock).not.toHaveBeenCalled()
    },
  )

  it('runs the tests that reach the files, as `vitest related` does', async () => {
    const { io, kept, started } = run(repository, lists)
    expect(await runFiles(['--related', '--files=list.txt', '--maxWorkers=2'], io)).toBe(0)
    expect(kept).toEqual([[unitRunTest, allowedRunTest]])
    expect(started).toEqual([
      [...listed, 'related', '--run', '--config', 'vitest.config.ts', '--maxWorkers=2'],
    ])
  })

  it.each([
    [['--files=empty.txt'], /no test file was given/],
    [['--files=none.txt'], /no such list file: none\.txt/],
    [['--files'], /no such list file: --files names none/],
    [['--files=list.txt', '--files=list.txt'], /more than once/],
  ])('refuses %j and starts no Vitest', async (args, reason) => {
    const { io, said, started } = run(repository, {
      ...lists,
      [resolve(repository, 'empty.txt')]: '\n# nothing chosen\n',
    })
    expect(await runFiles(args, io)).toBe(2)
    expect(started).toEqual([])
    expect(said.join('')).toMatch(reason)
  })

  it('takes a list no command line of Windows holds, and runs each file it names', async () => {
    mkdirSync(join(web, 'test-results'), { recursive: true })
    const directory = mkdtempSync(join(web, 'test-results', 'listed-'))
    try {
      const list = join(directory, 'list.txt')
      const padding = Array.from({ length: 300 }, (_, index) =>
        join(directory, `${'long-name-'.repeat(10)}${index}.test.ts`),
      )
      writeFileSync(list, [...padding, unitRunTest, allowedRunTest].join('\n'))
      expect(readFileSync(list, 'utf8').length).toBeGreaterThan(32_767)
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(new URL('vitestListed.ts', import.meta.url)),
          list,
          'list',
          '--filesOnly',
          '--config',
          'vitest.config.ts',
        ],
        { cwd: web },
      )
      const files = stdout.split('\n').filter((line) => line.includes('.test.ts'))
      expect(files.map((line) => basename(line.trim())).sort()).toEqual([
        'allowedRun.test.ts',
        'unitRun.test.ts',
      ])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('a list of files that came out empty', () => {
  it.each([[[]], [['']], [['  ']], [['\n', ' \t ']], [['--reporter=dot']]])(
    'refuses %j and starts no Vitest',
    async (args) => {
      const { io, said, started } = run()
      expect(await runFiles(args, io)).not.toBe(0)
      expect(started).toEqual([])
      expect(said).toHaveLength(1)
      expect(said[0]).toMatch(/no test ran: no test file was given/)
    },
  )

  it.each([[['tests/noSuchFile.test.ts']], [['--reporter', 'dot', 'tests/unitRun.test.ts']]])(
    'refuses %j, which names something that is no file, and starts no Vitest',
    async (args) => {
      const { io, said, started } = run()
      expect(await runFiles(args, io)).not.toBe(0)
      expect(started).toEqual([])
      expect(said.join('')).toMatch(/no test ran: no such file: (tests\/noSuchFile\.test\.ts|dot);/)
    },
  )
})
