/**
 * The watches waiting on an item: what each waits for, what it does when that comes, who set
 * it and until when. The record carries them only while one waits, and one whose script broke until
 * its time runs out; any other watch that ended is read
 * from the history, whose events of a watch carry the words of its row (`watchEventSchema`).
 */

import { watchConditionSchema, watchOutcomeSchema } from '@/shared/api/composedTextModel.ts'
import { boundedText, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { callField, serverText } from '@/shared/api/planningText.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'

const WATCH_CONDITIONS = ['state', 'answer', 'silence', 'moment', 'signal', 'script'] as const
const WATCH_ACTIONS = ['wake', 'to_triage', 'ask'] as const

/**
 * A script a watch waits on: where the owner's word on its text stands, how it last ran, with the
 * end of its output, which a process wrote and nobody vouches for, and when the process that runs
 * the scripts last passed.
 */
const watchScriptSchema = strictObject({
  hash: z.string().regex(/^[0-9a-f]{64}$/u),
  state: enumField(['asked', 'approved', 'refused', 'revoked'] as const),
  request_id: boundedText(UUID, 36).nullable(),
  every_minutes: positiveInt().max(1440),
  ran_at: boundedText(ISO, 96).nullable(),
  result: strictObject({
    code: z.number().int().nullable(),
    failure: enumField(['timeout', 'start'] as const).nullable(),
  }).nullable(),
  untrusted_output: serverText().nullable(),
  errors: positiveInt(true),
  runner_passed_at: boundedText(ISO, 96).nullable(),
  runner_stopped: z.boolean(),
})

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
  /** Only on a watch that waits on a script; the shell reads no key named for code. */
  run: watchScriptSchema.optional(),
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
