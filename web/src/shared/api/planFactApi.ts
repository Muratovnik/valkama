/**
 * What agents said their work would take beside what it took: one task's, for its card
 * (`GET /api/planning/work-item/plan-fact`), and a scope's closed tasks compared, for Volumes
 * (`GET /api/planning/plan-fact`). Times are agent time but for the calendar's. Both answer for the
 * primary store alone, and are strict like every planning contract.
 */
import { boundedText, parseContract, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { SPACE_KEY, TITLE, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { stepText } from '@/shared/api/planningRecordRules.ts'
import { enumField, invalid, ISO, UUID } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import { projectGroupSchema } from '@/shared/api/volumesApi.ts'
import { TASK_KINDS, tasksSearch } from '@/shared/api/volumesReadApi.ts'
import type { VolumesTasks } from '@/shared/api/volumesReadApi.ts'

/** The share of closed tasks that closed within `calendar_seconds.p85`. */
export const CLOSED_SHARE = 0.85

const NAME = /^[^\u{0}]{1,200}$/u

const count = () => positiveInt(true)
const seconds = () => z.number().nonnegative()
const moment = () => boundedText(ISO, 96)
const name = () => boundedText(NAME, 200).nullable()

const named = {
  minutes: positiveInt(),
  named_at: moment(),
  /** Who named it; null where the call says no session, or for the session itself. */
  session_id: name(),
  agent_id: name(),
}

const itemSchema = strictObject({
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  /** Null while it is open. */
  closed_at: moment().nullable(),
  /** The first estimate, named as the task was taken; null when it was taken without one. */
  plan_minutes: positiveInt().nullable(),
  /** From the first estimate on; null with none. */
  spent_seconds: seconds().nullable(),
  /** What the newest estimate leaves of itself; null once closed. */
  left_seconds: seconds().nullable(),
  forecast_seconds: seconds().nullable(),
  /** From the first taking to the close, or to now. */
  calendar_seconds: seconds().nullable(),
  /** Those of the whole task, in the order they were named. */
  estimates: z.array(
    strictObject({ ...named, model: name(), plan: z.boolean(), spent_seconds: seconds() }),
  ),
  steps: z.array(
    strictObject({
      ...named,
      step_id: boundedText(UUID, 36),
      /** Null for a step since removed. */
      text: stepText().nullable(),
      /** Its agent's time until it ticked the step; null while it has not. */
      spent_seconds: seconds().nullable(),
      /** The agent held another step meanwhile, so the time is not this one's alone. */
      together: z.boolean(),
    }),
  ),
}).refine((read) => (read.spent_seconds === null) === (read.estimates.length === 0), {
  message: 'expected time spent exactly with an estimate of the task',
})

const figures = {
  pairs: count(),
  fact_to_plan: z.number().nonnegative().nullable(),
  within_twice: z.number().min(0).max(1).nullable(),
  typical_miss: z.number().min(1).nullable(),
  calendar_seconds: strictObject({ median: seconds(), p85: seconds() }).nullable(),
}

const comparisonSchema = strictObject({
  /** The fewest pairs a row gives its figures for. */
  min_pairs: positiveInt(),
  /** When the store's first estimate was named; null before any was. */
  since: moment().nullable(),
  without_plan: count(),
  after_work: count(),
  total: strictObject(figures),
  by_model: z.array(strictObject({ model: name(), effort: name(), ...figures })),
  by_project_kind: z.array(
    strictObject({
      project: projectGroupSchema,
      space: strictObject({
        key: boundedText(SPACE_KEY, 8),
        name: boundedText(TITLE, 200),
      }).nullable(),
      kind: enumField(TASK_KINDS),
      ...figures,
    }),
  ),
})

const interfaceVersion = z.literal('valkama-planning-api', {
  message: 'expected valkama-planning-api',
})
const itemAnswer = strictObject({ interface_version: interfaceVersion, plan_fact: itemSchema })
const comparisonAnswer = strictObject({
  interface_version: interfaceVersion,
  plan_fact: comparisonSchema,
})

export type ItemPlanFact = z.infer<typeof itemSchema>
export type PlanFactComparison = z.infer<typeof comparisonSchema>
export type PlanFactFigures = PlanFactComparison['total']

export function validateItemPlanFact(payload: unknown): ItemPlanFact {
  return parseContract(itemAnswer, payload, 'planning.plan-fact.item', invalid).plan_fact
}

export function validatePlanFactComparison(payload: unknown): PlanFactComparison {
  return parseContract(comparisonAnswer, payload, 'planning.plan-fact', invalid).plan_fact
}

async function read(path: string, search: URLSearchParams, signal?: AbortSignal) {
  const { response, payload } = await readJsonResponse(`${path}?${search}`, { signal })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return payload
}

export async function readItemPlanFact(id: string, signal?: AbortSignal): Promise<ItemPlanFact> {
  const search = new URLSearchParams({ id })
  return validateItemPlanFact(await read('/api/planning/work-item/plan-fact', search, signal))
}

/** How the estimates of the closed tasks of a scope and filter went, across all dates. */
export async function readPlanFact(
  tasks: VolumesTasks,
  signal?: AbortSignal,
): Promise<PlanFactComparison> {
  return validatePlanFactComparison(
    await read('/api/planning/plan-fact', tasksSearch(tasks), signal),
  )
}
