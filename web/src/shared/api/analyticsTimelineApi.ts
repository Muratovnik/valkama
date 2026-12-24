/** The checked response from Analytics' stored timeline read. */
import { TIMELINE_SCOPES } from '@/shared/api/analyticsAddress.ts'
import type { TimelineSelection } from '@/shared/api/analyticsAddress.ts'
import { parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import { invalid } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import type { TimelineState } from '@/shared/ui/timelineGeometry.ts'

const clockStates = [
  'model',
  'tool',
  'hook',
  'compaction',
  'background',
  'human.prompt',
  'human.question',
  'human.permission',
  'human.notice',
  'human.parent',
  'subagent',
  'external',
  'gap',
] as const satisfies readonly TimelineState[]
const text = z.string()
const count = z.number().int().nonnegative()
const seconds = z.number().nonnegative()
const moment = z.iso.datetime()
const optionalText = text.nullable()
export const timelineStateTotals = z.partialRecord(z.enum(clockStates), seconds)
const interval = { start: z.number(), end: z.number() }
const segment = strictObject({
  ...interval,
  state: z.enum(clockStates),
  seconds,
  seconds_by_state: timelineStateTotals.optional(),
  work_item_id: optionalText,
  provisional: z.boolean(),
  outside_claim: z.boolean(),
})
const call = strictObject({
  ...interval,
  id: text,
  end: interval.end.nullable(),
  call_id: optionalText,
  kind: z.enum(['call', 'hook']),
  tool: optionalText,
  command_class: optionalText,
  program: optionalText,
  matcher: optionalText,
  held: seconds,
  held_background: seconds,
  ran: seconds.nullable(),
  hook_before_ms: seconds,
  hook_after_ms: seconds,
  work_item_id: optionalText,
})
const track = strictObject({
  id: text,
  session_id: text,
  agent_id: optionalText,
  agent_label: optionalText,
  client: text,
  parent_id: optionalText,
  segments: z.array(segment),
  calls: z.array(call),
  calls_outside_resolution: count,
  seconds_by_state: timelineStateTotals,
})
const stripSpan = { start_at: moment, end_at: moment, unknown_reason: optionalText }
const holder = strictObject({
  ...stripSpan,
  holder: optionalText,
  session_id: optionalText,
  agent_id: optionalText,
})
const strip = strictObject({
  work_item_id: text,
  parent_id: optionalText,
  states: z.array(strictObject({ ...stripSpan, category: optionalText })),
  holders: z.array(holder),
  questions: z.array(strictObject({ ...stripSpan, request_id: text })),
  held_idle: z.array(holder),
})
const timeline = strictObject({
  scope: z.enum(TIMELINE_SCOPES),
  from: moment,
  to: moment,
  tracks: z.array(track).max(50),
  coverage: strictObject({ current: count, total: count, unavailable: z.record(text, count) }),
  item_strips: z.array(strip),
  items: z.record(text, strictObject({ reference: text, title: text, own: z.boolean() })),
  client_limits: z.record(text, z.array(text)),
  seconds_by_state: timelineStateTotals,
  agent_seconds: seconds,
  timeline_agent_seconds: seconds,
  unread_agent_seconds: seconds,
  more_tracks: strictObject({ count, seconds_by_state: timelineStateTotals }),
  idle_folds: z.array(strictObject(interval)),
})
const answer = strictObject({
  interface_version: z.literal('valkama-analytics-api'),
  timeline,
})

export type TimelineRead = z.infer<typeof timeline>

/** A structured refusal the caller can correct by changing the request. */
export class TimelineSelectionRejected extends Error {
  constructor(readonly reason: 'scope' | 'request') {
    super('The service rejected the timeline request')
  }
}

export function validateTimelineAnswer(payload: unknown): TimelineRead {
  return parseContract(answer, payload, 'analytics.timeline', invalid).timeline
}

interface TimelineQuery {
  from: string
  selection: TimelineSelection
  to: string
  utcOffset: number
  width: number
  projectId?: string | null
  space?: string | null
}

export async function fetchTimeline(
  query: TimelineQuery,
  signal?: AbortSignal,
): Promise<TimelineRead> {
  const path = '/api/analytics/timeline'
  const parameters = new URLSearchParams({
    scope: query.selection.scope,
    id: query.selection.references.join(','),
    from: query.from,
    to: query.to,
    utc_offset: String(query.utcOffset),
    width: String(query.width),
  })
  if (query.space) {
    parameters.set('space', query.space)
    if (query.projectId) parameters.set('project', query.projectId)
  }
  const focus = query.selection.focus
  if (focus) {
    parameters.set('agent', focus.agentId ?? '')
    if (focus.callId) parameters.set('call', focus.callId)
  }
  const { response, payload } = await readJsonResponse(`${path}?${parameters}`, { signal })
  if (!response.ok) {
    const code = readRefusal(payload)?.error.code
    if (response.status === 404 && code === 'not_found')
      throw new TimelineSelectionRejected('scope')
    if (response.status === 400 && code === 'invalid_request')
      throw new TimelineSelectionRejected('request')
    throw new Error(`${path}: HTTP ${response.status}`)
  }
  return validateTimelineAnswer(payload)
}
