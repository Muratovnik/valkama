/**
 * What live work on the graph is: which of it is work going on now, the sign a card
 * draws for each kind (`liveSign`), and the size that sign and the ring of work going on
 * keep on the screen at any zoom (`liveMarkScaleAt`) inside the air the layout leaves round
 * a card (`liveMarksAt`).
 *
 * Only an item an agent is working on right now is work going on: one its running turn
 * wrote to, or one a live subagent of its session wrote to, holds a step of or was launched
 * to work on by its number. Its lines are live and its frame counts it. The session's other
 * items are «held», while it has a turn running or a subagent alive; a session that finished
 * its turn and waits for a person, with no subagent alive, says «waiting», one stopped in the
 * middle of its turn to ask a person «asking», and one silent for a day the time it fell
 * silent: a sign that also meant holding or idling would stop telling work from waiting.
 */
import type { LiveWork } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

import { liveSign } from '@/shared/lib/liveSign.ts'
import type { LiveSign } from '@/shared/lib/liveSign.ts'

/** Whether an item's live work is work going on now: an agent is seen working on it. */
export function workGoesOn(live: LiveWork | undefined): boolean {
  return live?.state === 'working'
}

/** The sign a card draws for its live work: a waiting session that asks is a sign of its own. */
export const signOf = (live: LiveWork): LiveSign =>
  liveSign(live.state, live.state === 'waiting' && live.asks) ?? live.state

/** How many steps the live mark's size takes in each halving of the zoom. */
const LIVE_MARK_STEPS = 4

/**
 * How many of the field's units a live mark's pixel is at `zoom`, so the mark stands at one
 * size on the screen however far out the camera goes: the zoom's inverse, taken at the
 * nearest quarter of a halving. The mark then stays within an eighth of a halving of its
 * size, under 10% either way, and changes only a few times in a zoom, each time restyling
 * only the cards that draw one. Out of range, the field's own size.
 */
export function liveMarkScaleAt(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0
    ? 2 ** (-Math.round(Math.log2(zoom) * LIVE_MARK_STEPS) / LIVE_MARK_STEPS)
    : 1
}

/**
 * A card's live marks, in the field's units: the ring round work going on, its gap off the
 * card's edge and its width, and the size of the block's disc of the sign, whose centre
 * stands on the block's bottom edge and whose end edge on the block's end.
 */
export interface LiveMarks {
  disc: number
  ringGap: number
  ringWidth: number
}

/** What each mark measures on the screen, in pixels, where the field leaves it room. */
const ON_SCREEN: LiveMarks = { disc: 18, ringGap: 2, ringWidth: 2 }

/**
 * The most of the field's units each mark takes, held to the air the layout leaves round a
 * card (`graphLiveWork.test.ts` measures it), so the marks of neighbouring cards never meet
 * at any zoom. The ring stays 6 past the card, under the 8 between a frame header's ink and
 * the card under it. The disc's lower half reaches 28 below the block, so over the 36 units
 * to the next card it leaves 2 to that card's ring, and stays clear of the reference above it.
 * Farther out than these let a mark keep its size, it shrinks with the field.
 */
const LIVE_MARKS_MOST: LiveMarks = { disc: 56, ringGap: 3, ringWidth: 3 }

/**
 * A card's live marks at the scale `liveMarkScaleAt` gives: their size on the screen where
 * the field's air holds it, and their most in the field's units beyond that.
 */
export function liveMarksAt(scale: number): LiveMarks {
  const held = (mark: keyof LiveMarks) => Math.min(ON_SCREEN[mark] * scale, LIVE_MARKS_MOST[mark])
  return { disc: held('disc'), ringGap: held('ringGap'), ringWidth: held('ringWidth') }
}

/** The order the key names the signs in: from work going on to a session fallen silent. */
const SIGN_ORDER: readonly LiveSign[] = ['working', 'asks', 'waiting', 'held', 'quiet']

/** The signs some of `lives` draw, once each, in the key's order. */
export function signsOf(lives: Iterable<LiveWork | undefined>): LiveSign[] {
  const drawn = new Set([...lives].flatMap((live) => (live ? [signOf(live)] : [])))
  return SIGN_ORDER.filter((sign) => drawn.has(sign))
}
