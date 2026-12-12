import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { nextSort, QUEUE_ORDER } from '@/widgets/work-item-views/utils/workOrder.ts'

import { boardItem } from '../fixtures/board.ts'
import { board, goal, live, space, tile } from '../support/workItemBoardHarness.ts'

beforeEach(() => localStorage.clear())

const moved = boardItem(10, 'todo', { parent_id: goal.work_item_id, priority: 'high' })
const move = { itemId: moved.work_item_id, reference: moved.reference, state: 'todo' }
const settled = [...space.filter((item) => item.work_item_id !== moved.work_item_id), moved]

describe('the board confirms a move aloud', () => {
  it('uses the current priority order and leaves keyboard focus on the tile the reader reached', async () => {
    const wrapper = board({ sort: nextSort(QUEUE_ORDER, 'priority') })
    await wrapper.setProps({ items: settled })
    expect(
      wrapper.findAll('ul[data-state="todo"] li').map((item) => item.attributes('data-reference')),
    ).toEqual(['MAIN-10', 'MAIN-13'])
    const focused = tile(wrapper, 'MAIN-13')
    focused.element.focus()
    expect(live(wrapper)).toBe('')
    await wrapper.setProps({ confirmedMoves: [move] })
    await flushPromises()
    expect(live(wrapper)).toBe('MAIN-10 moved: 1 of 2 in Todo')
    expect(document.activeElement).toBe(focused.element)
    await focused.trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(tile(wrapper, 'MAIN-12').element)
    wrapper.unmount()
  })

  it('counts the destination lane only and gives the state when a filter hides the item', async () => {
    const items = [...settled, boardItem(14, 'todo')]
    const wrapper = board({ grouping: 'goal', items, spaceItems: items })
    await wrapper.setProps({ confirmedMoves: [move] })
    await flushPromises()
    expect(live(wrapper)).toBe('MAIN-10 moved: 2 of 2 in Todo')
    await wrapper.setProps({ items: [], visible: false, confirmedMoves: [move] })
    await flushPromises()
    expect(live(wrapper)).toBe('MAIN-10 moved to Todo')
    wrapper.unmount()
  })
})
