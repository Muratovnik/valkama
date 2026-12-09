/**
 * The watches waiting on an item: what each waits for, what it does when that comes, who set
 * it and until when. The record carries them only while one waits; a watch that ended is read
 * from the history.
 */

import { boundedText, strictObject } from '@/shared/api/contract.ts'
import { callField, serverText } from '@/shared/api/planningText.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'

const WATCH_CONDITIONS = ['state', 'answer', 'silence', 'moment', 'signal'] as const
const WATCH_ACTIONS = ['wake', 'to_triage', 'ask'] as const

export const watchSchema = strictObject({
  watch_id: boundedText(UUID, 36),
  on: enumField(WATCH_CONDITIONS),
  /** The condition in words, as the server says it. */
  condition: serverText(),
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
