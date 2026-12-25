/**
 * Answers of the plan-and-fact reads, as the server writes them (`docs/connection-contract.md`,
 * «Estimates agents name»), each validated as the web validates it.
 */
import { validateItemPlanFact, validatePlanFactComparison } from '@/shared/api/planFactApi.ts'
import type { ItemPlanFact, PlanFactComparison, PlanFactFigures } from '@/shared/api/planFactApi.ts'

const INTERFACE = { interface_version: 'valkama-planning-api' }

/** A task nobody estimated, with `fields` over it. */
export function itemPlanFact(fields: Partial<ItemPlanFact> = {}) {
  const answer = {
    ...INTERFACE,
    plan_fact: {
      reference: 'MAIN-1',
      closed_at: null,
      plan_minutes: null,
      spent_seconds: null,
      left_seconds: null,
      forecast_seconds: null,
      calendar_seconds: null,
      estimates: [],
      steps: [],
      ...fields,
    },
  }
  validateItemPlanFact(answer)
  return answer
}

/** A row's figures; none but the count under twenty pairs, as the server gives them. */
export function planFactFigures(
  pairs: number,
  [ratio, within, miss, median, p85]: readonly number[] = [],
): PlanFactFigures {
  return pairs < 20
    ? {
        pairs,
        fact_to_plan: null,
        within_twice: null,
        typical_miss: null,
        calendar_seconds: null,
      }
    : {
        pairs,
        fact_to_plan: ratio,
        within_twice: within,
        typical_miss: miss,
        calendar_seconds: { median, p85 },
      }
}

/** A row by project and kind: tasks of one project. */
export const projectKind = (
  id: string,
  kind: 'bug' | 'improvement' | 'task',
  figures: PlanFactFigures,
): PlanFactComparison['by_project_kind'][number] => ({
  project: { id, unknown: false, name: id, combinations: null },
  space: null,
  kind,
  ...figures,
})

/** A scope where nobody has estimated a task yet, with `fields` over it. */
export function planFactComparison(fields: Partial<PlanFactComparison> = {}) {
  const answer = {
    ...INTERFACE,
    plan_fact: {
      min_pairs: 20,
      since: null,
      without_plan: 0,
      after_work: 0,
      total: planFactFigures(0),
      by_model: [],
      by_project_kind: [],
      ...fields,
    },
  }
  validatePlanFactComparison(answer)
  return answer
}
