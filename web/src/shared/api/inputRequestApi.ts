import { readCancelList } from '@/shared/api/inputRequestAction.ts'
import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import {
  validateExecutorQuestionPage,
  validateInputRequestDetail,
  validateInputRequestList,
} from '@/shared/api/inputRequestModel.ts'
import type {
  InputAnswers,
  InputRequestEntry,
  InputRequestList,
} from '@/shared/api/inputRequestModel.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import { serializePlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { validatePlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import { WEB_AUTHOR } from '@/shared/api/webAuthor.ts'

export class InputRequestError extends Error {
  readonly detail: string
  readonly code: string
  /** The server's bracketed word on why, such as `item_closed`; empty when it gave none. */
  readonly reason: string
  readonly status: number
  /** What an answer that cancels work would close, handed back to be confirmed by its token. */
  readonly cancelList: CancelList | null

  constructor(
    code: string,
    status: number,
    {
      reason = '',
      cancelList = null,
      detail = '',
    }: { cancelList?: CancelList | null; detail?: string; reason?: string } = {},
  ) {
    super(code)
    this.name = 'InputRequestError'
    this.detail = detail
    this.code = code
    this.reason = reason
    this.status = status
    this.cancelList = cancelList
  }
}

/** The server's words for a refused write, or null where it gave none. */
export const inputRequestRefusal = (error: unknown): string | null =>
  error instanceof InputRequestError ? error.detail || null : null

/** The question a read named is not in Valkama any more. */
export const isGone = (error: unknown) => error instanceof InputRequestError && error.status === 404

async function request(url: string, init?: RequestInit): Promise<unknown> {
  const { response, payload } = await readJsonResponse(url, init)
  if (!response.ok) {
    const refusal = readRefusal(payload)
    const listed = readCancelList(payload)
    throw new InputRequestError(
      refusal?.error.code ?? (listed ? 'cancel_list' : 'request_failed'),
      response.status,
      {
        reason: /^\[([a-z_]+)\]/u.exec(refusal?.error.message ?? '')?.[1],
        cancelList: listed,
        detail: refusal?.error.message,
      },
    )
  }
  return payload
}

/**
 * What the questions section is narrowed to: a space read as its board holds it — its cards and
 * other spaces' cards that name one of its projects — or every space, the one project the space
 * is narrowed to, if any, and the Volumes page's filter of tasks. It holds what the page's
 * «Waiting for me» counts for the same scope and filter.
 */
export interface QuestionScope {
  /** Kinds of task whose questions are kept, by the Volumes filter's rule; empty for any. */
  kinds: readonly string[]
  /** Labels a task carries, every one of them, for its questions to be kept; empty for any. */
  labels: readonly string[]
  /** A project's id, which keeps the cards that name it; null for the whole space. */
  project: string | null
  /** The space whose board's questions are kept; null for every space's. */
  space: PlanningSpaceRef | null
  /** Directory counts belong to the owning space even when a project is shared. */
  ownQuestionsOnly?: boolean
}

/** The most questions one page of the server's list holds. */
const PAGE = 200

const entryIdentity = (entry: InputRequestEntry) =>
  `${entry.target.space_ref.data_scope_id}/${entry.request.request_id}`

/** The read's narrowing to a scope of the section, as the query's own words. */
function scopeQuery(scope: QuestionScope | null | undefined): string[][] {
  const space = scope?.space ? validatePlanningSpaceRef(scope.space) : undefined
  return [
    ...Object.entries({
      ...(space ? { ...space, ...(scope?.ownQuestionsOnly ? {} : { other_spaces: 'true' }) } : {}),
      ...(space && scope?.project ? { project_id: scope.project } : {}),
    }),
    ...(scope?.kinds ?? []).map((kind) => ['task_kind', kind]),
    ...(scope?.labels ?? []).map((label) => ['task_label', label]),
  ]
}

/**
 * Every question the read names, page after page while the server says more follow.
 *
 * Start again once if the pages disagree. A second change leaves `has_more` true,
 * so the list says it is incomplete. Only the first page carries triage reminders and
 * what waits for the person's word to start.
 */
export async function fetchInputRequests(
  options: {
    /** With `status` answered: only the answers in force given after this moment. */
    answeredAfter?: string
    /**
     * A space as its board holds it, and its project: `other_spaces` and `project_id`; the
     * filter of tasks, of a space or of every space: `task_kind` and `task_label`.
     */
    scope?: QuestionScope
    signal?: AbortSignal
    status?: InputRequestEntry['request']['status'] | 'all'
    target?: PlanningTarget
  } = {},
): Promise<InputRequestList> {
  const { target, signal } = options
  const scope = target ? undefined : options.scope
  const status = options.status ?? 'pending'
  const query = [
    ...Object.entries({
      scope_kind: target || scope?.space ? 'space' : 'global',
      ...(status === 'all' ? {} : { status }),
      ...(options.answeredAfter ? { answered_after: options.answeredAfter } : {}),
      limit: String(PAGE),
      ...(target ? { ...serializePlanningTarget(target), reference: target.reference } : {}),
    }),
    ...scopeQuery(scope),
  ]
  const read = async (offset: number) => {
    signal?.throwIfAborted()
    const parameters = new URLSearchParams([
      ...query,
      ...(offset ? [['offset', String(offset)]] : []),
    ])
    return validateInputRequestList(
      await request(`/api/modules/planning/requests?${parameters}`, { signal }),
    )
  }
  const result = await readPages(read)
  return result.has_more ? readPages(read) : result
}

/** How many of the owner's answers one press brings. */
const DECIDED_PAGE = 20

/**
 * One page of what the owner answered in a scope, the newest answer first: every answer, or
 * those that hold all the words, in the answer in force or in one it replaced.
 */
export async function fetchDecidedRequests(options: {
  offset: number
  scope: QuestionScope | null
  signal: AbortSignal
  words: string
}): Promise<InputRequestList> {
  const { offset, scope, signal, words } = options
  const parameters = new URLSearchParams([
    ['scope_kind', scope?.space ? 'space' : 'global'],
    ['status', 'answered'],
    ['decided', 'true'],
    ['limit', String(DECIDED_PAGE)],
    ...(words ? [['decision', words]] : []),
    ...(offset ? [['offset', String(offset)]] : []),
    ...scopeQuery(scope),
  ])
  return validateInputRequestList(
    await request(`/api/modules/planning/requests?${parameters}`, { signal }),
  )
}

type Source = InputRequestList['coverage'][number]
const sourceKey = ({ space_ref }: Source) => `${space_ref.data_scope_id}/${space_ref.space_key}`

/** Keep every unavailable source, including one a later page stopped naming. */
function sameSources(sources: Map<string, Source>, page: InputRequestList) {
  let matches = sources.size === page.coverage.length
  const keys = new Set<string>()
  for (const source of page.coverage) {
    const key = sourceKey(source)
    const previous = sources.get(key)
    if (keys.has(key) || previous?.status !== source.status) matches = false
    keys.add(key)
    if (!previous || source.status === 'unavailable') sources.set(key, source)
  }
  return matches
}

/**
 * Offsets are positions, not a snapshot. A deletion can skip a question without
 * repeating a single id, and an insertion can repeat one without changing the total.
 * On a contradiction keep only the pages that agreed, including their first triage line.
 */
async function readPages(read: (offset: number) => Promise<InputRequestList>) {
  const first = await read(0)
  const sources = new Map(first.coverage.map((source) => [sourceKey(source), source]))
  const items: InputRequestEntry[] = []
  const seen = new Set<string>()
  let page = first
  for (;;) {
    const end = items.length + page.items.length
    for (const entry of page.items) seen.add(entryIdentity(entry))
    if (
      !sameSources(sources, page) ||
      page.total !== first.total ||
      end !== Math.min(items.length + page.limit, first.total) ||
      seen.size !== end ||
      page.has_more !== end < first.total
    ) {
      return { ...first, items, coverage: [...sources.values()], has_more: true }
    }
    items.push(...page.items)
    if (!page.has_more) return { ...first, items, has_more: false }
    page = await read(end)
  }
}

export async function fetchInputRequest(
  target: PlanningTarget,
  id: string,
  signal?: AbortSignal,
): Promise<InputRequestEntry> {
  const parameters = new URLSearchParams({
    scope_kind: 'space',
    ...serializePlanningTarget(target),
    id,
  })
  return validateInputRequestDetail(
    await request(`/api/modules/planning/request?${parameters}`, { signal }),
  )
}

const EXECUTOR_QUESTIONS = '/api/modules/planning/request/to-executor'

/** Sent by the owner from this card only. */
export async function fetchExecutorQuestions(
  target: PlanningTarget,
  offset: number,
  signal: AbortSignal,
) {
  const parameters = new URLSearchParams({
    scope_kind: 'space',
    ...serializePlanningTarget(target),
    reference: target.reference,
    offset: String(offset),
  })
  return validateExecutorQuestionPage(
    await request(`${EXECUTOR_QUESTIONS}?${parameters}`, { signal }),
  )
}

export interface ExecutorQuestion {
  expected_revision: number
  id: string
  prompt: string
  request_id: string
  session: string
}

/** Keep the same request ID when it is uncertain whether the server accepted a send. */
export async function sendExecutorQuestion(target: PlanningTarget, question: ExecutorQuestion) {
  return validateInputRequestDetail(
    await request(EXECUTOR_QUESTIONS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ ...serializePlanningTarget(target), ...question }),
    }),
  )
}

/** The parts of an answer besides the chosen values; each is left out when empty. */
interface AnswerExtras {
  /** Comments on fields with options, by field id. */
  field_notes?: Record<string, string>
  /** A comment on the whole question; it answers no field. */
  note?: string
  /** Own variants of fields with options, by field id. */
  own?: Record<string, string>
}

type AnswerBody = AnswerExtras & { answers?: InputAnswers }

function written(map: Record<string, string> | undefined): Record<string, string> | undefined {
  if (map === undefined) return undefined
  const kept = Object.entries(map)
    .map(([field, value]) => [field, value.trim()] as const)
    .filter(([, value]) => value !== '')
  return kept.length ? Object.fromEntries(kept) : undefined
}

function answerBody(answers: InputAnswers, extras: AnswerExtras): AnswerBody {
  const note = extras.note?.trim()
  const own = written(extras.own)
  const fieldNotes = written(extras.field_notes)
  return {
    answers,
    ...(own ? { own } : {}),
    ...(fieldNotes ? { field_notes: fieldNotes } : {}),
    ...(note ? { note } : {}),
  }
}

async function resolve(
  entry: InputRequestEntry,
  action: 'answer' | 'change' | 'decline',
  answer: AnswerBody = {},
): Promise<InputRequestEntry> {
  const payload = await request(`/api/modules/planning/request/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      ...serializePlanningTarget(entry.target),
      id: entry.request.request_id,
      expected_revision: entry.request.revision,
      author: WEB_AUTHOR,
      ...answer,
    }),
  })
  return validateInputRequestDetail(payload)
}

/**
 * Answer a pending question. A required field is answered by a value or an own
 * variant; the note is a comment on the whole question and stands in for none.
 */
export function answerInputRequest(
  entry: InputRequestEntry,
  answers: InputAnswers,
  note = '',
  extras: Omit<AnswerExtras, 'note'> = {},
): Promise<InputRequestEntry> {
  return resolve(entry, 'answer', answerBody(answers, { ...extras, note }))
}

/**
 * Replace the answer in force while the item is open. The request's revision
 * guards it, and an answer equal to the one in force is refused as unchanged.
 */
export function changeInputRequestAnswer(
  entry: InputRequestEntry,
  answers: InputAnswers,
  extras: AnswerExtras = {},
): Promise<InputRequestEntry> {
  return resolve(entry, 'change', answerBody(answers, extras))
}

export function declineInputRequest(entry: InputRequestEntry): Promise<InputRequestEntry> {
  return resolve(entry, 'decline')
}
