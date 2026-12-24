/**
 * What a browser run keeps past the next run: every file a test wrote into its output
 * directory and every attachment it gave as a body, named by its spec, in one directory per
 * run, the ten newest runs of a port kept.
 */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  attachmentFile,
  isPlaywrightArtifact,
  keepFailures,
  keepTestOutput,
  keptName,
  removeIdlePorts,
  removeStaleRuns,
  runName,
  staleRuns,
} from './browser/keptShots.ts'

describe('the name a kept file goes by', () => {
  it('starts with its spec, so two specs shooting the same screen never share one', () => {
    const one = keptName(
      'C:\\web\\tests\\browser\\production-list-project.spec.ts',
      'list-1280.png',
    )
    const other = keptName('/web/tests/browser/production-work-groupings.spec.ts', 'list-1280.png')
    expect(one).toBe('production-list-project__list-1280.png')
    expect(other).toBe('production-work-groupings__list-1280.png')
  })

  it('folds the folders a test wrote into into the name', () => {
    expect(keptName('a.spec.ts', 'board/lane-390.png')).toBe('a__board__lane-390.png')
  })

  it('writes a character no Windows file name may hold as _', () => {
    expect(keptName('a.spec.ts', 'Details: model "a" <1|2>? *\t.json')).toBe(
      'a__Details_ model _a_ _1_2__ __.json',
    )
  })

  it("keeps an attachment's own extension, else takes its type's", () => {
    expect(attachmentFile('scrollbar-390.png', 'image/png')).toBe('scrollbar-390.png')
    expect(attachmentFile('measurements-390', 'application/json')).toBe('measurements-390.json')
    expect(attachmentFile('renderer-exit', 'text/plain')).toBe('renderer-exit.txt')
    expect(attachmentFile('blob', 'application/x-unknown')).toBe('blob.bin')
  })
})

describe('what Playwright writes itself', () => {
  it('is left to the run results, and what a test writes is not', () => {
    for (const path of [
      'trace.zip',
      'test-failed-1.png',
      'test-finished-2.png',
      'video.webm',
      'error-context.md',
      'attachments/scrollbar-390-4f1e.png',
    ])
      expect(isPlaywrightArtifact(path), path).toBe(true)
    for (const path of ['list-project-1280.png', 'timings.txt', 'board/trace.zip'])
      expect(isPlaywrightArtifact(path), path).toBe(false)
  })
})

describe('the runs a port keeps', () => {
  const runs = Array.from({ length: 12 }, (_, hour) =>
    runName(new Date(Date.UTC(2026, 10, 22, hour, 5, 26, 123))),
  )

  it('removes the oldest past the newest ones kept, and nothing that is not a run', () => {
    expect(runs[0]).toBe('2026-11-22T00-05-26.123Z')
    const stale = staleRuns(['notes', ...runs.toReversed()], 10)
    expect(stale).toEqual(runs.slice(0, 2))
    expect(staleRuns(runs, 12)).toEqual([])
  })
})

describe('keeping one test', () => {
  function scratch() {
    const root = mkdtempSync(join(tmpdir(), 'valkama-kept-'))
    const outputDir = join(root, 'results', 'production-list-a-row-production')
    mkdirSync(join(outputDir, 'attachments'), { recursive: true })
    writeFileSync(join(outputDir, 'list-1280.png'), 'shot')
    writeFileSync(join(outputDir, 'trace.zip'), 'trace')
    writeFileSync(join(outputDir, 'attachments', 'copy-1a2b.png'), 'copy')
    return { outputDir, root, run: join(root, 'shots', runs) }
  }
  const runs = runName(new Date(Date.UTC(2026, 10, 22, 13, 5, 26, 123)))
  const file = '/web/tests/browser/production-list.spec.ts'
  const attachments = [
    { body: Buffer.from('png'), contentType: 'image/png', name: 'scrollbar-390.png' },
    { body: Buffer.from('{}'), contentType: 'application/json', name: 'measurements-390' },
    { contentType: 'application/zip', name: 'trace', path: '/elsewhere/trace.zip' },
  ]

  it('copies what it wrote and its body attachments, not what Playwright wrote', () => {
    const { outputDir, root, run } = scratch()
    try {
      expect(keepTestOutput({ attachments, file, outputDir }, run)).toBe(3)
      expect(readdirSync(run).toSorted()).toEqual([
        'production-list__list-1280.png',
        'production-list__measurements-390.json',
        'production-list__scrollbar-390.png',
      ])
      expect(readFileSync(join(run, 'production-list__scrollbar-390.png'), 'utf8')).toBe('png')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('takes a second name rather than overwrite a file the run already kept', () => {
    const { outputDir, root, run } = scratch()
    try {
      keepTestOutput({ attachments: [], file, outputDir }, run)
      writeFileSync(join(outputDir, 'list-1280.png'), 'second')
      keepTestOutput({ attachments: [], file, outputDir }, run)
      expect(readFileSync(join(run, 'production-list__list-1280.png'), 'utf8')).toBe('shot')
      expect(readFileSync(join(run, 'production-list__list-1280~2.png'), 'utf8')).toBe('second')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps an attachment whose name no Windows file name may hold', () => {
    const root = mkdtempSync(join(tmpdir(), 'valkama-kept-'))
    try {
      const run = join(root, 'shots', runs)
      const named = [{ body: Buffer.from('x'), contentType: 'text/plain', name: 'Details: a?' }]
      keepTestOutput({ attachments: named, file, outputDir: join(root, 'none') }, run)
      expect(readdirSync(run)).toEqual(['production-list__Details_ a_.txt'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('makes no directory for a test that wrote and attached nothing', () => {
    const root = mkdtempSync(join(tmpdir(), 'valkama-kept-'))
    try {
      const run = join(root, 'shots', runs)
      expect(keepTestOutput({ attachments: [], file, outputDir: join(root, 'none') }, run)).toBe(0)
      expect(readdirSync(root)).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('removes stale runs from the disk and leaves the rest', () => {
    const root = mkdtempSync(join(tmpdir(), 'valkama-kept-'))
    try {
      const names = Array.from({ length: 3 }, (_, minute) =>
        runName(new Date(Date.UTC(2026, 10, 22, 13, minute))),
      )
      for (const name of [...names, 'notes']) mkdirSync(join(root, name))
      removeStaleRuns(root, 2)
      expect(readdirSync(root).toSorted()).toEqual([...names.slice(1), 'notes'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/** Results as Playwright leaves them: two failed tests, and one that passed and wrote a file. */
function failedResults() {
  const root = mkdtempSync(join(tmpdir(), 'valkama-kept-'))
  const at = join(root, 'results')
  for (const [path, body] of Object.entries({
    '.last-run.json': '{}',
    'list-a-production/trace.zip': 'trace of a',
    'list-a-production/error-context.md': 'context of a',
    'list-a-production/test-failed-1.png': 'shot of a',
    'list-a-production/own/trace.zip': 'the test wrote this',
    'list-b-production/trace.zip': 'trace of b',
    'list-b-production/error-context.md': 'context of b',
    'list-passed-production/measured.json': '{}',
  })) {
    mkdirSync(join(at, path, '..'), { recursive: true })
    writeFileSync(join(at, path), body)
  }
  return { at, root, run: join(root, 'shots', 'run') }
}

/** A day of one month, by its number. */
const day = (name: string) => new Date(`2026-12-${name}T00:00:00Z`)

describe('the ports a checkout keeps', () => {
  it('drops a port no run took since the day, never this run’s, and nothing that is no port', () => {
    const root = mkdtempSync(join(tmpdir(), 'valkama-idle-ports-'))
    try {
      for (const name of ['4174', '4176', '4178', '4180', 'browser-bundles', '4190.txt'])
        mkdirSync(join(root, name, 'results'), { recursive: true })
      // A run starts by writing `app.txt`; what its tests write later leaves the directory's
      // own time as it was, so that time counts only where no run wrote the file.
      for (const [name, written] of [
        ['4174', '01'],
        ['4176', '01'],
        ['4178', '20'],
      ] as const) {
        const receipt = join(root, name, 'app.txt')
        writeFileSync(receipt, '')
        utimesSync(receipt, day(written), day(written))
      }
      for (const name of readdirSync(root)) utimesSync(join(root, name), day('02'), day('02'))
      expect(removeIdlePorts(root, 4174, day('10'))).toEqual([])
      expect(readdirSync(root).toSorted()).toEqual(['4174', '4178', '4190.txt', 'browser-bundles'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('keeping what is left of the failed tests', () => {
  it('outlives the results, and takes nothing of a test that passed', () => {
    const { at, root, run } = failedResults()
    try {
      expect(keepFailures(at, run)).toEqual({ kept: 5, left: 0 })
      rmSync(at, { recursive: true })
      expect(readdirSync(run).toSorted()).toEqual([
        'list-a-production__error-context.md',
        'list-a-production__test-failed-1.png',
        'list-a-production__trace.zip',
        'list-b-production__error-context.md',
        'list-b-production__trace.zip',
      ])
      expect(readFileSync(join(run, 'list-b-production__trace.zip'), 'utf8')).toBe('trace of b')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps no more than the limit, every context before any trace, and counts the rest', () => {
    const { at, root, run } = failedResults()
    try {
      // The two contexts and the shot take 33 bytes, and a trace 10 more.
      expect(keepFailures(at, run, 45)).toEqual({ kept: 4, left: 1 })
      expect(readdirSync(run).toSorted()).toEqual([
        'list-a-production__error-context.md',
        'list-a-production__test-failed-1.png',
        'list-a-production__trace.zip',
        'list-b-production__error-context.md',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('makes no directory for a run whose tests passed', () => {
    const { at, root, run } = failedResults()
    try {
      for (const failed of ['a', 'b'])
        rmSync(join(at, `list-${failed}-production`), { recursive: true })
      expect(keepFailures(at, run)).toEqual({ kept: 0, left: 0 })
      expect(keepFailures(join(root, 'none'), run)).toEqual({ kept: 0, left: 0 })
      expect(readdirSync(root)).toEqual(['results'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
