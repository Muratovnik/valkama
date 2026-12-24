import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { lockAvailable, lockHolder, spawnInherited } from './heavyLock.ts'
import { listedNames, namedFiles, wordsOf } from './namedFiles.ts'
import { runUnits } from './unitRun.ts'

/**
 * `npm run test:unit:files -- <file> ...`: the Vitest files named, and no other. Vitest given no
 * file runs the whole suite, and so does `npm run test:unit` with none, so a list that came out
 * empty, such as the output of a search that matched nothing, would start the suite the caller
 * meant to narrow. This entry refuses that list before Vitest starts: no argument, or only blank
 * ones, is an empty list. The whole suite stays with `npm test` and `npm run test:unit`.
 *
 * A name is a path from `web/`, or else from the directory the command started in, and each must
 * be a file; Vitest is given its absolute path, so a name matches that file rather than every
 * path it is part of. One argument may hold several names, one a line, as a quoted search output
 * does. A word that begins with `-` goes to Vitest as an option, its value after `=`. What runs is
 * `npm run test:unit`'s targeted run: no lease at the heavy-process gate, and a failure names the
 * heavy runs going as it ends.
 *
 * A list too long for a command line, which Windows ends at 8191 characters for npm, comes from a
 * file: `--files=<file>`, or the file as the next word, as `--specs` gives one to the browser
 * runner. It holds one name a line, blank lines and `#` comments left out, and its own path is
 * read from the directory the command started in. Names given beside it run too.
 *
 * `--related` runs the tests that reach the files named instead, sources or tests, as
 * `vitest related` does: `tests/affected.py` prints that form for a wide change.
 *
 *   npm run test:unit:files -- tests/unitRun.test.ts tests/allowedRun.test.ts
 *   npm run test:unit:files -- --files=<file>
 *   npm run test:unit:files -- --related --files=<file>
 */

/** What `runUnits` asks, starts and says, and where the command was started. */
type FilesIo = Parameters<typeof runUnits>[1] & {
  /** The directory the command was started in, where a name not found under `web/` is looked for. */
  caller: string
  /** A list file's text, or null when there is no such file. */
  readList: (file: string) => string | null
  /** Keeps the files for `vitestListed.ts` to read and returns the list's path. */
  writeList: (files: readonly string[]) => string
}

const web = fileURLToPath(new URL('..', import.meta.url))

/** The arguments without the list files they name, and those; a list with no name is `''`. */
function listsOf(args: readonly string[]): { lists: string[]; rest: string[] } {
  const lists: string[] = []
  const rest: string[] = []
  let awaited = false
  for (const word of args) {
    if (awaited) lists.push(word)
    else if (word.startsWith('--files=')) lists.push(word.slice('--files='.length))
    else if (word !== '--files') rest.push(word)
    awaited = !awaited && word === '--files'
  }
  if (awaited) lists.push('')
  return { lists, rest }
}

function refused(io: FilesIo, reason: string): number {
  io.write(`Refused, no test ran: ${reason}\n`)
  return 2
}

/** Runs the files `args` name and resolves with Vitest's exit code; a refusal starts nothing and is 2. */
export async function runFiles(args: readonly string[], io: FilesIo): Promise<number> {
  const { lists, rest } = listsOf(args)
  if (lists.length > 1) return refused(io, 'name one list file: --files was given more than once')
  const listed = lists.map((list) => (list ? io.readList(resolve(io.caller, list)) : null))
  if (listed.includes(null))
    return refused(io, `no such list file: ${lists.join('') || '--files names none'}`)
  const words = wordsOf(rest)
  const related = words.includes('--related')
  const options = words.filter((word) => word.startsWith('-') && word !== '--related')
  const names = [
    ...words.filter((word) => !word.startsWith('-')),
    ...listed.flatMap((text) => (text === null ? [] : listedNames(text))),
  ]
  if (names.length === 0)
    return refused(
      io,
      'no test file was given. Name each file to run, as in ' +
        'npm run test:unit:files -- tests/unitRun.test.ts; ' +
        'the whole suite runs only through npm test or npm run test:unit',
    )
  const { files, missing } = namedFiles(names, web, io.caller)
  if (missing.length > 0)
    return refused(
      io,
      `no such file: ${missing.join(', ')}; a name is a path from web/ or from the directory ` +
        'the command started in, and an option gives its value after "="',
    )
  // The files come first, so `runUnits` reads the run as targeted whatever the options are.
  if (lists.length === 0 && !related) return runUnits([...files, ...options], io)
  const code = await io.spawn([
    process.execPath,
    join(web, 'tests/vitestListed.ts'),
    io.writeList(files),
    ...(related ? ['related', '--run'] : ['run']),
    '--config',
    'vitest.config.ts',
    ...options,
  ])
  if (code !== 0) io.write(io.holder())
  return code
}

const listFile = join(web, 'test-results', `unit-files-${process.pid}.txt`)

/** A list file's text, or null when there is no such file. */
function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (entry === import.meta.url) {
  process.exitCode = await runFiles(process.argv.slice(2), {
    caller: process.env.INIT_CWD ?? process.cwd(),
    canLock: lockAvailable,
    holder: () => lockHolder(),
    readList: textOf,
    spawn: (command) => spawnInherited(command, { cwd: web, env: process.env }),
    write: (text) => process.stdout.write(text),
    writeList: (files) => {
      mkdirSync(dirname(listFile), { recursive: true })
      writeFileSync(listFile, `${files.join('\n')}\n`)
      return listFile
    },
  })
  rmSync(listFile, { force: true })
}
