/** Reports can contain the owner's data. Keep both the run and the final write under tmp. */
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** On Windows a path on another drive or share stays absolute after relative(). */
export function sweepParts(
  scratch: string,
  out: string,
  paths: Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'> = path,
): string[] {
  const child = paths.relative(scratch, out)
  const parts = child.split(paths.sep)
  if (
    !child ||
    paths.isAbsolute(child) ||
    parts[0] === '..' ||
    (paths.sep === '\\' && parts.some((part) => part.includes(':') || /[. ]$/.test(part)))
  )
    throw new Error(`Choose a sweep output directory inside ${scratch}`)
  return parts
}

/** Recheck each component after the browser run. Never create a directory through a link. */
export function sweepWriter(
  scratch: string,
  out: string,
  name = 'sweep.json',
): (report: string) => void {
  const parts = sweepParts(scratch, out)
  const target = path.join(out, name)
  function prepare() {
    let dir = path.resolve(scratch)
    for (const part of ['', ...parts]) {
      dir = path.join(dir, part)
      if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir)
      if (!lstatSync(dir).isDirectory()) throw new Error(`Expected a plain directory at ${dir}`)
    }
    const file = lstatSync(target, { throwIfNoEntry: false })
    if (file && !file.isFile()) throw new Error(`Expected a plain file at ${target}`)
  }
  prepare()
  return (report) => {
    prepare()
    // Replace the entry, so even another hard link to an earlier report is left intact.
    const staging = mkdtempSync(path.join(out, '.sweep-'))
    try {
      const next = path.join(staging, name)
      writeFileSync(next, report, { flag: 'wx', mode: 0o600 })
      renameSync(next, target)
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  }
}
