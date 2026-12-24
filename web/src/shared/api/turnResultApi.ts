/** The latest locally reported result for a session, and the receipt for that exact turn. */
import { boundedText, strictObject, z } from '@/shared/api/contract.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { eventSchema } from '@/shared/api/planningEventActions.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const eventId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const result = strictObject({
  event_id: eventId,
  session: z.string().min(1).max(128),
  client: z.string(),
  at: z.iso.datetime({ offset: true }),
  /** The task the turn worked on most, else the one its session holds, and its title. */
  reference: z.string().nullable(),
  task: z.string().nullable(),
  /** How many more tasks the turn wrote to or its session holds. */
  more_tasks: z.number().int().nonnegative(),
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

async function postOpened(body: { session: string } & ({ event_id: number } | { until: string })) {
  const { payload, response } = await readJsonResponse('/api/planning/turn-results/opened', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error('Could not record the opened turn')
  return opened.parse(payload).event_id
}

export async function recordOpenedResult({ event_id, session }: TurnResult) {
  if ((await postOpened({ event_id, session })) !== event_id)
    throw new Error('Could not record the opened turn')
}

/** Keeps that a conversation was in sight up to a moment: the turn that had ended is no news. */
export async function recordSeenConversation(session: string, until: string) {
  await postOpened({ session, until })
}

const changes = strictObject({
  items: z
    .array(
      strictObject({
        event_id: eventId,
        // A bad page must fail the read before a link is rendered or a cursor is saved.
        reference: boundedText(WORK_ITEM_REFERENCE, 20),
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

/** The changes after a position, of one space or of every one; with no position, of the last day. */
export async function fetchSpaceChanges(
  scope: QuestionScope | null,
  after: number | null,
  signal: AbortSignal,
  anchor?: string,
) {
  const query = resultFilters(scope)
  query.set('anchored', '1')
  if (after === null) query.set('recent', '1')
  else query.set('after', String(after))
  if (anchor) query.set('anchor', anchor)
  const { payload, response } = await readJsonResponse(`/api/planning/space-changes?${query}`, {
    signal,
  })
  if (!response.ok) throw new Error('Could not read activity')
  const page = changes.parse(payload)
  // A card of another space than the one asked for would be linked and counted under this one.
  const key = scope?.space?.space_key
  if (key && page.items.some(({ reference }) => !reference.startsWith(`${key}-`)))
    throw new Error('Unexpected space in the activity')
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
