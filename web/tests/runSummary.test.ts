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

/** One test the run ended: its file, its project, how it ended and how long it took. */
type Ended = { file: string; ms: number; project: string; outcome?: 'expected' | 'unexpected' }

function testCase({ file, project, outcome = 'expected' }: Ended): TestCase {
  return {
    expectedStatus: 'passed',
    location: { file: join('web', 'tests', 'browser', file), line: 1, column: 1 },
    outcome: () => outcome,
    parent: { project: () => ({ name: project }) },
    results: [{ status: outcome === 'expected' ? 'passed' : 'failed' }],
  } as unknown as TestCase
}

/** What the reporter prints for a run that ended these tests, in the environment as it is now. */
function report(ended: readonly Ended[]): string {
  const tests = ended.map((one) => testCase(one))
  const projects = [...new Set(ended.map((one) => one.project))]
  const summary = new RunSummary()
  summary.onBegin(
    { projects: projects.map((name) => ({ name })) } as unknown as FullConfig,
    { allTests: () => tests } as unknown as Suite,
  )
  for (const [index, one] of ended.entries()) {
    summary.onTestEnd(tests[index], { duration: one.ms } as unknown as TestResult)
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
    expect(lines[start + 16]).toBe('Specs not passed (0): none')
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

  it('prints no block when no test ran', () => {
    expect(report([])).not.toContain('Longest files')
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
    expect(
      lines.filter((line) => line.startsWith('browser-files.json not written: ')),
    ).toHaveLength(1)
    expect(lines.indexOf('Longest files:')).toBeGreaterThan(-1)
    expect(lines.filter((line) => line.startsWith('Specs not passed'))).toEqual([
      'Specs not passed (0): none',
    ])
  })

  it('writes no file when no run record is named', () => {
    report(sample)
    expect(existsSync(join(process.cwd(), 'logs', 'browser-files.json'))).toBe(false)
  })
})
