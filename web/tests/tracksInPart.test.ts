/**
 * Which rows a part of the timeline holds: the tracks that worked in it and the ones they stand
 * under, so an hour of a day with many agents is not a screen of empty rows.
 */
import { expect, test } from 'vitest'

import type { TimelineState, TimelineTrack } from '@/shared/ui/timelineGeometry.ts'
import { tracksInPart } from '@/shared/ui/tracksInPart.ts'

const HOUR = 3_600_000

const track = (
  id: string,
  parentId: string | null,
  [from, to]: [number, number | null],
  state: TimelineState = 'model',
): TimelineTrack => ({
  calls: [],
  id,
  name: id,
  parentId,
  segments: [{ end: to === null ? null : to * HOUR, start: from * HOUR, state }],
})

const DAY = [
  track('main', null, [0, 8]),
  track('early', 'main', [1, 2]),
  track('late', 'main', [5, 6]),
  track('nested', 'late', [6, 7]),
  track('unread', 'main', [1, 7], 'gap'),
  track('open', 'main', [7, null]),
]
const inPart = (from: number, to: number, kept: (string | undefined)[] = []) => {
  const { idle, tracks } = tracksInPart(
    DAY,
    { start: from * HOUR, end: to * HOUR },
    { kept, now: 10 * HOUR },
  )
  return [tracks.map(({ id }) => id), idle]
}

test('a part holds the tracks that worked in it, and a gap in a record is no work', () => {
  expect(inPart(1, 2)).toEqual([['main', 'early'], 4])
  expect(inPart(5, 6)).toEqual([['main', 'late'], 4])
})

test('an agent keeps the ones it stands under, which name whose it is', () => {
  expect(inPart(6.2, 6.8)).toEqual([['main', 'late', 'nested'], 3])
})

test('a stretch still open runs to now', () => {
  expect(inPart(9, 9.5)).toEqual([['main', 'open'], 4])
  expect(inPart(10, 11)[1]).toBe(0)
})

test('the row that holds the focus and the chosen one stay', () => {
  expect(inPart(1, 2, ['late', undefined])).toEqual([['main', 'early', 'late'], 3])
})

test('the whole scope, and a part where nothing worked, hold every row', () => {
  expect(tracksInPart(DAY, null, { kept: [], now: 0 })).toEqual({ idle: 0, tracks: DAY })
  expect(inPart(11, 12)).toEqual([DAY.map(({ id }) => id), 0])
})
