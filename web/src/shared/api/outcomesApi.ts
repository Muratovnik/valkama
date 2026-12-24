/** What the work came to, by the day it ended on and by the goal it belongs to. */
import { boundedText, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { TITLE, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { enumField, ISO } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

/** What an item can have come to; a goal or a stage put on the board is `filed`. */
export const ENDS = ['completed', 'review', 'blocked', 'cancelled', 'filed'] as const

const ended = strictObject({
  completed: positiveInt(true),
  review: positiveInt(true),
  blocked: positiveInt(true),
  cancelled: positiveInt(true),
  filed: positiveInt(true),
})
/** A top goal of what ended that day, or a task by itself. */
const row = strictObject({
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  title: boundedText(TITLE, 200),
  goal_or_stage: z.boolean(),
  /** What it came to itself that day; null where only work under it ended. */
  came_to: enumField(ENDS).nullable(),
  /** How many came to each end under it. */
  under: ended,
  /** The newest of those ends. */
  at: boundedText(ISO, 96),
})
const day = strictObject({
  day: z.iso.date(),
  ended,
  rows: z.array(row).max(300),
  /** How many rows it has beside these. */
  left: positiveInt(true),
})
const answer = strictObject({
  interface_version: z.string(),
  days: z.array(day).max(14),
  /** Whether an earlier day saw an end. */
  more: z.boolean(),
})
export type Ended = z.infer<typeof ended>
export type Outcomes = z.infer<typeof answer>

export const validateOutcomes = (payload: unknown): Outcomes => answer.parse(payload)

/** The latest days of the reader's calendar that saw an end; those in `whole` give every row. */
export async function fetchOutcomes(
  asked: { days: number; rows: number; space: string | null; whole: readonly string[] },
  signal: AbortSignal,
): Promise<Outcomes> {
  const { days, rows, space, whole } = asked
  const query = new URLSearchParams([
    ['utc_offset', String(-new Date().getTimezoneOffset())],
    ['days', String(days)],
    ['rows', String(rows)],
    ...whole.map((each) => ['whole', each]),
    ...(space ? [['space', space]] : []),
  ])
  const { payload, response } = await readJsonResponse(`/api/planning/outcomes?${query}`, {
    signal,
  })
  if (!response.ok) throw new Error(`Outcomes: ${response.status}`)
  return validateOutcomes(payload)
}
