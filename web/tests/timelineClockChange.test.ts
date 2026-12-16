/**
 * The moments the timeline's axis names on a day the clocks change: still the round hours of the
 * local clock, as on any other day. Berlin moves from +01:00 to +02:00 at 02:00 on 29 March 2026
 * and back at 03:00 on 25 October, a day of 23 hours and one of 25.
 *
 * The zone is set inside the process before the first moment is made: a zone set in the shell
 * does not always reach Node, and taking it away later does not bring the old one back, so this
 * file keeps it for all its cases.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import { axisTicks } from '@/shared/ui/timelineGeometry.ts'

process.env.TZ = 'Europe/Berlin'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A moment of 2026 by the local clock; `month` counts from 0, as a date does. */
const clock = (month: number, date: number, hours = 0) =>
  new Date(2026, month, date, hours).getTime()
const spring = (hours: number) => clock(2, 29, hours)
const autumn = (hours: number) => clock(9, 25, hours)

interface Span {
  end: number
  start: number
}

/** The moments the axis could name over a scope at a zoom, with the folds given. */
const ticksOver = (start: number, end: number, perMs: number, folds: readonly Span[] = []) =>
  axisTicks({ folds, foldWidth: 56, scope: { end, start }, width: 4000 }, { offset: 0, perMs }).map(
    (tick) => tick.at,
  )

/** Thirty pixels an hour: two hours are 60 pixels, three the first step with room for a name. */
const THREE_HOURS = 30 / HOUR
/** Eighty pixels a day: twelve hours are 40 pixels, a day the first step with room. */
const ONE_DAY = 80 / DAY

describe('the axis on a day the clocks change', () => {
  test('the zone is the one the cases are about', () => {
    assert.equal(spring(3) - spring(0), 2 * HOUR)
    assert.equal(autumn(3) - autumn(0), 4 * HOUR)
  })

  test('in spring the names after the change stand on the round hours of the clock', () => {
    assert.deepEqual(
      ticksOver(spring(0), spring(12) + 30 * MINUTE, THREE_HOURS),
      [0, 3, 6, 9, 12].map((hours) => spring(hours)),
    )
  })

  test('in autumn the names after the change stand on the round hours of the clock', () => {
    assert.deepEqual(
      ticksOver(autumn(0), autumn(12) + 30 * MINUTE, THREE_HOURS),
      [0, 3, 6, 9, 12].map((hours) => autumn(hours)),
    )
  })

  test('past a fold over the change the names come back on the round hours', () => {
    // The fold runs from 01:00 to 05:00 and holds the change; 06:00 is the first round hour after.
    const fold = { end: autumn(5), start: autumn(1) }
    assert.deepEqual(
      ticksOver(autumn(0), autumn(12) + 30 * MINUTE, THREE_HOURS, [fold]),
      [0, 6, 9, 12].map((hours) => autumn(hours)),
    )
  })

  test('a step of a day names each midnight across either change', () => {
    assert.deepEqual(
      ticksOver(clock(2, 27), clock(2, 31, 12), ONE_DAY),
      [27, 28, 29, 30, 31].map((date) => clock(2, date)),
    )
    assert.deepEqual(
      ticksOver(clock(9, 23), clock(9, 27, 12), ONE_DAY),
      [23, 24, 25, 26, 27].map((date) => clock(9, date)),
    )
  })
})
