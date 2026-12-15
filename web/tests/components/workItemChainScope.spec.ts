/** A chain narrows the same scope in both the board and list. */
import { createPinia, setActivePinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import PlanningWorkspace from '@/pages/planning/PlanningWorkspace.vue'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItemRow } from '@/shared/api/planningModel.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VMenu from '@/shared/ui/VMenu.vue'

import { boardWorkflow } from '../fixtures/board.ts'
import { emptyChain } from '../fixtures/chain.ts'
import { goalRow, serveGoalVolumes, spentOf } from '../support/volumesDouble.ts'
import { goal, i18n, space } from '../support/workItemBoardHarness.ts'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

function chainOf(members: WorkItemRow[]): WorkItemChain {
  const chain = emptyChain()
  return {
    ...chain,
    root: { ...chain.root, work_item_id: goal.work_item_id, reference: 'MAIN-1' },
    total: members.length,
    open: members.length,
    members: members.map((member) => ({
      work_item_id: member.work_item_id,
      reference: member.reference,
      title: member.title,
      kind: member.kind,
      state: member.state,
      open: member.open,
      container_state: member.container_state,
      claim_ref: '',
      claim_state: null,
      parent_reference: 'MAIN-1',
      created_at: member.created_at,
      closed_at: null,
      workable: member.workable,
      queue_order: member.queue_order,
    })),
  }
}

/** The workspace writes its own store, so its list reads what the root goal spent. */
function workspace(view: 'kanban' | 'list') {
  serveGoalVolumes([
    goalRow({ reference: 'MAIN-1', id: goal.work_item_id, spent: spentOf(7200, 30_000) }),
  ])
  return mount(PlanningWorkspace, {
    props: {
      model: {
        interface_version: 'valkama-planning-read-model' as const,
        planning_spaces: [],
        planning_space: null,
        workflow: boardWorkflow,
        work_items: space,
        links: [],
        stale_claims: [],
      },
      chain: chainOf([space[0], space[3]]),
      routeState: undefined,
      stale: false,
      stateBytes: 2048,
      version: 1,
      viewPlace: 'scope:MAIN',
      view,
      writable: true,
    },
    global: { plugins: [i18n()] },
  })
}

describe('a chain narrows the board and the list', () => {
  it.each(['kanban', 'list'] as const)(
    'draws only the chain and its root in the %s view, with the chip to leave it',
    async (view) => {
      const wrapper = workspace(view)
      // The list draws its rows once it has measured its own width.
      await flushPromises()
      const shown = new Set(
        wrapper
          .findAll('[data-reference], tbody tr')
          .map((row) => row.text().match(/MAIN-\d+/u)?.[0]),
      )
      shown.delete(undefined)
      // The board draws the root as no tile: a goal is a lane once accepted, here as its chip.
      const root = view === 'list' ? ['MAIN-1'] : []
      expect(shown).toEqual(new Set([...root, 'MAIN-10', 'MAIN-13']))
      // The list's row of the root says what it spent; the board draws it as no tile to say it on.
      const spent = wrapper.findAll('[data-spend="spent"]').map((part) => part.text())
      expect(spent).toEqual(view === 'list' ? ['Spent 2\u{A0}h · 30K tokens'] : [])
      const chip = wrapper.get('.workspace-chip')
      expect(chip.text()).toBe('Chain MAIN-1 · 3')
      expect(chip.attributes('aria-label')).toBe('Leave chain MAIN-1 and show the whole space')
      await chip.trigger('click')
      expect(wrapper.emitted('exit-chain')).toHaveLength(1)
      expect(wrapper.text()).toContain('3 open of 3')
    },
  )

  it('offers the grouping in the view’s menu on the board and hands the choice up', () => {
    const wrapper = workspace('kanban')
    const entries = wrapper.getComponent(VMenu).props('entries') as MenuEntry[]
    const grouping = entries.find((entry) => entry.key === 'grouping')
    if (grouping?.kind !== 'choice') throw new Error('the grouping is a choice of the view’s menu')
    expect(grouping.value).toBe('none')
    expect(grouping.options.map((option) => option.label)).toEqual([
      'No grouping',
      'By goal',
      'By stage',
      'By project',
    ])
    grouping.select('goal')
    expect(wrapper.emitted('group')).toEqual([['goal']])
  })
})
