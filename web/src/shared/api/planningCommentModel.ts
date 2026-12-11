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

/**
 * A root's resolved mark: who set it, when, and the one-line decision, which may
 * be blank. `by_person` is the server's fact about the call, as on a comment.
 */
export const resolutionSchema = strictObject({
  at: boundedText(ISO, 96),
  by: actor(),
  by_person: z.boolean().nullable(),
  text: blankable(280).refine((value) => !/[\r\n]/u.test(value), { message: 'expected one line' }),
})

export const deliverySchema = strictObject({
  state: z.enum(['queue_failed', 'queue_uncertain', 'queued', 'hook_excerpt', 'hook_output']),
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
 * call. A root has neither parent; a reply has one and never a mark.
 */
const commentIdentity = {
  author_session: sessionAuthorSchema.nullish(),
  delivery: z.array(deliverySchema).optional(),
  id: positiveInt(),
  author: actor(),
  by_person: z.boolean().nullable(),
  resolution: resolutionSchema.nullable(),
  /** The other items the comment told, by reference; a number in its text tells nobody. */
  mentions: boundedList(boundedText(WORK_ITEM_REFERENCE, 20), 20).optional(),
  /** Present only on a comment that waits for a reply, with whether another session or a person gave one. */
  awaits_reply: z.literal(true).optional(),
  answered: z.boolean().optional(),
}

/**
 * A text on another item that told this one: `in` a comment, a report, the summary or
 * the description, the first three by `comment_id`. `from` is the item the words stand
 * on now and `quote` what they said; both are null once that item is deleted.
 */
export const mentionRecordSchema = strictObject({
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
        !comment.checklist_item_id &&
        comment.resolution === null),
    { message: 'a reply has one parent, no step and no mark' },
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
