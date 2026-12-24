/**
 * The tracks of a part of the timeline zoomed into: the ones that worked in it, each with the
 * tracks over it. A session that started thirty agents through a day kept a row for each of them
 * in any hour of it, and the few that worked stood screens apart.
 */
import { computed } from 'vue'

import { refDebounced } from '@vueuse/core'

import { endOf } from '@/shared/ui/timelineGeometry.ts'
import type { Span, TimelineTrack } from '@/shared/ui/timelineGeometry.ts'

/** How long the part stands still before the rows are narrowed to it, so none jumps in a drag. */
const STILL_MS = 400

/** Whether the track did anything in the part; a gap in its record is nothing known of it. */
function workedIn(track: TimelineTrack, part: Span, now: number) {
  const meets = (one: { end: number | null; start: number }) =>
    endOf(one, now) > part.start && one.start < part.end
  return (
    track.segments.some((segment) => segment.state !== 'gap' && meets(segment)) ||
    track.calls.some((call) => meets(call))
  )
}

export interface TracksInPart {
  /** How many tracks did nothing in the part and are left out. */
  idle: number
  tracks: readonly TimelineTrack[]
}

/** The rows of `part`: all of them for the whole scope, null, and where nothing worked in it. */
export function tracksInPart(
  tracks: readonly TimelineTrack[],
  part: Span | null,
  { kept, now }: { kept: readonly (string | undefined)[]; now: number },
): TracksInPart {
  const whole = { idle: 0, tracks }
  if (!part) return whole
  const byId = new Map(tracks.map((track) => [track.id, track]))
  const stay = new Set<string>()
  for (const track of tracks) {
    if (!kept.includes(track.id) && !workedIn(track, part, now)) continue
    for (let one: TimelineTrack | undefined = track; one && !stay.has(one.id);) {
      stay.add(one.id)
      one = one.parentId === null ? undefined : byId.get(one.parentId)
    }
  }
  if (!stay.size) return whole
  return {
    idle: tracks.length - stay.size,
    tracks: tracks.filter((track) => stay.has(track.id)),
  }
}

/** The part once it has stood still; the whole scope counts at once. */
export function useStillPart(part: () => Span | null) {
  const latest = computed(part)
  const still = refDebounced(latest, STILL_MS)
  return computed(() => latest.value && still.value)
}
