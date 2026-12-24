/**
 * A part of a timeline read finely, laid into the coarse read of the whole. Each expectation is
 * worked out by hand from the marks of the test.
 */
import { expect, test } from 'vitest'

import {
  detailSpan,
  holdsDetail,
  isCoarse,
  withDetail,
} from '@/pages/analytics/utils/timelineDetail.ts'

import type { TimelineRead } from '@/shared/api/analyticsTimelineApi.ts'

type Track = TimelineRead['tracks'][number]
type State = Track['segments'][number]['state']

const segment = (start: number, end: number, state: State, mixed?: State) => ({
  start,
  end,
  state,
  seconds: end - start,
  ...(mixed ? { seconds_by_state: { [state]: end - start - 1, [mixed]: 1 } } : {}),
  work_item_id: null,
  provisional: false,
  outside_claim: false,
})
const call = (id: string, start: number, end: number | null) => ({
  id,
  start,
  end,
  call_id: id,
  kind: 'call' as const,
  tool: 'read',
  command_class: null,
  program: null,
  matcher: null,
  held: 1,
  held_background: 0,
  ran: 1,
  hook_before_ms: 0,
  hook_after_ms: 0,
  work_item_id: null,
})
const track = (given: Partial<Track>): Track => ({
  id: '1',
  session_id: 'session',
  agent_id: null,
  agent_label: null,
  client: 'claude',
  parent_id: null,
  segments: [],
  calls: [],
  calls_outside_resolution: 0,
  seconds_by_state: {},
  ...given,
})
const read = (...tracks: Track[]): TimelineRead => ({
  scope: 'session',
  from: new Date(0).toISOString(),
  to: new Date(1000).toISOString(),
  tracks,
  coverage: { current: 1, total: 1, unavailable: {} },
  item_strips: [],
  items: {},
  client_limits: {},
  seconds_by_state: {},
  agent_seconds: 0,
  timeline_agent_seconds: 0,
  unread_agent_seconds: 0,
  more_tracks: { count: 0, seconds_by_state: {} },
  idle_folds: [],
})
const drawn = (timeline: TimelineRead, at = 0) =>
  timeline.tracks[at]?.segments.map(({ end, start, state }) => [start, end, state])

test('the part shows its own marks and the rest of the track stays as it was', () => {
  const whole = read(
    track({ segments: [segment(0, 400, 'model', 'tool'), segment(400, 1000, 'human.prompt')] }),
  )
  const part = read(
    track({
      segments: [
        segment(200, 250, 'model'),
        segment(250, 300, 'tool'),
        segment(300, 400, 'model'),
        segment(400, 600, 'human.prompt'),
      ],
    }),
  )
  // The model before the part and the wait after it are each one stretch across the part's edge.
  expect(drawn(withDetail(whole, part, { start: 200, end: 600 }))).toEqual([
    [0, 250, 'model'],
    [250, 300, 'tool'],
    [300, 400, 'model'],
    [400, 1000, 'human.prompt'],
  ])
})

test('a call the part cut at its edge keeps its own start, and one outside it stays', () => {
  const whole = read(track({ calls: [call('early', 10, 20), call('long', 100, 300)] }))
  const part = read(
    track({ calls: [call('long', 200, 300), call('hidden', 210, 212), call('open', 390, null)] }),
  )
  const [shown] = withDetail(whole, part, { start: 200, end: 400 }).tracks
  expect(shown?.calls.map(({ id, start }) => [id, start])).toEqual([
    ['early', 10],
    ['long', 100],
    ['hidden', 210],
    ['open', 390],
  ])
})

test('a track the part does not hold stays, and one only the part holds is not added', () => {
  const whole = read(track({ id: 'kept', segments: [segment(0, 9, 'model')] }))
  const part = read(track({ id: 'other', segments: [segment(2, 4, 'tool')] }))
  const shown = withDetail(whole, part, { start: 0, end: 9 })
  expect(shown.tracks.map(({ id }) => id)).toEqual(['kept'])
  expect(drawn(shown)).toEqual([[0, 9, 'model']])
})

test('a part is read with room at its ends, and again once the reader leaves it or comes closer', () => {
  const whole = { start: 0, end: 1000 }
  const span = detailSpan({ start: 100, end: 300 }, whole)
  expect(span).toEqual({ start: 0, end: 400 })
  expect(holdsDetail(span, { start: 150, end: 350 })).toBe(true)
  expect(holdsDetail(span, { start: 250, end: 450 })).toBe(false)
  expect(holdsDetail(span, { start: 100, end: 199 })).toBe(false)
})

test('only a read that left something out has a part worth reading', () => {
  expect(isCoarse(read(track({ segments: [segment(0, 9, 'model')] })))).toBe(false)
  expect(isCoarse(read(track({ segments: [segment(0, 9, 'model', 'tool')] })))).toBe(true)
  expect(isCoarse(read(track({ calls_outside_resolution: 1 })))).toBe(true)
})
