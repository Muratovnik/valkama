/**
 * The moments the Agent decisions page asks its read for: each day's midnight, or the last second
 * of the last day, at the browser's own offset on that day. Berlin is set inside the process
 * before the first moment is made, since its clocks change on 29 March 2026.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import { periodBounds } from '@/pages/decisions/utils/decisionsView.ts'

process.env.TZ = 'Europe/Berlin'

const custom = (from: string, to: string) => ({ from, period: 'custom' as const, point: null, to })

describe('the moments a decisions read is asked for', () => {
  test("days of the reader's own run from the first midnight to the last second, each at its offset", () => {
    assert.deepEqual(periodBounds(custom('2026-03-28', '2026-03-29'), new Date()), {
      from: '2026-03-28T00:00:00+01:00',
      to: '2026-03-29T23:59:59+02:00',
    })
  })

  test('a preset runs from its midnight to now', () => {
    const now = new Date(2026, 2, 31, 9, 15, 30)
    assert.deepEqual(periodBounds({ ...custom('', ''), period: 'week' }, now), {
      from: '2026-03-30T00:00:00+02:00',
      to: '2026-03-31T09:15:30+02:00',
    })
  })

  test('days not both chosen, or the wrong way round, ask for nothing', () => {
    assert.equal(periodBounds(custom('2026-03-29', ''), new Date()), null)
    assert.equal(periodBounds(custom('2026-03-29', '2026-03-28'), new Date()), null)
  })
})
