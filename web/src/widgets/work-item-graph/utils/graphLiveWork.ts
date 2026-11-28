/**
 * What live work on the graph is: which of it is work going on now, and the sign a card
 * draws for each kind (`liveSign`).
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

/** The order the key names the signs in: from work going on to a session fallen silent. */
const SIGN_ORDER: readonly LiveSign[] = ['working', 'asks', 'waiting', 'held', 'quiet']

/** The signs some of `lives` draw, once each, in the key's order. */
export function signsOf(lives: Iterable<LiveWork | undefined>): LiveSign[] {
  const drawn = new Set([...lives].flatMap((live) => (live ? [signOf(live)] : [])))
  return SIGN_ORDER.filter((sign) => drawn.has(sign))
}
