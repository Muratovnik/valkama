import { effectScope, shallowRef } from 'vue'
import type { ShallowRef } from 'vue'

import { afterEach, describe, expect, it } from 'vitest'

import { useAnsweredItems } from '@/pages/planning/composables/useAnsweredItems.ts'

import { tellItemAnswer } from '@/shared/api/itemAnswers.ts'
import type { PlanningReadModel, WorkItemRow } from '@/shared/api/planningModel.ts'

import { boardItem, boardState, boardWorkflow } from './fixtures/board.ts'
import { workItemFixture } from './fixtures/workItem.ts'

const space = (...work_items: WorkItemRow[]): PlanningReadModel => ({
  interface_version: 'valkama-planning-read-model',
  planning_spaces: [],
  planning_space: null,
  workflow: boardWorkflow,
  work_items,
  links: [],
  stale_claims: [],
})
/** What the store answers a move of `item` into «dev» with. */
const answer = (item: WorkItemRow, revision: number) => ({
  ...workItemFixture('Said by the store', revision),
  work_item_id: item.work_item_id,
  reference: item.reference,
  number: item.number,
  state: boardState('dev'),
  workable: false,
})

let scope = effectScope()
afterEach(() => {
  scope.stop()
  scope = effectScope()
})
function follow(read: ShallowRef<PlanningReadModel | null>) {
  const shown = scope.run(() => useAnsweredItems(read))
  if (!shown) throw new Error('No scope')
  return shown
}

describe('the space between a confirmed answer and its next read', () => {
  it('shows a decided item where the store says it is, until a read of that revision comes', () => {
    const [first, second] = [boardItem(1), boardItem(2)]
    const read = shallowRef<PlanningReadModel | null>(space(first, second))
    const shown = follow(read)
    const states = () =>
      shown.value?.work_items.map((item) => [item.reference, item.state?.key, item.revision])

    tellItemAnswer({ record: answer(first, 3) })
    expect(states()).toEqual([
      ['MAIN-2', 'backlog', 1],
      ['MAIN-1', 'dev', 3],
    ])
    expect(shown.value?.work_items[1].queue_order).toBeNull()
    // A frame the server built before the write says nothing newer.
    read.value = space({ ...first, revision: 2 }, second)
    expect(states()?.at(-1)).toEqual(['MAIN-1', 'dev', 3])
    read.value = space({ ...first, revision: 4, title: 'Read again' }, second)
    expect(shown.value).toBe(read.value)
  })

  it('leaves the space as read for an answer that is no newer or of another space', () => {
    const item = { ...boardItem(1), revision: 3 }
    const read = shallowRef<PlanningReadModel | null>(space(item))
    const shown = follow(read)
    tellItemAnswer({ record: answer(item, 3) })
    tellItemAnswer({ record: answer(boardItem(9), 8) })
    expect(shown.value).toBe(read.value)
  })

  it('takes a marked finding out of the review at once, though its revision stands', () => {
    const waiting = { seen_at: null, seen_by: null }
    const item = { ...boardItem(1), triage_stack: waiting }
    const read = shallowRef<PlanningReadModel | null>(space(item))
    const shown = follow(read)
    const seenAt = '2026-11-18T10:00:00Z'
    tellItemAnswer({ workItemId: item.work_item_id, seenAt })
    expect(shown.value?.work_items[0].triage_stack?.seen_at).toBe(seenAt)
  })
})
