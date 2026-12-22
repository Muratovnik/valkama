/**
 * The figures the overview adds to the Analytics page. Each expectation is worked out by hand from
 * the data in the test: which rise is said from its base, and which values a change is explained
 * by, by how much each, and what is left of it.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import { explainChange, risenFromLittle } from '@/pages/analytics/utils/overviewFigures.ts'
import type { ComparedLine, Spent } from '@/pages/analytics/utils/usageFigures.ts'

import { task } from './fixtures/analytics.ts'

const spent = (seconds: number, tokens: number | null = null): Spent => ({
  seconds,
  tokens,
  cost: null,
  unpriced: 0,
})

describe('a rise from a little base', () => {
  test('is ten times the base or more, and needs something before', () => {
    assert.equal(risenFromLittle('time', spent(1200), spent(120)), true)
    assert.equal(risenFromLittle('time', spent(1199), spent(120)), false)
    assert.equal(risenFromLittle('time', spent(1200), spent(0)), false)
    assert.equal(risenFromLittle('time', spent(0), spent(0)), false)
  })

  test('is read in the measure chosen, and a measure with no figure is no rise', () => {
    assert.equal(risenFromLittle('tokens', spent(10, 5000), spent(10, 400)), true)
    assert.equal(risenFromLittle('tokens', spent(10, 5000), spent(10, null)), false)
  })
})

/** A task's line beside the period before, moving the way the seconds say. */
function line(number: number, now: number, before: number | null): ComparedLine {
  const value = task(number, `Task ${number}`)
  let change: ComparedLine['change'] = null
  if (before !== null)
    change =
      now === before
        ? { direction: 'same', ratio: 0 }
        : { direction: now > before ? 'up' : 'down', ratio: (now - before) / (before || 1) }
  return {
    key: `task-${number}`,
    kind: 'category',
    value,
    now: spent(now),
    before: before === null ? null : spent(before),
    change,
  }
}

const HOUR = 3600
const explained = (lines: ComparedLine[], change: number | null) => {
  const { moved, rest } = explainChange(lines, 'time', change)
  return { moved: moved.map((one) => [one.line.key, one.by]), rest }
}

describe('what explains a change', () => {
  test('is the three largest amounts in hours, not shares, and the rest that completes it', () => {
    const lines = [
      line(1, 2 * HOUR, HOUR), // +1 h, doubled
      line(2, 11.5 * HOUR, 10 * HOUR), // +1 h 30 min, 15% more: the amount outranks the share
      line(3, HOUR / 4, 0), // +15 min from nothing: the fourth, left to the rest
      line(4, 0, 2 * HOUR), // −2 h, to nothing
      line(5, 500, 500), // the same
    ]
    // 1.5 + 1 + 0.25 − 2 in all; those that moved the way the whole did come first.
    assert.deepEqual(explained(lines, 0.75), {
      moved: [
        ['task-2', 1.5],
        ['task-1', 1],
        ['task-4', -2],
      ],
      rest: 0.25,
    })
  })

  test('names one that moved the way the whole did, though three moved more against it', () => {
    const lines = [
      line(1, 0, 4 * HOUR),
      line(2, 0, 3 * HOUR),
      line(3, 0, 2 * HOUR),
      ...[4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((number) => line(number, HOUR, 0)),
    ]
    // Ten rises of an hour against falls of nine: one hour up in all.
    assert.deepEqual(explained(lines, 1), {
      moved: [
        ['task-10', 1],
        ['task-1', -4],
        ['task-2', -3],
      ],
      rest: 7,
    })
  })

  test('has no rest where the named values are the whole, or all but less than a figure shows', () => {
    assert.equal(explained([line(1, 2 * HOUR, HOUR)], 1).rest, 0)
    assert.equal(explained([line(1, 2 * HOUR, HOUR)], 1 + 1 / HOUR).rest, 0)
  })

  test('has an unknown rest, and not a zero, where the whole change is not known', () => {
    assert.deepEqual(explained([line(1, 2 * HOUR, HOUR)], null), {
      moved: [['task-1', 1]],
      rest: null,
    })
  })

  test('keeps the order of the keys for an equal amount, so the list does not shuffle', () => {
    assert.deepEqual(
      explained([line(9, 2 * HOUR, HOUR), line(8, 2 * HOUR, HOUR)], 2).moved.map(([key]) => key),
      ['task-8', 'task-9'],
    )
  })

  test('names nothing when the period before was not read', () => {
    assert.deepEqual(explained([line(1, 2 * HOUR, null), line(2, 0, null)], null), {
      moved: [],
      rest: null,
    })
  })
})
