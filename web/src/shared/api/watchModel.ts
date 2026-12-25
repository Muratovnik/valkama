/**
 * The watches waiting on an item: what each waits for, what it does when that comes, who set
 * it and until when. The record carries them only while one waits, and one whose script broke until
 * its time runs out; any other watch that ended is read
 * from the history, whose events of a watch carry the words of its row (`watchEventSchema`).
 */

import { watchConditionSchema, watchOutcomeSchema } from '@/shared/api/composedTextModel.ts'
import { boundedText, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { checkedSchema } from '@/shared/api/outsideConditionModel.ts'
import { callField, serverText } from '@/shared/api/planningText.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'

const WATCH_ACTIONS = ['wake', 'to_triage', 'ask'] as const
/**
 * The name of a condition's kind or of an action, read by its shape and not from a list: the
 * store may hold one another build wrote, which is shown by its name (`watchActionWord`).
 */
const named = () => boundedText(/^[a-z][a-z0-9_-]*$/u, 64)

/** The key of an action's words: its own, or `unknown` for one another build wrote. */
export const watchActionWord = (action: string) =>
  WATCH_ACTIONS.find((known) => known === action) ?? 'unknown'

/** Why a session a watch wakes will not be woken, as `planning/wakes.py` keys it. */
const NO_WAKE = [
  'notices_off',
  'codex_off',
  'no_hooks',
  'one_turn',
  'client_closed',
  'stopped',
] as const

export const watchSchema = strictObject({
  watch_id: boundedText(UUID, 36),
  on: named(),
  /** The condition in words, as the server says it to an agent. */
  condition: serverText(),
  /** The same condition by its key and values, which the interface says in its own words. */
  condition_message: watchConditionSchema,
  action: named(),
  wakes: enumField(['all', 'setter'] as const),
  by: strictObject({ session_id: callField(), agent_id: callField() }),
  since: boundedText(ISO, 96),
  expires_at: boundedText(ISO, 96),
  state: enumField(['waiting', 'fired', 'expired', 'cancelled'] as const),
  /** Whether its session can be woken now: until when, or why not. On a waiting one alone. */
  wake: z
    .union([
      strictObject({ will: z.literal(true), until: boundedText(ISO, 96) }),
      strictObject({ will: z.literal(false), reason: enumField(NO_WAKE) }),
    ])
    .optional(),
  /** How its checks go, on a waiting one Valkama reads over the network. */
  checked: checkedSchema.optional(),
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
  action: named(),
  outcome: watchOutcomeSchema.nullable(),
  note: serverText().nullable(),
})

export type WatchEvent = z.infer<typeof watchEventSchema>

/** A condition the task waits for itself, by a watch of whoever holds it or left it so. */
export const awaitedSchema = strictObject({
  watch_id: boundedText(UUID, 36),
  condition: serverText(),
  condition_message: watchConditionSchema,
  expires_at: boundedText(ISO, 96),
})

/**
 * What a wait of an item brought while nobody took it: a watch that ended, its return from
 * being put off, the owner's answer that put a blocked task back in the queue (`question`), or a
 * block nobody came back to (`block`). `state` tells a condition that came (`fired`) from a wait that is over without
 * it (`expired`). `outcome` is the server's line, for an outcome it has no key of; `note` is a
 * process's text.
 */
export const waitOutcomeSchema = strictObject({
  event_id: positiveInt(),
  source: enumField(['watch', 'put_off', 'question', 'block'] as const),
  condition: serverText().optional(),
  state: enumField(['fired', 'expired'] as const),
  at: boundedText(ISO, 96),
  outcome: serverText(),
  outcome_message: watchOutcomeSchema.nullable(),
  note: serverText().optional(),
})
