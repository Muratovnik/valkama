/**
 * The key and values of a text the service composed, beside the English text an agent reads:
 * a question's `prompt_message`, a decision's `what_message`, and a watch's `condition_message`
 * and `outcome_message`. `server/planning/composed.py`
 * defines each key with the values it carries, and `docs/connection-contract.md` («Texts the
 * service composes») lists them; the interface says the text from its own catalogue, never by
 * reading the English. A text an agent wrote, and one written before the service stored keys,
 * has none and is shown as written.
 *
 * Strict like every planning contract: a key or a value nobody declared is refused, so the two
 * lists grow with the server's in the same release.
 */
import { message, outcomeActSchema } from '@/shared/api/composedMessage.ts'
import {
  boundedList,
  boundedText,
  positiveInt,
  strictObject,
  WORK_ITEM_REFERENCE,
  z,
} from '@/shared/api/contract.ts'
import { OUTSIDE_CONDITIONS, OUTSIDE_OUTCOMES } from '@/shared/api/outsideConditionModel.ts'
import { ISO, UUID } from '@/shared/api/platformApiGuards.ts'

const reference = boundedText(WORK_ITEM_REFERENCE, 20)
const title = z.string().min(1).max(200)
/** An agent's reason, summary or a step's text, as it wrote it. */
const written = (max: number) => z.string().min(1).max(max)
const step = written(1000)
/** A day, a time with its zone, or an item's reference, as the agent named it. */
const until = written(64)
/** A count of new comments put-off work waits for. */
const comments = positiveInt().max(999)
/** What is done once put-off work comes back; a text composed before that was chosen has none. */
const then = z.enum(['work', 'ask']).optional()
/** A session, named as a holder is. */
const session = written(512)
/** A child of a goal or stage that closed without being done, or left it, with its reason. */
const listed = boundedList(strictObject({ reference, reason: written(512).nullable() }), 1000)

const confirmation = {
  reference,
  /** What closes, by where the card stands when the question is read. */
  kind: z.enum(['goal', 'stage']),
  cancelled: listed,
  moved_out: listed,
  steps: boundedList(step, 100),
  hidden: positiveInt(true),
}

/** A question, by its id. */
const question = boundedText(UUID, 36)

/**
 * The condition a watch waits for, by the condition's own name: a card coming to a state (`null`
 * once that card was deleted), a question answered, a card or a question standing days with nothing
 * new, a moment or a quota window's reset, a signal, the other sessions' end, a script an
 * agent registered, shown shortened, what Valkama reads over the network (`outsideConditionModel.ts`), and `unknown`, a
 * condition this server does not know, by its name.
 */
export const watchConditionSchema = z.discriminatedUnion('key', [
  message('state', { reference: reference.nullable(), state: written(64) }),
  message('answer', { question }),
  message('silence', {
    reference: reference.nullable(),
    question: question.nullable(),
    days: positiveInt().max(30),
  }),
  message('moment', { at: boundedText(ISO, 96), quota: z.boolean() }),
  message('signal', { signal: z.string().regex(/^[a-z0-9-]{1,40}$/u) }),
  message('sessions', {}),
  message('script', { command: written(200), every: positiveInt().max(1440) }),
  ...OUTSIDE_CONDITIONS,
  message('unknown', { kind: written(64) }),
])

/**
 * What a session that ended its turn waits for: the condition of a watch it set, the owner's or
 * another session's answer to a question it asked on a card, or a reply to its comment there.
 */
export const sessionWaitSchema = z.discriminatedUnion('key', [
  message('condition', { condition: watchConditionSchema }),
  message('owner', { reference }),
  message('session', { reference }),
  message('reply', { reference }),
])

/** What a fired watch's action did, or null for one that only wakes. */
const did = outcomeActSchema.nullable()
/** The same on a wait that ended without its condition, which says nothing when nothing was done. */
const after = did.optional()
const days = positiveInt().max(30)
const signal = z.string().regex(/^[a-z0-9-]{1,40}$/u)
const at = boundedText(ISO, 96)

/**
 * How a watch ended: fired by what came, with what its action did; expired because its time ran
 * out or its condition can no longer come or be read, with what its action did too, when it did
 * something; or cancelled, by the owner or the session that set it, or with its item's close.
 * Beside those, what put-off work came back with, which the service keeps in the same form: the
 * day or time, the count of new comments, or what became of the card it waited on; and why a
 * blocked task is back in the queue with no watch: the owner's answer, or the days nobody came
 * back to it.
 */
export const watchOutcomeSchema = z.discriminatedUnion('key', [
  message('came', { reference, state: written(64), did }),
  message('answered', { did }),
  message('silent', { question: question.nullable(), days, did }),
  message('moment', { at, quota: z.boolean(), did }),
  message('signal', { signal, did }),
  message('sessions', {
    count: positiveInt(true),
    finished: boundedList(session, 10),
    waiting: positiveInt(true),
    asking: boundedList(session, 10),
    expecting: positiveInt(true),
    expected: boundedList(
      strictObject({
        session,
        on: boundedList(sessionWaitSchema, 3),
        more: positiveInt(true),
      }),
      10,
    ),
    did,
  }),
  message('script', { did }),
  message('ran_out', { did: after }),
  message('deleted', { did: after }),
  message('closed', { reference, closed: written(64), state: written(64), did: after }),
  message('cannot_come', { reference, state: written(64), goal: z.boolean(), did: after }),
  message('unanswerable', { status: z.enum(['declined', 'expired', 'deleted']), did: after }),
  message('not_waiting', { did: after }),
  message('script_broken', {
    failure: z.enum(['exit', 'timeout', 'start']),
    code: z.number().int().nullable(),
    errors: positiveInt().max(3),
    did: after,
  }),
  message('script_never', { did: after }),
  message('script_changed', { files: boundedList(written(400), 5), did: after }),
  message('script_gone', { did: after }),
  message('script_idle', { since: written(64), off: z.boolean(), did: after }),
  ...OUTSIDE_OUTCOMES,
  message('cancelled', { by: z.enum(['owner', 'session']) }),
  message('item_closed', {}),
  message('item_deleted', { reference }),
  message('owner_answered', { question, status: z.enum(['answered', 'declined']) }),
  message('block_forgotten', { days }),
  message('put_off_date', { until }),
  message('put_off_comments', { comments }),
  message('put_off_item', { reference, how: z.enum(['completed', 'cancelled', 'deleted']) }),
  message('circle', { circle: boundedList(reference, 8) }),
])

/** What an agent puts off, until when and why. */
const putOff = {
  reference,
  until: until.nullable(),
  comments: comments.nullable(),
  reason: written(400),
}

/** The prompt of a question the service asked. */
export const promptMessageSchema = z.discriminatedUnion('key', [
  message('task_filed', { reference, goal: reference, title }),
  message('task_moved_in', { reference, goal: reference, title }),
  message('task_moved_to', { reference, goal: reference, state: written(64), title }),
  message('goal_proposed', { reference, title }),
  message('goal_came_back', { reference, title }),
  message('put_off_asked', { ...putOff, kind: z.enum(['goal', 'stage']), title, then }),
  message('put_off_when_asked', {
    ...putOff,
    kind: z.enum(['goal', 'stage']),
    title,
    then,
    when: watchConditionSchema,
  }),
  message('put_off_when_came', {
    reference,
    outcome: watchOutcomeSchema,
    note: written(4000).nullable(),
  }),
  message('put_off_taken_up', { reference, title }),
  message('put_off_came', {
    reference,
    until: until.nullable(),
    item: reference.nullable(),
    comments: comments.nullable(),
  }),
  message('cancel_asked', {
    reference,
    point: z.enum(['cancel_outside', 'cancel_shared']),
    title,
    reason: written(8000).nullable(),
    sessions_asked: z.boolean(),
    objections: boundedList(strictObject({ session, reason: written(8000) }), 20),
    unanswered: boundedList(session, 20),
  }),
  message('cancel_consent', { reference, title, reason: written(8000).nullable() }),
  message('confirm_asked', confirmation),
  message('confirm_agent', { ...confirmation, summary: written(1000).nullable() }),
  message('confirm_agent_empty', { ...confirmation, summary: written(1000).nullable() }),
  message('steps_asked', {
    reference,
    kind: z.enum(['goal', 'stage']),
    title,
    removed: boundedList(step, 100),
    rewritten: boundedList(strictObject({ from: step, to: step }), 100),
    reason: written(500),
  }),
  message('group_asked', { count: positiveInt(), title }),
  message('watch_fired', { reference, condition: watchConditionSchema }),
  message('watch_ended', {
    reference,
    condition: watchConditionSchema,
    outcome: watchOutcomeSchema,
  }),
])

/** What the summary of agent decisions says was decided. */
export const whatMessageSchema = z.discriminatedUnion('key', [
  message('accepted', {
    reference,
    under: reference.nullable(),
    label: written(200).nullable(),
  }),
  message('moved', { reference, under: reference }),
  message('cancelled', { reference, question: question.nullable() }),
  message('closed', { reference }),
  message('put_off', putOff),
  message('put_off_when', { ...putOff, when: watchConditionSchema }),
  message('steps', {
    changes: boundedList(
      strictObject({
        change: z.enum(['removed', 'rewrote', 'clarified']),
        before: step,
        after: step.nullable(),
      }),
      200,
    ),
    reason: written(500).nullable(),
  }),
  message('chose', { labels: boundedList(written(200), 800) }),
  message('group', { title, answer: z.enum(['do', 'later', 'drop']), count: positiveInt() }),
])

export type PromptMessage = z.infer<typeof promptMessageSchema>
export type WhatMessage = z.infer<typeof whatMessageSchema>
export type WatchCondition = z.infer<typeof watchConditionSchema>
export type WatchOutcome = z.infer<typeof watchOutcomeSchema>
