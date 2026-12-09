/**
 * The watches waiting on an item: what each waits for, what it does when that comes, who set
 * it and until when. The record carries them only while one waits; a watch that ended is read
 * from the history.
 */

import { watchConditionSchema } from '@/shared/api/composedTextModel.ts'
import { boundedText, strictObject } from '@/shared/api/contract.ts'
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
  note: serverText().optional(),
})
