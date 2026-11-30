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
 * card's edge and its width, and the block's disc of the sign, its size and how far its lower
 * and end edges stand past the block's.
 */
export interface LiveMarks {
  disc: number
  discOut: number
  ringGap: number
  ringWidth: number
}

/** What each mark measures on the screen, in pixels, where the field leaves it room. */
const ON_SCREEN = { disc: 18, ringGap: 2, ringWidth: 2 } as const

/**
 * The most of the field's units each mark takes. They are held to the air the layout leaves
 * round a card, so the marks of neighbouring cards never meet at any zoom: 8 units between a
 * card and the ink of the frame header over it (the header's own padding), 16 to its frame's
 * edge and 36 to the next card (the layout's least gaps, which `graphLiveWork.test.ts`
 * measures). The ring keeps under the header's 8 and the disc under the frame's 16, so two
 * cards' marks leave at least 36 − 12 − 6 = 18 units between them. Farther out than these
 * let a mark keep its size, it shrinks with the field.
 */
const LIVE_MARKS_MOST: LiveMarks = { disc: 64, discOut: 12, ringGap: 3, ringWidth: 3 }

/**
 * A card's live marks at the scale `liveMarkScaleAt` gives: their size on the screen where
 * the field's air holds it, and their most in the field's units beyond that. The disc's lower
 * and end edges stand past the block's by as much as its most allows, never by more than half
 * of it, so it reaches out of the block's corner rather than into the reference.
 */
export function liveMarksAt(scale: number): LiveMarks {
  const held = (mark: keyof typeof ON_SCREEN) =>
    Math.min(ON_SCREEN[mark] * scale, LIVE_MARKS_MOST[mark])
  const disc = held('disc')
  return {
    disc,
    discOut: Math.min(disc / 2, LIVE_MARKS_MOST.discOut),
    ringGap: held('ringGap'),
    ringWidth: held('ringWidth'),
  }
}

/** The order the key names the signs in: from work going on to a session fallen silent. */
const SIGN_ORDER: readonly LiveSign[] = ['working', 'asks', 'waiting', 'held', 'quiet']

/** The signs some of `lives` draw, once each, in the key's order. */
export function signsOf(lives: Iterable<LiveWork | undefined>): LiveSign[] {
  const drawn = new Set([...lives].flatMap((live) => (live ? [signOf(live)] : [])))
  return SIGN_ORDER.filter((sign) => drawn.has(sign))
}
