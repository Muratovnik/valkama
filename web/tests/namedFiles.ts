import { statSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The files a targeted run names, for the runs that take a list (`unitFiles.ts`, `webFiles.ts`):
 * a run of a list refuses one that came out empty, a name that is no file, and so a directory, a
 * glob or the letters of a name a shell took apart, before anything reads or writes.
 *
 * A name is a path from `web`, or else from `caller`, the directory the command started in. One
 * argument may hold several, one a line, as a quoted search output does.
 */
export function wordsOf(args: readonly string[]): string[] {
  return args
    .flatMap((argument) => argument.split(/\r?\n/))
    .map((word) => word.trim())
    .filter((word) => word !== '')
}

/** The names a list file holds: one a line, blank lines and `#` comments left out. */
export function listedNames(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
}

/** The absolute path of each file `names` name, once, and the names that are no file. */
export function namedFiles(names: readonly string[], web: string, caller: string) {
  const found = names.map((name) => ({
    name,
    file: [resolve(web, name), resolve(caller, name)].find(
      (path) => statSync(path, { throwIfNoEntry: false })?.isFile() === true,
    ),
  }))
  return {
    files: [...new Set(found.flatMap(({ file }) => (file === undefined ? [] : [file])))],
    missing: found.filter(({ file }) => file === undefined).map(({ name }) => name),
  }
}
