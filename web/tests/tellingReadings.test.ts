/**
 * The moments a finger chooses from in a step line's summary. The oracle is the list's use: every
 * whole percent the share came to can be chosen, the ends always, and no two rows say one moment.
 */
import { describe, expect, it } from 'vitest'

import { tellingReadings } from '@/shared/ui/tellingReadings.ts'

const reading = (timeText: string, value: number) => ({
  at: 0,
  key: `${timeText}-${value}`,
  noteText: 'the poll',
  text: '',
  timeText,
  value,
  valueText: `${Math.round(value)}%`,
})
const offered = (...readings: [string, number][]) =>
  tellingReadings(readings.map(([time, value]) => reading(time, value))).map(
    ({ index, reading: kept }) => [index, kept.timeText, kept.valueText],
  )

describe('the readings a moment is chosen from', () => {
  it('leaves out a reading that says the share again, and keeps the last one', () => {
    expect(offered(['13:00', 4], ['13:01', 4.2], ['13:02', 5], ['13:03', 5], ['13:04', 5])).toEqual(
      [
        [0, '13:00', '4%'],
        [2, '13:02', '5%'],
        [4, '13:04', '5%'],
      ],
    )
  })

  it('names a moment once, by its latest reading', () => {
    expect(offered(['13:00', 4], ['13:05', 6], ['13:05', 7], ['13:06', 9])).toEqual([
      [0, '13:00', '4%'],
      [2, '13:05', '7%'],
      [3, '13:06', '9%'],
    ])
  })

  it('has nothing to offer of no readings', () => {
    expect(offered()).toEqual([])
  })
})
