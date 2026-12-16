/**
 * A space with one tall open component and 111 independent finished goals.
 * The siblings share an anchor. One vertical rank would exceed the field at minimum zoom.
 */
import type { PlanningEdge, WorkItemRow } from '@/shared/api/planningModel.ts'

import { deepSpace } from './graphSpaces.ts'
import type { GraphSpace } from './graphSpaces.ts'

export function finishedCopies(template: WorkItemRow, start: number, length: number) {
  return Array.from({ length }, (_, index): WorkItemRow => {
    const number = start + index
    return {
      ...template,
      work_item_id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
      reference: `OPS-${number}`,
      number,
    }
  })
}

export function finishedFrameSpace(): Pick<GraphSpace, 'goals' | 'model'> {
  const {
    goals: [openGoal],
    model,
  } = deepSpace()
  const finishedGoal = model.work_items.find((item) => item.kind === 'goal' && !item.open)
  if (!finishedGoal) throw new Error('the graph fixture has no finished goal')

  const children = model.work_items.filter((item) => item.parent_id === openGoal.work_item_id)
  const open = children.filter((item) => item.open).slice(0, 5)
  const closedItem = children.find((item) => !item.open)
  if (!closedItem) throw new Error('the graph fixture has no finished card')
  const closed = finishedCopies(closedItem, 3000, 520)
  const [anchor, ...spokes] = [...open, ...closed]
  const links: PlanningEdge[] = spokes.map((item) => ({
    from: anchor.work_item_id,
    to: item.work_item_id,
    kind: 'relates-to',
    reference: anchor.reference,
    state_name: anchor.state?.name ?? null,
    state_category: anchor.state?.category ?? null,
    is_terminal: false,
    state_unavailable: null,
  }))
  const goals = [openGoal, ...finishedCopies(finishedGoal, 2000, 111)]
  return {
    goals,
    model: { ...model, work_items: [...goals, anchor, ...spokes], links, stale_claims: [] },
  }
}
