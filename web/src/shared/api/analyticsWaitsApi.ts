/** Read the scope's state totals and ranked waiting times from the Analytics API. */
import { TIMELINE_SCOPES } from '@/shared/api/analyticsAddress.ts'
import type { TimelineSelection } from '@/shared/api/analyticsAddress.ts'
import { appendUsageFilters, groupValueSchema } from '@/shared/api/analyticsApi.ts'
import type { UsageFilters } from '@/shared/api/analyticsApi.ts'
import { timelineStateTotals } from '@/shared/api/analyticsTimelineApi.ts'
import { parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { invalid } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

export const WAIT_GROUPS = ['work', 'state', 'tool', 'class', 'program', 'hook'] as const
export type WaitGroup = (typeof WAIT_GROUPS)[number]

const count = z.number().int().nonnegative()
const duration = z.number().nonnegative()
const measured = duration.nullable()
const moment = z.iso.datetime()
const id = z.string()
const example = strictObject({
  agent_id: id.nullable(),
  at: moment,
  call_id: id.nullable(),
  held: duration,
  ran: measured,
  session_id: id,
  /** What the wait was, in a grouping by work alone. */
  state: z.string().nullable(),
  work_item_id: id.nullable(),
})
const group = strictObject({
  count,
  group: z.string(),
  held: measured,
  held_background: measured,
  holding_measured: count,
  longest: z.array(example),
  median: measured,
  p90: measured,
  /** How long the agent stood until a person answered it, and until one wrote after its turn. */
  person: strictObject({ answer: duration, message: duration }).nullable(),
  ran: measured,
  /** The task and the session the waits stood in, in a grouping by work alone. */
  subject: strictObject({ executor: groupValueSchema, work_item: groupValueSchema }).nullable(),
})
const waits = strictObject({
  by: z.enum(WAIT_GROUPS),
  coverage: strictObject({ current: count, total: count }),
  from: moment,
  groups: z.array(group),
  scope: z.enum(['all', ...TIMELINE_SCOPES]),
  seconds_by_state: timelineStateTotals,
  to: moment,
})
const answer = strictObject({ interface_version: z.literal('valkama-analytics-api'), waits })

export type WaitReport = z.infer<typeof waits>
export type WaitExample = z.infer<typeof example>

export function validateWaitsAnswer(payload: unknown): WaitReport {
  return parseContract(answer, payload, 'analytics.waits', invalid).waits
}

interface WaitQuery {
  by: WaitGroup
  filters: UsageFilters
  from: string
  to: string
  utcOffset: number
  selection?: TimelineSelection
  space?: string | null
}

export async function fetchWaits(query: WaitQuery, signal?: AbortSignal): Promise<WaitReport> {
  const path = '/api/analytics/waits'
  const parameters = new URLSearchParams({
    by: query.by,
    from: query.from,
    to: query.to,
    utc_offset: String(query.utcOffset),
  })
  if (query.space) parameters.set('space', query.space)
  if (query.selection) {
    parameters.set('scope', query.selection.scope)
    parameters.set('id', query.selection.references.join(','))
  }
  appendUsageFilters(parameters, query.filters)
  const { response, payload } = await readJsonResponse(`${path}?${parameters}`, { signal })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return validateWaitsAnswer(payload)
}
