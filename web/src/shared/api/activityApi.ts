/** What came to an end lately: the newest outcomes of the primary store's history. */
import { blankable, boundedText, strictObject, z } from '@/shared/api/contract.ts'
import { STATE_CATEGORIES, TITLE, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { enumField, ISO } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const outcome = z.object({
  event_id: z.number().int().positive(),
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  title: boundedText(TITLE, 200),
  action: z.enum(['transitioned', 'created']),
  /** The state a transition led to; a goal or a stage filed names the one it began in. */
  state_category: enumField(STATE_CATEGORIES).nullable(),
  author: blankable(200),
  at: boundedText(ISO, 96),
})
const answer = strictObject({ interface_version: z.string(), activity: z.array(outcome) })
export type Outcome = z.infer<typeof outcome>

export const validateOutcomes = (payload: unknown): Outcome[] => answer.parse(payload).activity

/** The newest outcome of each task, so one that was checked and then accepted is told once. */
export async function fetchOutcomes(count: number, signal: AbortSignal): Promise<Outcome[]> {
  const query = new URLSearchParams({ outcomes: '1', limit: String(count * 4) })
  const { payload, response } = await readJsonResponse(`/api/planning/activity?${query}`, {
    signal,
  })
  if (!response.ok) throw new Error(`Activity: ${response.status}`)
  const seen = new Set<string>()
  return validateOutcomes(payload)
    .filter(({ reference }) => !seen.has(reference) && seen.add(reference))
    .slice(0, count)
}
