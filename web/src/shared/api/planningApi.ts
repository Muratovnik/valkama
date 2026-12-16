/**
 * HTTP ownership for the neutral Planning boundary.
 *
 * One function per operation, each validating what came back before a view sees
 * it. Two answers are not failures and are typed as such: a store whose cutover
 * has not run yet reports that, and a refused write carries the guard that
 * refused it, so a view can say which rather than showing a stack.
 */

import { validateCommentResolved, validateCommentWritten } from '@/shared/api/commentWriteModel.ts'
import type {
  CommentResolved,
  CommentWritten,
  NewComment,
  NewReply,
} from '@/shared/api/commentWriteModel.ts'
import { z } from '@/shared/api/contract.ts'
import { readCancelList } from '@/shared/api/inputRequestAction.ts'
import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import { validateLiveFrame } from '@/shared/api/liveFrameModel.ts'
import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import {
  validateLinkReceipt,
  validateMovedItem,
  validateReadModel,
  validateWorkItemRecord,
} from '@/shared/api/planningModel.ts'
import type { MovedItem, PlanningReadModel, SetLink, WorkItem } from '@/shared/api/planningModel.ts'
import { readPending, readRefusal } from '@/shared/api/planningRefusal.ts'
import { fetchPlanningWorkItem } from '@/shared/api/platformPlanningApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import type { JsonRequestInit } from '@/shared/api/readJsonResponse.ts'
import { WEB_AUTHOR } from '@/shared/api/webAuthor.ts'

/** Planning is unavailable until the store is carried forward: the notice names the command. */
export class CutoverPendingError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'CutoverPendingError'
  }
}

/** A guard said no, and named itself. */
class PlanningRefusedError extends Error {
  readonly code: string
  readonly status: number
  readonly expected?: number
  readonly actual?: number

  constructor(
    code: string,
    message: string,
    status: number,
    revisions?: { actual?: number; expected?: number },
  ) {
    super(message)
    this.name = 'PlanningRefusedError'
    this.code = code
    this.status = status
    this.expected = revisions?.expected
    this.actual = revisions?.actual
  }
}

/**
 * A cancel of a goal or stage with open work under it, refused until the list of what it closes is
 * confirmed: the list as it stands now, whose token the same move sends back to confirm it.
 */
export class CancelListError extends Error {
  readonly list: CancelList

  constructor(list: CancelList) {
    super('cancel_list')
    this.name = 'CancelListError'
    this.list = list
  }
}

/** What a refused write said, in the server's own words, and which guards refused it. */
export interface PlanningRefusal {
  code: string
  /** The guards a workflow refusal names, in order: `[summary] …; [checklist] …`. */
  guards: string[]
  /** The server's reason, worded for whoever has to act on it. */
  message: string
  status: number
}

const GUARD_NAME = /\[([a-z][a-z0-9_-]{0,31})\]/gu

/**
 * The refusal a write ended in, or null for anything else.
 *
 * A guard refusal is an answer, not a crash, and its message is the part that
 * says what to do next. Reading it through the generic failure path kept only
 * the code, which is how "has no closing summary; record what was done" became
 * "the request failed (workflow_guard)".
 */
export function planningRefusal(error: unknown): PlanningRefusal | null {
  if (!(error instanceof PlanningRefusedError)) return null
  return {
    code: error.code,
    message: error.message,
    status: error.status,
    guards: [...error.message.matchAll(GUARD_NAME)].map((match) => match[1]),
  }
}

const isErrorEnvelope = (payload: unknown) =>
  typeof payload === 'object' && payload !== null && 'error' in payload

/** A call of the planning boundary, refused as `write` is; for a write that sends no author. */
export async function request(input: string, init?: JsonRequestInit): Promise<unknown> {
  const { response, payload } = await readJsonResponse(input, init)
  if (response.ok) return payload
  const pending = readPending(payload)
  if (pending !== null) throw new CutoverPendingError(pending.state.reason)
  const list = readCancelList(payload)
  if (list !== null) throw new CancelListError(list)
  const refusal = readRefusal(payload)
  if (refusal !== null) {
    if (refusal.error.code === 'cutover_pending')
      throw new CutoverPendingError(refusal.error.message)
    throw new PlanningRefusedError(
      refusal.error.code,
      refusal.error.message,
      response.status,
      refusal.error,
    )
  }
  // No envelope to read, so the status is the whole answer. It is not a refusal:
  // the failure path names the cause from the status, and never a raw code. An error
  // envelope this build cannot read is the server's answer in a shape the build does
  // not know, which a restart or an update cures, and the failure says so.
  throw Object.assign(new Error(`HTTP ${response.status}`), {
    status: response.status,
    ...(isErrorEnvelope(payload) ? { code: 'contract_invalid' } : {}),
  })
}

function query(parameters: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(parameters))
    if (value !== undefined && value !== '') search.set(name, String(value))
  const text = search.toString()
  return text ? `?${text}` : ''
}

type WriteBody = Record<string, unknown>
type WriteOptions = Pick<JsonRequestInit, 'boundedWrite'>

/** Every write names the client's author unless the caller names another one. */
export async function write(path: string, body: WriteBody, options?: WriteOptions) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ author: WEB_AUTHOR, ...body }),
    boundedWrite: options?.boundedWrite,
  })
}

/** A receipt check has no top-level title, comment text or target, so even a
 * server predating the check cannot mistake the request for a new write. */
function submitIntent(path: string, body: WriteBody, check?: 'check') {
  const payload = check ? { check_intent: { author: WEB_AUTHOR, ...body } } : body
  return write(path, payload, check || 'intent_id' in body ? { boundedWrite: true } : undefined)
}

// -- reads -------------------------------------------------------------------

/**
 * A space read exactly, by its store and key, and narrowed to one project when `project`
 * names one: the space's own, or another space's that items of this space name.
 */
export type PlanningSpaceTarget = { project?: string } & PlanningSpaceRef

/** One space's whole read model. */
export async function fetchPlanning(target: PlanningSpaceTarget): Promise<PlanningReadModel> {
  return validateReadModel(await request(`/api/planning${query({ ...target })}`))
}

export type PlanningConnectionState = 'connecting' | 'live' | 'reconnecting'

/** A frame of `event: live`, or the reason it is not one. */
function readLiveFrame(event: MessageEvent<string>): LiveFrame {
  return validateLiveFrame(JSON.parse(event.data) as unknown)
}

/**
 * The space's stream. Beside the space's model it carries the live-work frame, which
 * is the whole store's and not the space's: a frame that does not read is dropped
 * alone and said through `invalid`, and the space goes on arriving.
 *
 * `since` is the revision of the model the page has just read. The stream then sends
 * no first frame that would repeat it, only `current` in its place, which says the
 * stream is open as a frame would. A change that landed after that read still comes.
 *
 * Both streams are a bare `EventSource`, not VueUse's `useEventSource`, because that one
 * hands frames over as refs holding the latest `event` and `data`: a frame equal to the one
 * before it, such as an `agents` signal or the model resent after a reconnect, changes
 * neither ref and reaches no watcher, and a watcher sees one value for frames that land
 * before it runs. Here every frame reaches its listener, in the order it arrived. Its
 * `status` also turns `CLOSED` on every error, while the browser is still reconnecting.
 */
export function subscribePlanning(
  target: PlanningSpaceTarget,
  callbacks: {
    /** Something was recorded about an agent, which no frame of the model says. */
    agents?: () => void
    connection: (state: PlanningConnectionState) => void
    invalid?: (error: unknown) => void
    /** Where work is going on now, across the primary store. */
    live?: (frame: LiveFrame) => void
    snapshot: (model: PlanningReadModel) => void
  },
  since?: string,
): () => void {
  callbacks.connection('connecting')
  const source = new EventSource(
    `/api/events${query({ view: 'planning', ...target, since, turns: '1' })}`,
  )
  let closed = false
  const firstSnapshotDeadline = setTimeout(() => {
    if (!closed) callbacks.connection('reconnecting')
  }, 15_000)
  function close() {
    if (closed) return
    closed = true
    clearTimeout(firstSnapshotDeadline)
    source.removeEventListener('message', onMessage)
    source.removeEventListener('current', onCurrent)
    source.removeEventListener('agents', onAgents)
    source.removeEventListener('live', onLive)
    source.removeEventListener('error', onError)
    source.close()
  }
  function onLive(event: MessageEvent<string>) {
    if (closed) return
    try {
      callbacks.live?.(readLiveFrame(event))
    } catch (error) {
      callbacks.invalid?.(error)
    }
  }
  function onMessage(event: MessageEvent<string>) {
    if (closed) return
    try {
      const model = validateReadModel(JSON.parse(event.data) as unknown)
      if (model.planning_space?.key !== target.space_key)
        throw new Error('Planning stream returned a different space')
      clearTimeout(firstSnapshotDeadline)
      callbacks.snapshot(model)
      callbacks.connection('live')
    } catch (error) {
      close()
      callbacks.connection('reconnecting')
      callbacks.invalid?.(error)
    }
  }
  /** The model the page read is the one the stream would have sent. */
  function onCurrent() {
    if (closed) return
    clearTimeout(firstSnapshotDeadline)
    callbacks.connection('live')
  }
  function onAgents() {
    if (!closed) callbacks.agents?.()
  }
  function onError() {
    clearTimeout(firstSnapshotDeadline)
    if (!closed) callbacks.connection('reconnecting')
  }
  source.addEventListener('message', onMessage)
  source.addEventListener('current', onCurrent)
  source.addEventListener('agents', onAgents)
  source.addEventListener('live', onLive)
  source.addEventListener('error', onError)
  return close
}

/**
 * The live-work frame alone, for a page with no space stream: a tab holds one stream,
 * so the shell opens this only while no space's stream is open, and at its start until
 * a space's stream has delivered its own frame. It is the whole of what this stream
 * says, so a frame that does not read closes it as a bad model closes a space's
 * stream, and the connection says it is reconnecting.
 */
export function subscribeLive(callbacks: {
  connection: (state: PlanningConnectionState) => void
  frame: (frame: LiveFrame) => void
  invalid?: (error: unknown) => void
}): () => void {
  callbacks.connection('connecting')
  const source = new EventSource(`/api/events${query({ view: 'live', turns: '1' })}`)
  let closed = false
  function close() {
    if (closed) return
    closed = true
    source.removeEventListener('live', onLive)
    source.removeEventListener('error', onError)
    source.close()
  }
  function onLive(event: MessageEvent<string>) {
    if (closed) return
    try {
      callbacks.frame(readLiveFrame(event))
      callbacks.connection('live')
    } catch (error) {
      close()
      callbacks.connection('reconnecting')
      callbacks.invalid?.(error)
    }
  }
  function onError() {
    if (!closed) callbacks.connection('reconnecting')
  }
  source.addEventListener('live', onLive)
  source.addEventListener('error', onError)
  return close
}

export async function fetchWorkItem(reference: string, space: PlanningSpaceRef): Promise<WorkItem> {
  const payload = await fetchPlanningWorkItem({ reference, space_ref: space })
  if (payload.state.status !== 'ready')
    throw new PlanningRefusedError('unavailable', 'Exact work item is unavailable', 409)
  return payload.state.payload.work_item
}

// -- writes ------------------------------------------------------------------

const markReceipt = z.object({
  work_item_id: z.string(),
  applied: z.object({ triage_seen: z.object({ seen_at: z.iso.datetime({ offset: true }) }) }),
})

/** A revision-bound review of one card. Advance only after the store confirms its mark. */
export async function markTriageReviewed(id: string, revision: number): Promise<void> {
  const answer = await write('/api/planning/work-item/apply', {
    id,
    expected_revision: revision,
    triage_seen: true,
  })
  const receipt = markReceipt.safeParse(answer)
  if (!receipt.success || receipt.data.work_item_id !== id)
    throw Object.assign(new Error('Invalid triage receipt'), { code: 'contract_invalid' })
}

export type CreateWorkItem = {
  space: string
  title: string
  author?: string
  description?: string
  intent_id?: string
  kind?: string
  labels?: string[]
  parent?: string
  priority?: string
  /** The projects a task changes; none reads the space's default. A goal or stage names none. */
  projects?: string[]
  source?: string
  state?: string
}

export async function createWorkItem(input: CreateWorkItem, check?: 'check'): Promise<WorkItem> {
  return validateWorkItemRecord(await submitIntent('/api/planning/work-items', { ...input }, check))
}

/** Move an item to a state; where it stands there the server's order of work says. */
export async function transitionWorkItem(input: {
  id: string
  state: string
  author?: string
  expected_refusal?: string
  expected_revision?: number
  force?: boolean
  reason?: string
  to_check?: string
}): Promise<MovedItem> {
  return validateMovedItem(await write('/api/planning/work-item/transition', { ...input }))
}

/** What a write to one item names: the item, who writes, and the revision it was read at. */
type ItemWrite = { id: string; author?: string; expected_revision?: number; force?: boolean }

export async function claimWorkItem(input: ItemWrite & { release?: boolean }): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/claim', { ...input }))
}

export async function tickChecklistStep(input: {
  id: string
  item_id: string
  author?: string
  done?: boolean
  expected_revision?: number
  force?: boolean
}): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/checklist/tick', { ...input }))
}

/**
 * Set an item's steps. A step it has goes back by its `id` and keeps its claim and tick; a
 * plain text is a new step. A step left out is dropped, so adding is the old list and more.
 */
export async function setWorkItemChecklist(input: {
  expected_revision: number
  id: string
  items: readonly ({ id: string; text: string } | string)[]
  author?: string
}): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/checklist', { ...input }))
}

export async function linkWorkItems(input: SetLink): Promise<void> {
  const receipt = await write('/api/planning/work-item/link', { ...input }, { boundedWrite: true })
  validateLinkReceipt(receipt, input)
}

/**
 * Point this item at something outside Planning: a session, a memory record, a
 * URL. The pointer is Valkama's own act — the provider is not asked
 * to store anything, which is why a read-only knowledge source can still be
 * attached to a work item.
 */
export async function attachWorkItemRef(input: {
  id: string
  kind: 'memory' | 'session' | 'url'
  value: string
  author?: string
  label?: string
}): Promise<void> {
  await write('/api/planning/work-item/ref', { ...input })
}

export async function commentWorkItem(input: NewComment, check?: 'check'): Promise<void> {
  validateCommentWritten(await submitIntent('/api/planning/work-item/comment', { ...input }, check))
}

/**
 * Reply in a thread. A reply to a reply lands under that reply's root, and the
 * answer names the root it landed under.
 */
export async function replyInThread(input: NewReply, check?: 'check'): Promise<CommentWritten> {
  return validateCommentWritten(
    await submitIntent('/api/planning/work-item/comment', { ...input }, check),
  )
}

/**
 * Mark a root resolved with a one-line decision, which may be blank, or remove
 * the mark with `reopen`. The mark is not a field of the item, so no revision
 * guards it.
 */
export async function resolveThread(
  input: { comment_id: number; id: string; author?: string } & (
    { reopen: true } | { resolution: string }
  ),
  options?: WriteOptions,
): Promise<CommentResolved> {
  return validateCommentResolved(
    await write('/api/planning/work-item/comment/resolve', { ...input }, options),
  )
}

export async function updateWorkItemDescription(input: {
  description: string
  expected_revision: number
  id: string
  author?: string
  /** The other items the description tells, by reference; a number in it tells nobody. */
  mentions?: string[]
}): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/update', { ...input }))
}

/**
 * The facts a card can change: its title, parent, priority or whole list of labels. The labels
 * go with the revision they were read at, so one attached elsewhere in between is not lost.
 */
export async function updateWorkItemFacts(input: {
  id: string
  expected_revision?: number
  labels?: readonly string[]
  parent?: string
  priority?: string
  title?: string
}): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/update', { ...input }))
}

/** A previewed field edit must not cause a workflow transition when a label rule fires. */
export async function updateReviewedField(
  id: string,
  revision: number,
  field: 'priority' | 'add_label' | 'remove_label',
  value: string,
): Promise<WorkItem> {
  const item = validateWorkItemRecord(
    await write('/api/planning/work-item/reviewed-field', {
      id,
      expected_revision: revision,
      [field]: value,
    }),
  )
  if (item.work_item_id !== id) throw new Error('Unexpected edited work item')
  return item
}

export async function publishWorkItemReport(input: {
  id: string
  make_current: boolean
  report: { done: string; next: string; friction?: string; why?: string }
  author?: string
  expected_revision?: number
  /** The other items the report tells, by reference; a number in it tells nobody. */
  mentions?: string[]
}): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/report', { ...input }))
}

export async function selectWorkItemSummary(input: {
  comment_id: number
  expected_revision: number
  id: string
  author?: string
}): Promise<WorkItem> {
  return validateWorkItemRecord(await write('/api/planning/work-item/summary/select', { ...input }))
}

/**
 * Pin an item to the side panel, or remove its pin. A pin is the person's own list,
 * not a change to the item, so it names no author and no revision; the answer is the
 * live-work frame as it now stands.
 */
export async function pinWorkItem(input: { id: string; pinned: boolean }): Promise<LiveFrame> {
  return validateLiveFrame(
    await request('/api/planning/work-item/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: input.id, pinned: input.pinned, turns: true }),
    }),
  )
}
