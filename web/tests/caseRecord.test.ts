/**
 * What a recorded browser run keeps of its tests: every one it selected, with how each try ended,
 * beside the content of the bundle it ran against. A test left out here is one whose
 * disappearance nobody sees while its file still passes.
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { FullConfig, FullResult, Suite, TestCase } from '@playwright/test/reporter'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { bundleContent } from './browser/browserBundle.ts'
import CaseRecord from './browser/caseRecord.ts'

const scratch = fileURLToPath(new URL('../../tmp/case-record/', import.meta.url))
let root = ''

beforeEach(() => {
  mkdirSync(scratch, { recursive: true })
  root = mkdtempSync(join(scratch, 'run-'))
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function testCase(title: string, fields: Partial<Record<keyof TestCase, unknown>> = {}): TestCase {
  const file = join('web', 'tests', 'browser', 'production-list.spec.ts')
  return {
    annotations: [],
    expectedStatus: 'passed',
    location: { file, line: 1, column: 1 },
    outcome: () => 'expected',
    parent: { project: () => ({ name: 'production' }) },
    repeatEachIndex: 0,
    results: [{ status: 'passed' }],
    timeout: 30_000,
    titlePath: () => ['', 'production', file, 'a list', title],
    ...fields,
  } as unknown as TestCase
}

const project = { name: 'production', repeatEach: 1, retries: 1, use: { locale: 'en-US' } }

/** One run of `tests` that ended as `status`, `errors` of its errors outside them. */
function run(tests: TestCase[], status: FullResult['status'] = 'passed', errors = 0): void {
  const reporter = new CaseRecord()
  reporter.onBegin(
    { projects: [project], workers: 4 } as unknown as FullConfig,
    { allTests: () => tests } as unknown as Suite,
  )
  for (let error = 0; error < errors; error += 1) reporter.onError()
  if (tests.length > 0) reporter.onTestEnd()
  reporter.onEnd({ duration: 1, startTime: new Date(Date.UTC(2026, 0, 5)), status })
}

/** A bundle directory with the page `html`, as the run verified it. */
function bundle(name: string, html: string): string {
  const directory = join(root, name)
  mkdirSync(join(directory, 'assets'), { recursive: true })
  writeFileSync(join(directory, 'index.html'), html)
  writeFileSync(join(directory, 'assets', 'app.js'), 'code')
  return directory
}

const recorded = (name: string): unknown =>
  JSON.parse(readFileSync(join(root, 'record', 'logs', name), 'utf8'))

describe('the cases a recorded browser run keeps', () => {
  it('are every test it selected, run or not, with each try, beside the bundle it verified', () => {
    const built = bundle('bundle-a', 'page')
    vi.stubEnv('VALKAMA_RUN_RECORD', join(root, 'record'))
    vi.stubEnv('VALKAMA_BROWSER_BUNDLE', built)
    vi.stubEnv('VALKAMA_SHOT_RUN', join('shots', '2026-01-05T00-00-00.000Z'))
    run(
      [
        testCase('retried', {
          outcome: () => 'flaky',
          results: [{ status: 'failed' }, { status: 'passed' }],
        }),
        testCase('marked', {
          annotations: [{ type: 'fail', description: 'words' }],
          expectedStatus: 'failed',
          results: [{ status: 'failed' }],
        }),
        testCase('never ran', { outcome: () => 'skipped', results: [] }),
      ],
      'interrupted',
      1,
    )

    const row = {
      annotations: [],
      expected: 'passed',
      file: 'production-list.spec.ts',
      project: 'production',
      repeat: 0,
      timeout: 30_000,
    }
    expect(recorded('browser-cases-2026-01-05T00-00-00.000Z.json')).toEqual({
      format: 1,
      started: '2026-01-05T00:00:00.000Z',
      status: 'interrupted',
      errors: 1,
      workers: 4,
      projects: [project],
      bundle: bundleContent(built),
      cases: [
        { ...row, title: 'a list › retried', outcome: 'flaky', statuses: ['failed', 'passed'] },
        {
          ...row,
          title: 'a list › marked',
          annotations: ['fail'],
          expected: 'failed',
          outcome: 'expected',
          statuses: ['failed'],
        },
        { ...row, title: 'a list › never ran', outcome: 'skipped', statuses: [] },
      ],
    })
  })

  it('stand beside those of an earlier run in the record, and are kept for no other run', () => {
    run([testCase('outside a record')])
    expect(readdirSync(root)).toEqual([])
    vi.stubEnv('VALKAMA_RUN_RECORD', join(root, 'record'))
    run([])
    expect(readdirSync(root)).toEqual([])
    for (const name of ['one', 'two']) {
      vi.stubEnv('VALKAMA_SHOT_RUN', join('shots', name))
      run([testCase(name)])
    }
    expect(readdirSync(join(root, 'record', 'logs')).toSorted()).toEqual([
      'browser-cases-one.json',
      'browser-cases-two.json',
    ])
  })
})

describe('the content of a bundle', () => {
  it('is the same wherever the bundle stands, and another for another file', () => {
    const one = bundleContent(bundle('bundle-a', 'page'))
    expect(Object.keys(one.files)).toEqual(['assets/app.js', 'index.html'])
    expect(bundleContent(bundle('bundle-b', 'page'))).toEqual(one)
    const other = bundleContent(bundle('bundle-c', 'another page'))
    expect(other.digest).not.toBe(one.digest)
    expect(other.files['assets/app.js']).toBe(one.files['assets/app.js'])
  })
})
