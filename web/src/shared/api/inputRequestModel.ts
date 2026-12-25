import { promptMessageSchema } from '@/shared/api/composedTextModel.ts'
import { boundedList, boundedText, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { ACTION_OUTCOMES, actionSchema } from '@/shared/api/inputRequestAction.ts'
import { waitReasonSchema } from '@/shared/api/liveWorkModel.ts'
import { optionActionSchema, optionResultsSchema } from '@/shared/api/optionActionModel.ts'
import { deliverySchema, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { otherSpaceSchema } from '@/shared/api/planningSpaceModel.ts'
import {
  planningCoverageSchema,
  planningSpaceRefSchema,
  planningTargetSchema,
} from '@/shared/api/planningTarget.ts'
import { serverText } from '@/shared/api/planningText.ts'
import { ISO, UUID } from '@/shared/api/platformApiGuards.ts'
import { sessionAuthorSchema } from '@/shared/api/sessionAuthorModel.ts'

const FIELD_ID = /^[a-z][a-z0-9_-]{0,63}$/u
const text = (max: number) => z.string().max(max)
const identifier = boundedText(FIELD_ID, 64)
/** Markdown: why the asker recommends an option or a verdict, read on the recommendation's mark. */
const why = z.string().min(1).max(8000).optional()
const optionSchema = strictObject({
  id: identifier,
  label: z.string().min(1).max(200),
  /** Markdown, and it may run to several paragraphs: the widget folds what would crowd the labels. */
  description: z.string().min(1).max(8000).optional(),
  recommended: z.boolean().optional(),
  /** Only on an option recommended. */
  why,
  /** The Valkama writes the owner's choice of this option carries out, on a choice field only. */
  actions: boundedList(optionActionSchema, 20).min(1).optional(),
}).refine((option) => option.why === undefined || option.recommended === true, 'Invalid why')
/** The three words a review's line is answered with; the interface names them in the person's language. */
export const VERDICTS = ['accept', 'later', 'reject'] as const
/** The most fields one question holds, and so the most keys an answer's parts can have. */
const FIELD_LIMIT = 40
const PARENT_TYPES = new Set(['verdict', 'choice', 'multi_choice'])
const fieldSchema = strictObject({
  id: identifier,
  label: z.string().min(1).max(200),
  type: z.enum(['text', 'choice', 'multi_choice', 'boolean', 'verdict']),
  required: z.boolean(),
  options: boundedList(optionSchema, 20),
  /** Markdown: what the field asks, or the point it decides. Folded as an option's is. */
  description: z.string().min(1).max(8000).optional(),
  /** The fields of one group stand together, drawn as one section under this heading. */
  group: z.string().min(1).max(200).optional(),
  /** Shown and answered only while the answer of `field` holds `option`. */
  under: strictObject({ field: identifier, option: identifier }).optional(),
  /** What a verdict's draft is filled with; a choice recommends on its options. */
  recommended: z.enum(VERDICTS).optional(),
  /** Only beside `recommended`. */
  why,
}).refine((field) => {
  const choice = field.type === 'choice' || field.type === 'multi_choice'
  return (
    (choice ? field.options.length > 0 : field.options.length === 0) &&
    (field.recommended === undefined || field.type === 'verdict') &&
    (field.why === undefined || field.recommended !== undefined) &&
    (field.type === 'choice' || field.options.every((option) => option.actions === undefined)) &&
    new Set(field.options.map((option) => option.id)).size === field.options.length
  )
}, 'Invalid field options')
type Field = z.infer<typeof fieldSchema>

/** A field under another names an earlier field of a parent's type, under nothing itself. */
function holdsParent(fields: readonly Field[], index: number) {
  const under = fields[index]?.under
  if (!under) return true
  const parent = fields.slice(0, index).find((field) => field.id === under.field)
  if (!parent || parent.under || !PARENT_TYPES.has(parent.type)) return false
  return parent.type === 'verdict'
    ? (VERDICTS as readonly string[]).includes(under.option)
    : parent.options.some((option) => option.id === under.option)
}

const answerSchema = z.union([text(8000), boundedList(text(64), 20), z.boolean()])
const answersSchema = z
  .record(identifier, answerSchema)
  .refine((answers) => Object.keys(answers).length <= FIELD_LIMIT)
/** Text per field: an own variant (up to 8000) or a field's comment (up to 2000). */
const perField = (max: number) =>
  z
    .record(identifier, z.string().min(1).max(max))
    .refine((map) => Object.keys(map).length <= FIELD_LIMIT)
const ownSchema = perField(8000)
const fieldNotesSchema = perField(2000)

/** An answer the one in force replaced, with who gave it and through what. */
const versionSchema = strictObject({
  version: positiveInt(),
  answers: answersSchema,
  own: ownSchema,
  field_notes: fieldNotesSchema,
  note: text(8000).nullable(),
  answered_by: text(200),
  by_person: z.boolean().nullable(),
  answered_at: boundedText(ISO, 96),
})

/**
 * What a question asks for beyond an answer, as the store's CHECK holds them: a review, a
 * goal's confirmation and work that came back, then the owner's part in an agent's writes —
 * a goal, a task in a goal, a cancel, a condition, the consent of the sessions a cancel
 * stops, and a finding. A strict reader refuses a purpose it does not list, and with it the
 * whole list, so the list grows with the server's in the same release.
 */
const REQUEST_PURPOSES = [
  'review',
  'confirm',
  'return',
  'goal',
  'task',
  'cancel',
  'condition',
  'consent',
  'triage',
] as const

/**
 * What the owner's answer to a question with a purpose did, on the answer's own record and
 * on no read: the category its item reached, or how the write it was asked about ended; for
 * a group of findings, the answer with the tasks it moved out of the group and the ticked
 * ones that took no part.
 */
const carriedOutSchema = z.union([
  z.enum([
    ...ACTION_OUTCOMES,
    'completed',
    'ready',
    'deferred',
    'cancelled',
    'left_for_next_session',
  ]),
  strictObject({
    answer: z.enum(['do', 'later', 'drop']),
    moved_out: boundedList(boundedText(WORK_ITEM_REFERENCE, 20)),
    skipped: boundedList(boundedText(WORK_ITEM_REFERENCE, 20)),
  }),
])

const requestSchema = strictObject({
  delivery: z.array(deliverySchema).optional(),
  request_id: boundedText(UUID, 36),
  work_item_id: boundedText(UUID, 36),
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  title: z.string().min(1).max(200),
  kind: z.enum(['question', 'decision']),
  prompt: z.string().min(1).max(8000),
  /**
   * The key and values of a prompt the service composed, which the interface says in the
   * reader's language; null on a prompt an agent wrote and on one stored before keys. A record
   * a test builds may leave it out.
   */
  prompt_message: promptMessageSchema.nullable().optional(),
  fields: boundedList(fieldSchema, FIELD_LIMIT).min(1),
  answers: answersSchema.nullable(),
  /** Own variants of fields with options; null while there is no answer. */
  own: ownSchema.nullable(),
  /** Comments on fields with options; null while there is no answer. */
  field_notes: fieldNotesSchema.nullable(),
  /** A comment on the whole question. It is part of the answer and answers no field. */
  note: text(8000).nullable(),
  /** 0 with no answer, 1 for the first, one more for each change. */
  answer_version: positiveInt(true),
  /** The replaced versions, oldest first. */
  history: boundedList(versionSchema, 49),
  status: z.enum(['pending', 'answered', 'declined', 'expired']),
  author: text(200),
  author_session: sessionAuthorSchema.nullish(),
  answer_session: sessionAuthorSchema.nullish(),
  answered_by: text(200),
  /**
   * Whether the call that closed this was this interface's own write. It is the server's
   * fact about the call and null while none has; `answered_by` is text its caller wrote.
   */
  by_person: z.boolean().nullable(),
  execution_id: text(200).nullable(),
  session_id: text(512).nullable(),
  /** The agent session asked instead of the owner; null asks the owner. */
  addressee: text(200).nullable(),
  expires_at: boundedText(ISO, 96).nullable(),
  created_at: boundedText(ISO, 96),
  resolved_at: boundedText(ISO, 96).nullable(),
  revision: positiveInt(true),
  /**
   * `item_completed` and `item_cancelled`: its item's close ended it, done or cancelled, and
   * reopening the item leaves it so. `session_gone`: the session asked ended or went quiet,
   * read while it stays so.
   */
  expired_reason: z
    .enum([
      'deadline',
      'withdrawn',
      'execution_closed',
      'item_completed',
      'item_cancelled',
      'session_gone',
    ])
    .nullable(),
  /** The comment a list stands under; null for any other question. */
  comment_id: positiveInt().nullable().optional(),
  /** What the owner's answer carries out; null for any other question. */
  purpose: z.enum(REQUEST_PURPOSES).nullable(),
  /**
   * The goal or stage whose start the item's own work waits on, itself or one over it: only
   * while one does, and only on an open question with a purpose.
   */
  waits_on: boundedText(WORK_ITEM_REFERENCE, 20).optional(),
  /** The write the question is about, which waits for the owner; only on such a question. */
  action: actionSchema.optional(),
  carried_out: carriedOutSchema.optional(),
  /** Why an answer carried nothing out, on the answer's own record only: a review question that no longer applies. */
  warnings: z.array(serverText()).optional(),
  /** The goals and stages the answer left with nothing open under them, on its own record only. */
  awaiting_confirmation: z.array(boundedText(WORK_ITEM_REFERENCE, 20)).optional(),
  /** What the answer did with the chosen options' actions, by field; only once it did. */
  option_results: optionResultsSchema.optional(),
})
  .refine(
    (request) => new Set(request.fields.map((field) => field.id)).size === request.fields.length,
    'Duplicate field IDs',
  )
  .refine(
    (request) => request.fields.every((_, index) => holdsParent(request.fields, index)),
    'Invalid field parent',
  )
  .refine(
    (request) =>
      (request.status === 'answered') === (request.answers !== null) &&
      (request.answers === null) === (request.own === null) &&
      (request.answers === null) === (request.field_notes === null) &&
      (request.answers === null) === (request.answer_version === 0),
    'Invalid answer state',
  )
  .refine(
    (request) =>
      request.history.length === Math.max(0, request.answer_version - 1) &&
      request.history.every((version, index) => version.version === index + 1),
    'Invalid answer history',
  )

const entrySchema = strictObject({ target: planningTargetSchema, request: requestSchema }).refine(
  (entry) => entry.target.reference === entry.request.reference,
  'Mismatched request target',
)

const detailSchema = strictObject({
  interface_version: z.literal('valkama-planning-requests'),
  target: planningTargetSchema,
  request: requestSchema,
}).refine(
  (entry) => entry.target.reference === entry.request.reference,
  'Mismatched request target',
)

/** An agent session that stands in the middle of a turn until a person answers it in its client. */
const waitingSessionSchema = strictObject({
  session: text(200),
  client: serverText(),
  /** What its client calls it, and the folder that stands in for none (`conversationName`). */
  title: serverText().nullable(),
  folder: serverText(),
  /** Why it waits, as the live-work frame says it. */
  reason: waitReasonSchema,
  since: boundedText(ISO, 96),
  /** The task it works on, and its title; null for a session on none. */
  reference: boundedText(WORK_ITEM_REFERENCE, 20).nullable(),
  task: serverText().nullable(),
  space_ref: planningSpaceRefSchema.nullable(),
})
export type WaitingSession = z.infer<typeof waitingSessionSchema>

/**
 * What waits for the owner in the read's scope, by the one rule the side panel, a space's card
 * and Volumes count by: `answer`, the questions and the sessions; `accept`, the results in
 * review; `count`, both. `sessions` is null when they could not be read, and the numbers are
 * then of the questions alone.
 */
const waitingSchema = strictObject({
  count: positiveInt(true),
  answer: positiveInt(true),
  accept: positiveInt(true),
  sessions: z.array(waitingSessionSchema).nullable(),
}).refine((waiting) => waiting.count === waiting.answer + waiting.accept, 'Invalid waiting count')

/**
 * A goal or stage the person holds until their word to start: `open_tasks` stand under it at any
 * depth, `since` is when it was held, and `waits_on` the nearest one over it that is held too.
 */
const startHoldSchema = strictObject({
  target: planningTargetSchema,
  request_id: boundedText(UUID, 36),
  title: z.string().min(1).max(200),
  kind: z.enum(['goal', 'stage']),
  open_tasks: positiveInt(true),
  since: boundedText(ISO, 96),
  waits_on: boundedText(WORK_ITEM_REFERENCE, 20).nullable(),
})
export type StartHold = z.infer<typeof startHoldSchema>

const listSchema = strictObject({
  interface_version: z.literal('valkama-planning-requests'),
  // One page; `fetchInputRequests` reads every page into one list.
  items: boundedList(entrySchema, 200),
  // One source per registered project, and the registry counts none.
  coverage: z.array(planningCoverageSchema),
  limit: positiveInt().max(200),
  total: positiveInt(true),
  has_more: z.boolean(),
  /**
   * One line per space read whose triage stack waits past its thresholds: no question, so
   * in no count or page. The age is the reader's to count from `oldest_at`; `space_ref` is
   * the source's, which opens that space's board.
   */
  triage_due: z.array(
    strictObject({
      space_ref: planningSpaceRefSchema,
      space: otherSpaceSchema,
      count: positiveInt(),
      oldest_at: boundedText(ISO, 96),
    }),
  ),
  /** On the reads that carry `triage_due`, the longest wait first. No question, in no count. */
  start_holds: z.array(startHoldSchema),
  /** Null on any read but the first page of what waits in a scope. */
  waiting: waitingSchema.nullable(),
})

export type InputRequestOption = z.infer<typeof optionSchema>
export type InputRequestField = z.infer<typeof fieldSchema>
export type InputAnswers = z.infer<typeof answersSchema>
export type InputRequestEntry = z.infer<typeof entrySchema>
export type InputRequestList = z.infer<typeof listSchema>

/** Whether its item's close ended the request, done or cancelled. */
export function endedByClose(request: Pick<InputRequestEntry['request'], 'expired_reason'>) {
  return request.expired_reason === 'item_completed' || request.expired_reason === 'item_cancelled'
}

export function validateInputRequestDetail(value: unknown): InputRequestEntry {
  const { target, request } = detailSchema.parse(value)
  return { target, request }
}

export function validateInputRequestList(value: unknown): InputRequestList {
  return listSchema.parse(value)
}

const executorQuestionPageSchema = strictObject({
  items: boundedList(entrySchema, 5),
  next_offset: positiveInt().nullable(),
})

export function validateExecutorQuestionPage(value: unknown) {
  return executorQuestionPageSchema.parse(value)
}
