/**
 * The view an address of the Agent decisions page holds, with one made before its groups read as
 * it was meant, and the moments the page asks its read for: each day's midnight, or the last second
 * of the last day, at the browser's own offset on that day. Berlin is set inside the process
 * before the first moment is made, since its clocks change on 29 March 2026.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import { periodBounds, readView, writeView } from '@/pages/decisions/utils/decisionsView.ts'

process.env.TZ = 'Europe/Berlin'

const custom = (from: string, to: string) => ({ from, period: 'custom' as const, to })

const held = (state: Record<string, string>) => {
  const { group, point } = readView(state)
  return [group, point]
}

describe('the group and the point an address holds', () => {
  test('a point alone keeps its meaning, in the group it stands in', () => {
    assert.deepEqual(held({}), ['review', null])
    assert.deepEqual(held({ point: 'goal_close' }), ['review', 'goal_close'])
    assert.deepEqual(held({ point: 'task_in_goal' }), ['commissioned', 'task_in_goal'])
    assert.deepEqual(held({ group: 'nothing' }), ['review', null])
    // The point is the narrower word: a group without it gives way.
    assert.deepEqual(held({ group: 'commissioned', point: 'goal_close' }), ['review', 'goal_close'])
  })

  test('an address written is read back as the same view', () => {
    const states: Record<string, string>[] = [
      {},
      { group: 'commissioned' },
      { group: 'all' },
      { group: 'all', point: 'assignment' },
      { group: 'all', point: 'condition', period: 'weeks4' },
      { point: 'assignment' },
      { point: 'condition' },
    ]
    for (const state of states) assert.deepEqual(writeView(readView(state)), state)
  })
})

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
