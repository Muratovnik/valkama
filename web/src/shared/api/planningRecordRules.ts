/**
 * What a work item record holds to across its fields, and the take-next queue's
 * reasons, lapsed claim and put-off condition it carries: the rules a strict reader checks
 * beyond each field's own shape.
 */

import { watchConditionSchema } from '@/shared/api/composedTextModel.ts'
import {
  blankable,
  boundedList,
  boundedText,
  positiveInt,
  strictObject,
  uniqueList,
  z,
} from '@/shared/api/contract.ts'
import { checkedSchema } from '@/shared/api/outsideConditionModel.ts'
import { serverText } from '@/shared/api/planningText.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'
import { watchSchema } from '@/shared/api/watchModel.ts'

/** How a link says one item stands to another. */
export const LINK_KINDS = ['blocks', 'discovered-from', 'duplicates', 'relates-to'] as const

/**
 * Why the take-next queue does not give an item, in the order a record names them:
 * a goal or stage, not in a ready state, held, waiting on a blocker, an open question
 * to the owner, a goal or stage to start on the owner's word, no way into work from its
 * state, a goal or stage over it in triage, deferred, to start on that word, waiting to be
 * cancelled, waiting or closed, a space whose owner hands out work by hand, and, in a read of
 * one space, an item of another space that the read holds for a project it names.
 */
const WITHHELD_CODES = [
  'goal_or_stage',
  'not_ready',
  'held',
  'waits',
  'question',
  'start_on_word',
  'no_start',
  'ancestor_triage',
  'ancestor_deferred',
  'ancestor_start_on_word',
  'ancestor_cancelling',
  'ancestor_waits',
  'ancestor_closed',
  'queue_off',
  'outside_space',
] as const

/** One reason the queue does not give an item. */
export type WithheldCode = (typeof WITHHELD_CODES)[number]

/** Why the queue does not give it, each reason once, in the server's one order. */
export const withheldField = () => uniqueList(enumField(WITHHELD_CODES), WITHHELD_CODES.length)

/**
 * Why a lease lapsed: its session ended, has no row, or went quiet, or nobody worked on the
 * task for a day while its session lived.
 */
export const LAPSE_REASONS = [
  'session-ended',
  'session-missing',
  'lease-expired',
  'claim-idle',
] as const

/**
 * Whose claim the lease sweep released, why and when; null while nothing lapsed, from
 * the next claim on, while somebody holds the item and once it is closed.
 */
export const lapsedClaimField = () =>
  strictObject({
    holder: boundedText(/^[^\u{0}]{1,128}$/u, 128),
    reason: enumField(LAPSE_REASONS),
    at: boundedText(ISO, 96),
  }).nullable()

/** What is done once put-off work comes back: back to work, or the owner is asked first. */
const PUT_OFF_THEN = ['work', 'ask'] as const
export type PutOffThen = (typeof PUT_OFF_THEN)[number]
const COMES_BACK = ['ready', 'question', 'triage'] as const

const REFERENCE = () => boundedText(/^[A-Z][A-Z0-9]{1,7}-[1-9]\d{0,8}$/u, 20)

/**
 * The condition of an item put off, only while it stands in a deferred state: the moment, the
 * count of new comments or both, whichever comes first, or the item it waits on alone; why,
 * since when and who put it off; when the condition came while the owner is asked whether to
 * take it up again; what was chosen to be done once it comes, `null` on work put off before that
 * was asked; where the work will go then, as the tree and the settings stand now; and in `when`
 * the condition beside the moment whose coming brings it back sooner, with how its checks go.
 */
const deferredField = () =>
  strictObject({
    until: boundedText(ISO, 96).nullable(),
    until_item: REFERENCE().nullable(),
    until_comments: positiveInt().max(999).nullable(),
    reason: blankable(400),
    since: boundedText(ISO, 96),
    by: strictObject({ author: blankable(128).nullable(), session_id: blankable(200).nullable() }),
    reached_at: boundedText(ISO, 96).nullable(),
    then: enumField(PUT_OFF_THEN).nullable(),
    comes_back: enumField(COMES_BACK),
    when: strictObject({
      on: boundedText(/^[a-z][a-z0-9_-]*$/u, 64),
      condition: serverText(),
      condition_message: watchConditionSchema,
      since: boundedText(ISO, 96),
      checked: checkedSchema.nullable(),
    }).nullable(),
  }).refine(
    (found) =>
      found.until_item === null
        ? found.until !== null || found.until_comments !== null
        : found.until === null && found.until_comments === null,
    { message: 'expected a moment, a count of comments or both, or an item alone' },
  )

/**
 * Why an item in triage came back from being put off: the day, the count of new comments, what
 * became of the item, or the condition beside its day.
 */
const RETURN_CAUSES = [
  'date',
  'comments',
  'completed',
  'cancelled',
  'deleted',
  'condition',
] as const

/** Why and when an item came back, only while its newest move is the return. */
const returnedField = () =>
  strictObject({
    because: enumField(RETURN_CAUSES),
    item: REFERENCE().nullable(),
    at: boundedText(ISO, 96),
  })

/**
 * What became of steps no longer on the item as they were, only when its history says so:
 * the texts taken off or reworded, each cut to 120 characters, and the items that took
 * steps away with their work. The history keeps them all, so neither list is bounded.
 */
const conditionsChangedField = () =>
  strictObject({
    removed: z.array(blankable(120)),
    moved: z.array(strictObject({ to: REFERENCE(), count: positiveInt(true) })),
  })

/** The question that keeps an accepted goal or stage waiting for the person's word to start. */
const startOnWordField = () =>
  strictObject({
    request_id: boundedText(UUID, 36),
    revision: positiveInt(true),
    since: boundedText(ISO, 96),
  })

/** What the server holds a checklist to: how many steps, and how long the text of one. */
export const MAX_STEPS = 100
export const MAX_STEP_TEXT = 1000

/** The server counts code points, so the text of one may take twice as many UTF-16 units. */
export const stepText = () => boundedText(/^[^\u{0}]{1,1000}$/u, 2 * MAX_STEP_TEXT)

/** What a creation says it wrote beside the item: the steps sent with it, and how many links. */
const appliedField = () =>
  strictObject({
    checklist: boundedList(
      strictObject({ item_id: boundedText(UUID, 36), text: stepText(), done: z.boolean() }),
      MAX_STEPS,
    ).optional(),
    links: positiveInt(true).optional(),
  })

/**
 * What a record says of the conditions the item waits on, each only while it holds: why it waits
 * while put off and why it came back, the person's word an accepted goal or stage starts on, which
 * is null while it waits for none, what became of steps taken off, reworded or moved to another
 * item, the ones a creation wrote with it, and the watches waiting on it.
 */
export const waitingShape = {
  applied: appliedField().optional(),
  deferred: deferredField().optional(),
  returned: returnedField().optional(),
  start_on_word: startOnWordField().nullable().optional(),
  conditions_changed: conditionsChangedField().optional(),
  watches: boundedList(watchSchema, 20).optional(),
}

/**
 * A work item record, strict: it stands in a state or derives one as an accepted open
 * container, one of the two, and it is `workable` exactly when nothing is withheld.
 */
export function recordObject<T extends z.ZodRawShape>(shape: T) {
  return strictObject(shape)
    .refine(
      (item: { container_state?: unknown; state?: unknown }) =>
        (item.state === null) !== (item.container_state === null),
      { message: 'expected a state or a container state' },
    )
    .refine(
      (item: { withheld?: readonly string[]; workable?: boolean }) =>
        item.workable === (item.withheld?.length === 0),
      { message: 'expected workable exactly when nothing is withheld' },
    )
}
