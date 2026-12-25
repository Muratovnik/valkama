import {
  blankable,
  boundedList,
  boundedText,
  positiveInt,
  strictObject,
  WORK_ITEM_REFERENCE,
  z,
} from '@/shared/api/contract.ts'
import { actor, holderField, serverText } from '@/shared/api/planningText.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'
import { sessionAuthorSchema } from '@/shared/api/sessionAuthorModel.ts'

export const summarySchema = strictObject({
  done: blankable(4000),
  next: blankable(4000),
  why: blankable(4000).optional(),
  /** What hindered the work itself: `none`, or a line per hindrance. */
  friction: blankable(4000).optional(),
})

export const deliverySchema = strictObject({
  state: z.enum([
    'wake_limit',
    'queue_failed',
    'queue_uncertain',
    'queued',
    'hook_excerpt',
    'hook_output',
  ]),
  client: z.enum(['claude', 'codex']),
  session: z.string().min(1).max(128),
  agent: z.string().min(1).max(128).nullable(),
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  at: boundedText(ISO, 96),
})
export type NoticeReceipt = z.infer<typeof deliverySchema>

/**
 * Who wrote a comment and where it hangs. `by_person` is true for a write that
 * came through the interface, false for another call, and null for a row with no
 * call. A root has neither parent; a reply has one at most.
 */
const commentIdentity = {
  author_session: sessionAuthorSchema.nullish(),
  delivery: z.array(deliverySchema).optional(),
  id: positiveInt(),
  author: actor(),
  by_person: z.boolean().nullable(),
  /** The other items the comment told, by reference; a number in its text tells nobody. */
  mentions: boundedList(boundedText(WORK_ITEM_REFERENCE, 20), 20).optional(),
  /** A past decision ended this wait without recording an answer. */
  wait_ended: z.literal(true).optional(),
  /** Whether a reply was requested and another session or a person gave one. */
  awaits_reply: z.literal(true).optional(),
  answered: z.boolean().optional(),
}

/**
 * A text on another item that told this one: `in` a comment, a report, the summary or
 * the description, the first three by `comment_id`. `from` is the item the words stand
 * on now and `quote` what they said; both are null once that item is deleted.
 */
export const mentionRecordSchema = strictObject({
  author_session: sessionAuthorSchema.nullish(),
  delivery: z.array(deliverySchema).optional(),
  in: enumField(['comment', 'report', 'summary', 'description'] as const),
  comment_id: positiveInt().nullable(),
  from: boundedText(WORK_ITEM_REFERENCE, 20).nullable(),
  at: boundedText(ISO, 96),
  by_person: z.boolean().nullable(),
  author: actor(),
  quote: blankable(300).nullable(),
})
/**
 * Who will hear an item a write told, as the write answers it: the holders of its claim
 * and its steps, and `told` when nobody will.
 */
export const toldSchema = strictObject({
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  holders: boundedList(holderField(), 101),
  told: serverText().optional(),
})
export const commentSchema = z.union([
  strictObject({
    ...commentIdentity,
    kind: z.literal('comment'),
    checklist_item_id: boundedText(UUID, 36).nullable().optional(),
    checklist_item_text: blankable(1000).nullable().optional(),
    report: z.null(),
    body: boundedText(/^[^\u{0}]{1,8000}$/u, 8000),
    at: boundedText(ISO, 96),
    reply_to: positiveInt().nullable(),
    reply_to_request: boundedText(UUID, 36).nullable(),
  }).refine(
    (comment) =>
      (comment.reply_to === null && comment.reply_to_request === null) ||
      ((comment.reply_to === null) !== (comment.reply_to_request === null) &&
        !comment.checklist_item_id),
    { message: 'a reply has one parent, no step' },
  ),
  // A report is always a root: no write takes a parent for one.
  strictObject({
    ...commentIdentity,
    kind: z.literal('report'),
    checklist_item_id: z.null().optional(),
    checklist_item_text: z.null().optional(),
    report: summarySchema,
    body: blankable(8000),
    at: boundedText(ISO, 96).nullable(),
    reply_to: z.null(),
    reply_to_request: z.null(),
  }),
])
