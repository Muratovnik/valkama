/**
 * The watches waiting on an item: what each waits for, what it does when that comes, who set
 * it and until when. The record carries them only while one waits; a watch that ended is read
 * from the history, whose events of a watch carry the words of its row (`watchEventSchema`).
 */

import { watchConditionSchema, watchOutcomeSchema } from '@/shared/api/composedTextModel.ts'
import { boundedText, strictObject, z } from '@/shared/api/contract.ts'
import { callField, serverText } from '@/shared/api/planningText.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'

const WATCH_CONDITIONS = ['state', 'answer', 'silence', 'moment', 'signal'] as const
const WATCH_ACTIONS = ['wake', 'to_triage', 'ask'] as const

export const watchSchema = strictObject({
  watch_id: boundedText(UUID, 36),
  on: enumField(WATCH_CONDITIONS),
  /** The condition in words, as the server says it to an agent. */
  condition: serverText(),
  /** The same condition by its key and values, which the interface says in its own words. */
  condition_message: watchConditionSchema,
  action: enumField(WATCH_ACTIONS),
  wakes: enumField(['all', 'setter'] as const),
  by: strictObject({ session_id: callField(), agent_id: callField() }),
  since: boundedText(ISO, 96),
  expires_at: boundedText(ISO, 96),
  state: enumField(['waiting', 'fired', 'expired', 'cancelled'] as const),
  ended_at: boundedText(ISO, 96).optional(),
  outcome: serverText().optional(),
  /** How it ended by its key and values; null for one that ended before the store kept them. */
  outcome_message: watchOutcomeSchema.nullable().optional(),
  note: serverText().optional(),
})

/**
 * The words a person reads a watch's history event in, from the watch its line names: what it
 * waits for, what it does, how it ended (null while it waits, or for one that ended before the
 * store kept the key), and the note a signal carried, which a process wrote.
 */
export const watchEventSchema = strictObject({
  condition: watchConditionSchema,
  action: enumField(WATCH_ACTIONS),
  outcome: watchOutcomeSchema.nullable(),
  note: serverText().nullable(),
})

export type WatchEvent = z.infer<typeof watchEventSchema>
