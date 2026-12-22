/** The latest locally reported result for a session, and the receipt for that exact turn. */
import { strictObject, z } from '@/shared/api/contract.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { eventSchema } from '@/shared/api/planningEventActions.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import { planningTargetRoute, planningTargetSchema } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const eventId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const result = strictObject({
  event_id: eventId,
  session: z.string().min(1).max(128),
  client: z.string(),
  at: z.iso.datetime({ offset: true }),
  /** The one task the turn worked on, and its title. */
  reference: z.string().nullable(),
  task: z.string().nullable(),
  /** The session's own title, and the folder that stands in for none (`conversationName`). */
  title: z.string().nullable(),
  folder: z.string(),
  /** How the agent's last message begins, in its markdown; null with no journal to read. */
  message: z.string().nullable(),
})
const list = strictObject({ items: z.array(result).max(25), has_more: z.boolean() })
const opened = strictObject({ event_id: eventId })
export type TurnResult = z.infer<typeof result>

function resultFilters(scope: QuestionScope | null) {
  const query = new URLSearchParams()
  if (scope?.space) {
    query.set('space_key', scope.space.space_key)
    query.set('data_scope_id', scope.space.data_scope_id)
    if (scope.project) query.set('project_id', scope.project)
  }
  for (const kind of scope?.kinds ?? []) query.append('task_kind', kind)
  for (const label of scope?.labels ?? []) query.append('task_label', label)
  return query
}

export async function fetchTurnResults(
  scope: QuestionScope | null,
  signal: AbortSignal,
  before?: number,
) {
  const query = resultFilters(scope)
  if (before !== undefined) query.set('before', String(before))
  const { payload, response } = await readJsonResponse(`/api/planning/turn-results?${query}`, {
    signal,
  })
  if (!response.ok)
    throw Object.assign(new Error('Could not read turn results'), {
      code: readRefusal(payload)?.error.code ?? 'request_failed',
      status: response.status,
    })
  const parsed = list.safeParse(payload)
  if (!parsed.success)
    throw Object.assign(new Error('Invalid turn result page'), { code: 'contract_invalid' })
  return parsed.data
}

export async function recordOpenedResult(row: TurnResult) {
  const { payload, response } = await readJsonResponse('/api/planning/turn-results/opened', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_id: row.event_id, session: row.session }),
  })
  if (!response.ok || opened.parse(payload).event_id !== row.event_id)
    throw new Error('Could not record the opened turn')
}

const changes = strictObject({
  items: z
    .array(
      strictObject({
        event_id: eventId,
        reference: z.string().min(1).max(18),
        at: z.iso.datetime({ offset: true }),
        action: z.enum([
          'request_created',
          'request_answered',
          'request_changed',
          'request_declined',
          'commit_attached',
        ]),
      }),
    )
    .max(25),
  cursor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  anchor: z.string().regex(/^[a-f0-9]{64}$/u),
  reset: z.boolean(),
  has_more: z.boolean(),
})

export async function fetchSpaceChanges(
  scope: QuestionScope,
  after: number | null,
  signal: AbortSignal,
  anchor?: string,
) {
  const space = scope.space
  if (!space) throw new Error('Choose a space')
  const query = resultFilters(scope)
  query.set('anchored', '1')
  if (after !== null) query.set('after', String(after))
  if (anchor) query.set('anchor', anchor)
  const { payload, response } = await readJsonResponse(`/api/planning/space-changes?${query}`, {
    signal,
  })
  if (!response.ok) throw new Error('Could not read activity')
  const page = changes.parse(payload)
  // A bad page must fail the read before a link is rendered or a cursor is saved.
  for (const { reference } of page.items)
    planningTargetSchema.parse({ reference, space_ref: space, writable: true })
  return page
}

/** Holding the card's reference in the selector keeps it from following another open card. */
export function historyEventRoute(target: PlanningTarget, id: number) {
  return { ...planningTargetRoute(target), state: { history_event: `${target.reference}:${id}` } }
}
export function historyEventId(value: unknown, reference: string): number | undefined {
  if (typeof value !== 'string' || !value.startsWith(`${reference}:`)) return undefined
  const raw = value.slice(reference.length + 1)
  const id = Number(raw)
  return /^[1-9]\d{0,15}$/u.test(raw) && Number.isSafeInteger(id) ? id : undefined
}

export async function fetchHistoryEvent(
  item: string,
  reference: string,
  id: number,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({ id: item, event_id: String(id) })
  const { payload, response } = await readJsonResponse(`/api/planning/work-item?${params}`, {
    signal,
  })
  if (response.status === 404) return null
  const result = z
    .object({
      work_item: z.object({
        reference: z.literal(reference),
        events: z.tuple([z.object({ event_id: z.number() }).passthrough()]),
      }),
    })
    .safeParse(payload)
  if (!response.ok || !result.success) throw new Error('Could not read the exact event')
  const { event_id: eventId, ...event } = result.data.work_item.events[0]
  if (eventId !== id) throw new Error('Unexpected history event')
  return eventSchema.parse(event)
}
