/**
 * The line a browser run ends with naming the spec files that did not pass, which the chain of
 * run records reads to tell a failure it can set aside, one in a spec a later run passed, from
 * one it cannot place. A spec left out of the line is one the chain takes for passed.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { FullConfig, Suite, TestCase, TestResult } from '@playwright/test/reporter'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EndedTest } from './browser/runSummary.ts'
import RunSummary, { notPassed } from './browser/runSummary.ts'

type Status = EndedTest['results'][number]['status']

function ended(
  file: string,
  outcome: ReturnType<EndedTest['outcome']>,
  statuses: readonly Status[],
  expectedStatus: EndedTest['expectedStatus'] = 'passed',
): EndedTest {
  return {
    expectedStatus,
    location: { file: join('web', 'tests', 'browser', file), line: 1, column: 1 },
    outcome: () => outcome,
    results: statuses.map((status) => ({ status })),
  }
}

describe('the spec files a browser run says did not pass', () => {
  it('names each file with a failed, flaky, interrupted or unrun test once, in order', () => {
    const tests = [
      ended('d-passed.spec.ts', 'expected', ['passed']),
      ended('c-failed.spec.ts', 'unexpected', ['failed']),
      ended('c-failed.spec.ts', 'unexpected', ['timedOut']),
      ended('b-flaky.spec.ts', 'flaky', ['failed', 'passed']),
      ended('a-interrupted.spec.ts', 'skipped', ['interrupted']),
      ended('e-unrun.spec.ts', 'skipped', []),
    ]
    expect(notPassed(tests, 0)).toBe(
      'Specs not passed (4): a-interrupted.spec.ts, b-flaky.spec.ts, c-failed.spec.ts, e-unrun.spec.ts',
    )
  })

  it('takes a test that ran and skipped itself as asked for passed, and says none', () => {
    const tests = [
      ended('a-skipped.spec.ts', 'skipped', ['skipped'], 'skipped'),
      ended('b-passed.spec.ts', 'expected', ['passed']),
    ]
    expect(notPassed(tests, 0)).toBe('Specs not passed (0): none')
    // The control: the same skip that never ran is not one.
    expect(notPassed([ended('a-skipped.spec.ts', 'skipped', [], 'skipped')], 0)).toBe(
      'Specs not passed (1): a-skipped.spec.ts',
    )
  })

  it('names no spec after an error outside every test', () => {
    const tests = [ended('a-failed.spec.ts', 'unexpected', ['failed'])]
    expect(notPassed(tests, 2)).toBe('Specs not passed: not known, 2 outside any test')
  })
})

/**
 * One test the run ended: its file, its project, how it ended and how long it took, and when it
 * started, in seconds after `runStart`, in which worker and under which title.
 */
type Ended = {
  file: string
  ms: number
  project: string
  at?: number
  outcome?: 'expected' | 'unexpected'
  title?: string
  worker?: number
}

/** A made-up wall-clock moment the runs below start from. */
const runStart = Date.UTC(2026, 0, 5, 9, 0, 0)

function testCase({ file, project, outcome = 'expected', title = 'a test' }: Ended): TestCase {
  const path = join('web', 'tests', 'browser', file)
  return {
    expectedStatus: 'passed',
    location: { file: path, line: 1, column: 1 },
    outcome: () => outcome,
    parent: { project: () => ({ name: project }) },
    results: [{ status: outcome === 'expected' ? 'passed' : 'failed' }],
    titlePath: () => ['', project, path, 'a describe', title],
  } as unknown as TestCase
}

/**
 * What the reporter prints for a run on `workers` workers that ended these tests, in the
 * environment as it is now.
 */
function report(ended: readonly Ended[], workers = 2): string {
  const tests = ended.map((one) => testCase(one))
  const projects = [...new Set(ended.map((one) => one.project))]
  const summary = new RunSummary()
  summary.onBegin(
    { projects: projects.map((name) => ({ name })), workers } as unknown as FullConfig,
    { allTests: () => tests } as unknown as Suite,
  )
  for (const [index, one] of ended.entries()) {
    const result = {
      duration: one.ms,
      startTime: new Date(runStart + (one.at ?? 0) * 1000),
      parallelIndex: one.worker ?? 0,
    }
    summary.onTestEnd(tests[index], result as unknown as TestResult)
  }
  let printed = ''
  const write = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      printed += String(chunk)
      return true
    })
  try {
    summary.onEnd()
  } finally {
    write.mockRestore()
  }
  return printed
}

/** The scratch directory of this package's own: the workspace's ignored `tmp/`, never the system's. */
const scratch = fileURLToPath(new URL('../../tmp/run-durations/', import.meta.url))
const made: string[] = []

function caseDir(): string {
  mkdirSync(scratch, { recursive: true })
  const dir = mkdtempSync(join(scratch, 'runsummary-'))
  made.push(dir)
  return dir
}

let savedRecord: string | undefined

beforeEach(() => {
  savedRecord = process.env.VALKAMA_RUN_RECORD
  delete process.env.VALKAMA_RUN_RECORD
})

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  if (savedRecord === undefined) delete process.env.VALKAMA_RUN_RECORD
  else process.env.VALKAMA_RUN_RECORD = savedRecord
})

const sample: readonly Ended[] = [
  { file: 'production-a.spec.ts', project: 'production', ms: 1000 },
  { file: 'production-a.spec.ts', project: 'production', ms: 2500 },
  { file: 'production-b.spec.ts', project: 'production', ms: 500 },
  { file: 'shared.spec.ts', project: 'production', ms: 4000 },
  { file: 'shared.spec.ts', project: 'ui', ms: 1000 },
  { file: 'ui-c.spec.ts', project: 'ui', ms: 60_000 },
]

describe('the files a browser run spent longest on', () => {
  it('sums each file over its projects and prints the block after the totals', () => {
    expect(report(sample)).toBe(
      [
        '',
        'Projects:',
        '  production: 4 tests in 3 files — 4 passed',
        '  ui: 2 tests in 2 files — 2 passed',
        'Total: 6 tests in 4 files',
        'Longest files:',
        '  60.0 s  1 tests  ui-c.spec.ts',
        '  5.0 s  2 tests  shared.spec.ts',
        '  3.5 s  2 tests  production-a.spec.ts',
        '  0.5 s  1 tests  production-b.spec.ts',
        'Tail: 0.0 min with fewer than 1 of 2 workers busy',
        'Specs not passed (0): none',
        '',
      ].join('\n'),
    )
  })

  it('keeps the specs-not-passed line last, after the block, and names the same files', () => {
    const failed = sample.map((one) =>
      one.file === 'production-b.spec.ts' ? { ...one, outcome: 'unexpected' as const } : one,
    )
    expect(report(failed)).toBe(
      [
        '',
        'Projects:',
        '  production: 4 tests in 3 files — 3 passed, 1 failed',
        '  ui: 2 tests in 2 files — 2 passed',
        'Total: 6 tests in 4 files',
        'Longest files:',
        '  60.0 s  1 tests  ui-c.spec.ts',
        '  5.0 s  2 tests  shared.spec.ts',
        '  3.5 s  2 tests  production-a.spec.ts',
        '  0.5 s  1 tests  production-b.spec.ts',
        'Tail: 0.0 min with fewer than 1 of 2 workers busy',
        'Specs not passed (1): production-b.spec.ts',
        '',
      ].join('\n'),
    )
  })

  it('lists at most fifteen files, and breaks a tie in file name order', () => {
    const many = Array.from({ length: 16 }, (_, index) => ({
      file: `f${String(index + 1).padStart(2, '0')}.spec.ts`,
      project: 'ui',
      ms: (index + 1) * 1000,
    }))
    const lines = report(many).split('\n')
    const start = lines.indexOf('Longest files:')
    const expected = Array.from(
      { length: 15 },
      (_, index) => `  ${16 - index}.0 s  1 tests  f${String(16 - index).padStart(2, '0')}.spec.ts`,
    )
    expect(lines.slice(start + 1, start + 16)).toEqual(expected)
    expect(lines[start + 16]).toMatch(/^Tail: /)
    expect(lines[start + 17]).toBe('Specs not passed (0): none')
    expect(lines.join('\n')).not.toContain('f01.spec.ts')

    const tie = report([
      { file: 'z.spec.ts', project: 'ui', ms: 1000 },
      { file: 'a.spec.ts', project: 'ui', ms: 1000 },
    ]).split('\n')
    const at = tie.indexOf('Longest files:')
    expect(tie.slice(at + 1, at + 3)).toEqual([
      '  1.0 s  1 tests  a.spec.ts',
      '  1.0 s  1 tests  z.spec.ts',
    ])
  })

  it('prints no block and no tail when no test ran', () => {
    const printed = report([])
    expect(printed).not.toContain('Longest files')
    expect(printed).not.toContain('Tail:')
  })

  it('writes the whole table as JSON into the run record the variable names', () => {
    const dir = caseDir()
    process.env.VALKAMA_RUN_RECORD = dir
    report(sample)
    expect(JSON.parse(readFileSync(join(dir, 'logs', 'browser-files.json'), 'utf8'))).toEqual([
      { file: 'ui-c.spec.ts', projects: ['ui'], seconds: 60, tests: 1 },
      { file: 'shared.spec.ts', projects: ['production', 'ui'], seconds: 5, tests: 2 },
      { file: 'production-a.spec.ts', projects: ['production'], seconds: 3.5, tests: 2 },
      { file: 'production-b.spec.ts', projects: ['production'], seconds: 0.5, tests: 1 },
    ])
  })

  it('says in one line when the table cannot be written, and the run still ends', () => {
    const blocker = join(caseDir(), 'not-a-directory')
    writeFileSync(blocker, '')
    process.env.VALKAMA_RUN_RECORD = join(blocker, 'record')
    const lines = report(sample).split('\n')
    for (const name of ['browser-files.json', 'browser-tests.json']) {
      expect(lines.filter((line) => line.startsWith(`${name} not written: `))).toHaveLength(1)
    }
    expect(lines.indexOf('Longest files:')).toBeGreaterThan(-1)
    expect(lines.filter((line) => line.startsWith('Specs not passed'))).toEqual([
      'Specs not passed (0): none',
    ])
  })

  it('writes no file when no run record is named', () => {
    report(sample)
    for (const name of ['browser-files.json', 'browser-tests.json']) {
      expect(existsSync(join(process.cwd(), 'logs', name))).toBe(false)
    }
  })
})

/**
 * A run on 4 workers: four files fill them for the first minute, one of them runs on past it
 * to 65 s, and then one worker alone runs six short files to 270 s, before the timed project's
 * one test, which runs alone after the rest by design.
 */
const tailed: readonly Ended[] = [
  { file: 'main-a.spec.ts', project: 'production', ms: 60_000, at: 0, worker: 0 },
  { file: 'main-b.spec.ts', project: 'production', ms: 60_000, at: 0, worker: 1 },
  { file: 'main-c.spec.ts', project: 'production', ms: 60_000, at: 0, worker: 2 },
  { file: 'main-d.spec.ts', project: 'production', ms: 30_000, at: 0, worker: 3 },
  { file: 'late.spec.ts', project: 'production', ms: 35_000, at: 30, worker: 3 },
  { file: 't1.spec.ts', project: 'production', ms: 10_000, at: 60, worker: 0 },
  { file: 't2.spec.ts', project: 'production', ms: 20_000, at: 70, worker: 0 },
  { file: 't3.spec.ts', project: 'production', ms: 30_000, at: 90, worker: 0 },
  { file: 't4.spec.ts', project: 'production', ms: 40_000, at: 120, worker: 0 },
  { file: 't5.spec.ts', project: 'production', ms: 50_000, at: 160, worker: 0 },
  { file: 't6.spec.ts', project: 'production', ms: 60_000, at: 210, worker: 0 },
  { file: 'timed.spec.ts', project: 'timed', ms: 120_000, at: 270, worker: 0 },
]

/** The line of the report that starts with `Tail:`, the one there must be. */
function tailOf(printed: string): string {
  const lines = printed.split('\n').filter((line) => line.startsWith('Tail:'))
  expect(lines).toHaveLength(1)
  return lines[0]
}

describe('the tail of a browser run, when fewer than half its workers are busy', () => {
  it('runs from the last moment half were busy to the end, naming five files, longest there first', () => {
    // At 65 s the second of the two last busy workers stops: 205 s are left, 3.4 min. t1 ran
    // 5 s of it and late.spec.ts none, so the five are t6 to t2.
    expect(tailOf(report(tailed, 4))).toBe(
      'Tail: 3.4 min with fewer than 2 of 4 workers busy: ' +
        't6.spec.ts, t5.spec.ts, t4.spec.ts, t3.spec.ts, t2.spec.ts',
    )
  })

  it('stands before the specs-not-passed line, which stays the last', () => {
    const lines = report(tailed, 4).split('\n')
    expect(lines.at(-2)).toBe('Specs not passed (0): none')
    expect(lines.at(-3)).toMatch(/^Tail: /)
  })

  it('is no time, with no file, when half the workers stay busy to the end', () => {
    const even: Ended[] = [0, 1, 2, 3].map((worker) => ({
      file: `even-${worker}.spec.ts`,
      project: 'production',
      ms: 60_000,
      at: 0,
      worker,
    }))
    // The control: one of the four ending 10 s later leaves a tail of that one file.
    const later = even.map((one) => (one.worker === 3 ? { ...one, ms: 70_000 } : one))
    expect(tailOf(report(even, 4))).toBe('Tail: 0.0 min with fewer than 2 of 4 workers busy')
    expect(tailOf(report(later, 4))).toBe(
      'Tail: 0.2 min with fewer than 2 of 4 workers busy: even-3.spec.ts',
    )
  })

  it('takes no account of a test that took no time, as one that never ran', () => {
    const unrun = { file: 'unrun.spec.ts', project: 'production', ms: 0, at: 900, worker: -1 }
    expect(tailOf(report([...tailed, unrun], 4))).toBe(tailOf(report(tailed, 4)))
  })

  it('writes every test run as a row of the timeline in the run record the variable names', () => {
    const dir = caseDir()
    process.env.VALKAMA_RUN_RECORD = dir
    const runs: Ended[] = [
      { file: 'b.spec.ts', project: 'production', ms: 1500, at: 12.25, worker: 1, title: 'two' },
      { file: 'a.spec.ts', project: 'production', ms: 2250, at: 10, worker: 0, title: 'one' },
      { file: 'a.spec.ts', project: 'timed', ms: 4000, at: 20, worker: 0, title: 'three' },
    ]
    report(runs, 4)
    const rows: unknown = JSON.parse(readFileSync(join(dir, 'logs', 'browser-tests.json'), 'utf8'))
    expect(rows).toEqual([
      {
        file: 'a.spec.ts',
        project: 'production',
        title: 'a describe › one',
        start: 0,
        seconds: 2.25,
        worker: 0,
      },
      {
        file: 'b.spec.ts',
        project: 'production',
        title: 'a describe › two',
        start: 2.25,
        seconds: 1.5,
        worker: 1,
      },
      {
        file: 'a.spec.ts',
        project: 'timed',
        title: 'a describe › three',
        start: 10,
        seconds: 4,
        worker: 0,
      },
    ])
  })
})
