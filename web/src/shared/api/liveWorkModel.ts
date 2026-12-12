/**
 * Which items an agent is at work on now, as the server reads their sessions:
 * a turn is running and the session is seen working on the item (`working`), a
 * session has activity without detected work on this item (`held`), the session
 * waits, or it has been silent for over a day. A waiting one says whether it is
 * `long`, silent for over four hours, and whether it `asks` a person in the
 * middle of a turn. An asking one carries the reason and time of its notice. None carries a time that
 * moves, so a frame of the stream changes when a state does and not with every
 * event. The read model carries the map, keyed by item id, with only the items
 * that have live work; the live-work frame (`liveFrameModel.ts`) carries the same
 * states row by row.
 */

import { boundedText, strictObject, z } from '@/shared/api/contract.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'

/** Every live state but `quiet`, the one that says since when. */
export const TIMELESS_LIVE_STATES = ['working', 'held', 'waiting'] as const

/** A live state: what a session is doing on an item, or a session of its own. */
export type LiveState = (typeof TIMELESS_LIVE_STATES)[number] | 'quiet'

export const waitReasonSchema = enumField(['permission', 'question', 'quota', 'unknown'] as const)
export type WaitReason = z.infer<typeof waitReasonSchema>

const liveWorkSchema = z.union([
  strictObject({ state: enumField(['working', 'held'] as const) }),
  strictObject({
    state: z.literal('waiting'),
    long: z.boolean(),
    asks: z.boolean(),
    wait_reason: waitReasonSchema.optional(),
    asked_at: boundedText(ISO, 96).optional(),
  }),
  strictObject({ state: z.literal('quiet'), quiet_since: boundedText(ISO, 96) }),
])

export const liveWorkMapSchema = z.record(boundedText(UUID, 36), liveWorkSchema)

/** One item's live work, as the read model's `live_work` carries it. */
export type LiveWork = z.infer<typeof liveWorkSchema>
