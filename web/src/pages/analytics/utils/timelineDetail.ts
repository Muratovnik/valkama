/**
 * A part of a timeline read again at its own resolution, laid into the read of the whole. The
 * whole read spends its marks on the whole period, so a stretch of it zoomed to shows several
 * states and calls as one; the same read over the part alone has a mark for each.
 */
import type { TimelineRead } from '@/shared/api/analyticsTimelineApi.ts'
import type { Span } from '@/shared/ui/timelineGeometry.ts'

type Track = TimelineRead['tracks'][number]
type Segment = Track['segments'][number]

/** How much past its own ends a part is read, in its own lengths, so that a small move needs none. */
const MARGIN = 0.5
/** How many times longer than the part on show a read of it may be and still tell its marks apart. */
const FINE = 4

/** The part to read for one on show: with a margin at each end, inside the whole. */
export function detailSpan(shown: Span, whole: Span): Span {
  const margin = Math.round((shown.end - shown.start) * MARGIN)
  return {
    start: Math.max(whole.start, shown.start - margin),
    end: Math.min(whole.end, shown.end + margin),
  }
}

/** Whether a read of `span` shows this part as finely as a read of its own would. */
export const holdsDetail = (span: Span, shown: Span) =>
  span.start <= shown.start &&
  span.end >= shown.end &&
  span.end - span.start <= FINE * (shown.end - shown.start)

/** Whether the whole read left anything out that a read of a part would bring. */
export const isCoarse = ({ tracks }: TimelineRead) =>
  tracks.some(
    (track) => track.calls_outside_resolution > 0 || track.segments.some((one) => isSample(one)),
  )
const isSample = ({ seconds_by_state: states = {} }: Segment) => Object.keys(states).length > 1

const alike = (left: Segment, right: Segment) =>
  left.end === right.start &&
  left.state === right.state &&
  left.work_item_id === right.work_item_id &&
  left.provisional === right.provisional &&
  left.outside_claim === right.outside_claim

/** Stretches in order, with one that an edge of the part cut in two whole again. */
function joined(segments: readonly Segment[]): Segment[] {
  const whole: Segment[] = []
  for (const segment of segments) {
    const before = whole.at(-1)
    if (before && alike(before, segment))
      whole[whole.length - 1] = {
        ...before,
        end: segment.end,
        seconds: before.seconds + segment.seconds,
      }
    else whole.push(segment)
  }
  return whole
}

function withPart(track: Track, part: Track, span: Span): Track {
  const before = track.segments
    .filter((one) => one.start < span.start)
    .map((one) => ({ ...one, end: Math.min(one.end, span.start) }))
  const after = track.segments
    .filter((one) => one.end > span.end)
    .map((one) => ({ ...one, start: Math.max(one.start, span.end) }))
  // A call that began before the part is cut at its edge there; the whole read has its own start.
  const known = new Map(track.calls.map((call) => [call.id, call]))
  const outside = track.calls.filter(
    (call) => call.start >= span.end || (call.end !== null && call.end <= span.start),
  )
  const fine = part.calls.map((call) => known.get(call.id) ?? call)
  return {
    ...track,
    segments: joined([...before, ...part.segments, ...after]),
    calls: [...new Set([...outside, ...fine])].sort((left, right) => left.start - right.start),
  }
}

/** The whole read with this part of it as finely as the part's own read tells it. */
export function withDetail(whole: TimelineRead, part: TimelineRead, span: Span): TimelineRead {
  const parts = new Map(part.tracks.map((track) => [track.id, track]))
  return {
    ...whole,
    items: { ...part.items, ...whole.items },
    tracks: whole.tracks.map((track) => {
      const fine = parts.get(track.id)
      return fine ? withPart(track, fine, span) : track
    }),
  }
}
