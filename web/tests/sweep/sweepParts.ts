/**
 * What a sweep has measured so far, a file for each section at each width, so that a run cut off
 * after half an hour loses the sections being walked and none of those done.
 *
 * The parts of a run stand in a directory named by everything its numbers depend on: the build
 * the server runs, the copy of the store it serves, the sweep's own code and what it was asked. A
 * run asked again with the same `--out` takes the parts under its own name and walks the rest, and
 * finds none of another build's or another copy's. A part whose walk failed is not kept.
 */
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { sweepWriter } from './sweepOutput.ts'

/** Whether a walk's note says that some of it was not measured. */
export const isFailure = (note: string) => note.startsWith('failed')

/** One name for one set of conditions; the order of their keys is no part of it. */
export function conditionsKey(conditions: Record<string, unknown>): string {
  const ordered = Object.entries(conditions).sort(([one], [other]) => (one < other ? -1 : 1))
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex').slice(0, 16)
}

/** The digest of the sweep's own sources: other rules give other misses. */
function sourceDigest(): string {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  const digest = createHash('sha256')
  for (const file of readdirSync(dir).sort())
    digest.update(file).update(readFileSync(path.join(dir, file)))
  return digest.digest('hex')
}

/** A job as its file is named: a section's name comes from the page and may hold any character. */
const partName = (job: string) => `${encodeURIComponent(job).replaceAll('*', '%2A')}.json`

/** The parts of the run under `key`, written as the report itself is (`sweepWriter`). */
export function sweepPartsStore<T extends { notes: readonly string[] }>(
  scratch: string,
  out: string,
  key: string,
) {
  const dir = path.join(out, `parts-${key}`)
  const starts: string[] = []

  function read(job: string): { part: T; started: string } | null {
    const file = path.join(dir, partName(job))
    const found = lstatSync(file, { throwIfNoEntry: false })
    return found?.isFile()
      ? (JSON.parse(readFileSync(file, 'utf8')) as { part: T; started: string })
      : null
  }

  return {
    /** A job's part: the one kept, or what `walk` measures now, kept unless some of it failed. */
    async take(job: string, walk: () => Promise<T>): Promise<{ kept: boolean; part: T }> {
      const before = read(job)
      if (before) {
        starts.push(before.started)
        return { part: before.part, kept: true }
      }
      const started = new Date().toISOString()
      const part = await walk()
      if (!part.notes.some((note) => isFailure(note)))
        sweepWriter(scratch, dir, partName(job))(JSON.stringify({ started, part }))
      return { part, kept: false }
    },
    /** How many parts were taken as an earlier run left them. */
    resumed: () => starts.length,
    /** When the measuring began: `begun`, or the start of the first part taken. */
    earliest: (begun: Date) =>
      new Date(Math.min(begun.getTime(), ...starts.map((at) => Date.parse(at)))),
    /** Removes the parts once the whole report is written. */
    clear() {
      if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
        rmSync(dir, { recursive: true, force: true })
    },
  }
}

/**
 * The parts a run may go on from: those measured on the server at `base`, on the copy of the
 * store it serves, by this sweep and as it was `asked`. The data of a server that serves no copy
 * changes under the run, so its parts are never another run's.
 */
export async function partsOf<T extends { notes: readonly string[] }>(run: {
  asked: Record<string, unknown>
  base: string
  copiedAt: string | null
  out: string
  scratch: string
}) {
  const response = await fetch(new URL('api/runtime', run.base), {
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`${run.base} did not say its build: HTTP ${response.status}`)
  const { identity } = (await response.json()) as { identity: string }
  const data = run.copiedAt ?? new Date().toISOString()
  const key = conditionsKey({ ...run.asked, base: run.base, identity, data, sweep: sourceDigest() })
  return sweepPartsStore<T>(run.scratch, run.out, key)
}
