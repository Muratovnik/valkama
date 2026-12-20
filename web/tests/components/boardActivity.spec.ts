import { createPinia, setActivePinia } from 'pinia'

import { expect, it } from 'vitest'

import { boardGoal, boardId, boardItem } from '../fixtures/board.ts'
import { board } from '../support/workItemBoardHarness.ts'

it('counts active cards across lanes even when another session holds just one step', async () => {
  setActivePinia(createPinia())
  const holder = { claim_ref: 'codex (session same)', claim_state: 'live' } as const
  const step = {
    id: boardId(55),
    text: 'Read through',
    done: false,
    done_by: '',
    claimed_by: 'claude (session different)',
    by_previous_holder: false,
  }
  const items = [
    boardGoal(1),
    boardGoal(2),
    boardItem(12, 'dev', { ...holder, parent_id: boardId(1) }),
    boardItem(13, 'dev', { ...holder, parent_id: boardId(2) }),
    boardItem(14, 'dev', { checklist: [step] }),
    boardItem(15, 'dev', {
      ...holder,
      claim_state: 'stale',
      checklist: [{ ...step, id: boardId(56) }],
    }),
    boardItem(16, 'todo'),
  ]
  const working = { state: 'working' } as const
  const wrapper = board({
    items,
    spaceItems: items,
    grouping: 'goal',
    live: {
      [boardId(12)]: working,
      [boardId(13)]: working,
      [boardId(14)]: working,
      [boardId(15)]: working,
      [boardId(16)]: working,
    },
  })
  expect(wrapper.findAll('.column-working')).toHaveLength(1)
  expect(wrapper.get('.column-working').text()).toBe('Agents working on: 4')
  await wrapper.setProps({
    live: { [boardId(12)]: { state: 'quiet', quiet_since: '2026-10-10T12:00:00Z' } },
  })
  expect(wrapper.find('.column-working').exists()).toBe(false)
  expect(wrapper.get('.work-item-lanes').classes()).not.toContain('with-activity')
  await wrapper.setProps({ live: {} })
  expect(wrapper.find('.column-working').exists()).toBe(false)
  await wrapper.setProps({ live: undefined })
  expect(wrapper.get('.column-working').text()).toBe('Activity unknown')
  expect(wrapper.get('.work-item-lanes').classes()).toContain('with-activity')
  wrapper.unmount()
})
