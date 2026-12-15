/**
 * A space with one tall open component and 111 independent finished goals.
 * Siblings share an anchor, so they occupy the same vertical rank of the open frame.
 */
import type { PlanningEdge, WorkItemRow } from '@/shared/api/planningModel.ts'

import { deepSpace } from './graphSpaces.ts'
import type { GraphSpace } from './graphSpaces.ts'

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
  const closed = Array.from({ length: 330 }, (_, index): WorkItemRow => {
    const number = 3000 + index
    return {
      ...closedItem,
      work_item_id: `00000000-0000-4000-8000-${  String(number).padStart(12, '0')}`,
      reference: `OPS-${  number}`,
      number,
    }
  })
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
  const goals = [
    openGoal,
    ...Array.from({ length: 111 }, (_, index): WorkItemRow => {
      const number = 2000 + index
      return {
        ...finishedGoal,
        work_item_id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
        reference: `OPS-${number}`,
        number,
      }
    }),
  ]
  return {
    goals,
    model: { ...model, work_items: [...goals, anchor, ...spokes], links, stale_claims: [] },
  }
}
