/**
 * The line a browser run ends with naming the spec files that did not pass, which the chain of
 * run records reads to tell a failure it can set aside, one in a spec a later run passed, from
 * one it cannot place. A spec left out of the line is one the chain takes for passed.
 */

import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { EndedTest } from './browser/runSummary.ts'
import { notPassed } from './browser/runSummary.ts'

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
