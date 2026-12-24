/** What happened lately: the newest events of the primary store's history, told as one list. */
import { blankable, boundedText, strictObject, z } from '@/shared/api/contract.ts'
import { STATE_CATEGORIES, TITLE, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { enumField, ISO } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

/** The ends of work, each task told once, or how the work goes, each write told once. */
export const ACTIVITY_KINDS = ['outcomes', 'course'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

const event = z.object({
  event_id: z.number().int().positive(),
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  title: boundedText(TITLE, 200),
  /** Whether the item is a goal or a stage. */
  goal_or_stage: z.boolean(),
  action: z.enum([
    'created',
    'transitioned',
    'summarized',
    'awaiting_confirmation',
    'request_created',
    'request_answered',
    'request_declined',
  ]),
  /** The state a transition led to; an item filed names the one it began in. */
  state_category: enumField(STATE_CATEGORIES).nullable(),
  author: blankable(200),
  at: boundedText(ISO, 96),
})
const answer = strictObject({ interface_version: z.string(), activity: z.array(event) })
export type ActivityEvent = z.infer<typeof event>

export const validateActivity = (payload: unknown): ActivityEvent[] =>
  answer.parse(payload).activity

/** The newest events of one list, of every space or of the one its key names. */
export async function fetchActivity(
  { count, kind, space }: { count: number; kind: ActivityKind; space: string | null },
  signal: AbortSignal,
): Promise<ActivityEvent[]> {
  const query = new URLSearchParams({ list: kind, limit: String(count), ...(space && { space }) })
  const { payload, response } = await readJsonResponse(`/api/planning/activity?${query}`, {
    signal,
  })
  if (!response.ok) throw new Error(`Activity: ${response.status}`)
  return validateActivity(payload)
}
