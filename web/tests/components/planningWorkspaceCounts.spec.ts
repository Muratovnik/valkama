import { createPinia, setActivePinia } from 'pinia'
/**
 * Every number above the stage counts one population: the space, or a chain
 * with its root. A view that draws fewer items says what it leaves out, so the
 * reader can add the numbers on screen up to the counts line; the grouped
 * board's goals are said by its lanes, not by the bar. The filter is the
 * workspace's: every view's `filter` event reaches it, and the address keeps it.
 */
import { defineComponent, h, nextTick, shallowRef } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import PlanningWorkspace from '@/pages/planning/PlanningWorkspace.vue'

import WorkItemBoard from '@/widgets/work-item-views/components/WorkItemBoard.vue'
import WorkItemList from '@/widgets/work-item-views/components/WorkItemList.vue'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { PlanningReadModel, WorkItemRow } from '@/shared/api/planningModel.ts'
import { createAppI18n, messages } from '@/shared/i18n/index.ts'

import { boardGoal, boardItem, boardState, boardWorkflow } from '../fixtures/board.ts'
import { emptyChain } from '../fixtures/chain.ts'
import { getButton } from '../fixtures/workItem.ts'
import { present } from '../support/present.ts'
import { goalRow, serveGoalVolumes, spentOf } from '../support/volumesDouble.ts'

/** The graph as the workspace hands it over: the chain's name and the number on its chip. */
vi.mock('@/pages/planning/utils/graphView.ts', () => {
  const component = defineComponent({
    name: 'GraphDouble',
    props: {
      chain: { type: Object, default: null },
      items: { type: Array, default: () => [] },
      spaceShowDone: Boolean,
    },
    emits: ['update:spaceShowDone'],
    setup: (props) => () =>
      h('div', { class: 'graph-double' }, props.chain ? `chip ${String(props.chain.total)}` : ''),
  })
  return {
    graphView: { component, ready: shallowRef(true), load: async () => component, prefetch() {} },
  }
})

const goal = boardGoal(1)
const closedGoal = boardGoal(2, 'done')
const space: WorkItemRow[] = [
  boardItem(10, 'backlog', { parent_id: goal.work_item_id }),
  boardItem(11, 'backlog', { parent_id: goal.work_item_id }),
  boardItem(12, 'backlog'),
  boardItem(13, 'todo', { parent_id: goal.work_item_id }),
  goal,
  boardItem(20, 'done', { parent_id: closedGoal.work_item_id }),
  closedGoal,
]

/** The chain rooted at MAIN-1 with two members; the root is not one of them. */
function chain(): WorkItemChain {
  const base = emptyChain()
  const members = [space[0], space[3]]
  return {
    ...base,
    root: { ...base.root, work_item_id: goal.work_item_id, reference: 'MAIN-1' },
    total: members.length,
    open: members.length,
    members: members.map((member) => ({
      work_item_id: member.work_item_id,
      reference: member.reference,
      title: member.title,
      kind: member.kind,
      state: member.state && { ...member.state },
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

const model: PlanningReadModel = {
  interface_version: 'valkama-planning-read-model',
  planning_spaces: [],
  planning_space: null,
  workflow: boardWorkflow,
  work_items: space,
  links: [],
  stale_claims: [],
}

/** What each goal spent, as the server's `goal-volumes` gives it. */
const GOAL_ROWS = [
  goalRow({ reference: 'MAIN-1', id: goal.work_item_id, spent: spentOf(7200, 30_000) }),
  goalRow({ reference: 'MAIN-2', id: closedGoal.work_item_id }),
]

/** The workspace writes its own store, so its list reads what the goals it draws spent. */
function workspace(props: Partial<InstanceType<typeof PlanningWorkspace>['$props']>) {
  serveGoalVolumes(GOAL_ROWS)
  const wrapper = mount(PlanningWorkspace, {
    attachTo: document.body,
    props: {
      model,
      routeState: undefined,
      stale: false,
      stateBytes: 2048,
      version: 1,
      viewPlace: 'scope:MAIN',
      view: 'kanban' as const,
      writable: true,
      // The route answers a write with the state it was given, as the shell does.
      onState: (state: Record<string, string | number | boolean>) =>
        wrapper.setProps({ routeState: state }),
      ...props,
    },
    global: { plugins: [createAppI18n('en')] },
  })
  return wrapper
}

/** The line of state, then what the view leaves out. */
const figures = (wrapper: ReturnType<typeof workspace>) =>
  wrapper.findAll('.workspace-figures, .workspace-left-out').map((figure) => figure.text())
const countsLine = (wrapper: ReturnType<typeof workspace>) => figures(wrapper).join(' · ')
/** The figure the list's row of MAIN-1 says the goal spent, once the read has answered. */
async function goalSpent(wrapper: ReturnType<typeof workspace>) {
  await flushPromises()
  // A flat list's row names its card by the reference it prints, not on the row itself.
  const row = wrapper
    .findAll('tbody tr')
    .find((tr) => tr.find('[data-reference="MAIN-1"]').exists())
  return row?.find('[data-spend="spent"]').text()
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('one population above the stage', () => {
  it.each(['kanban', 'list'] as const)(
    'preserves the source %s through an empty chain and restores the exact filter and grouping',
    async (view) => {
      const routeState = { view, group: 'goal', query: 'MAIN-12' }
      const wrapper = workspace({ view, routeState, grouping: 'goal', onState: vi.fn() })
      const source = () => wrapper.get(view === 'kanban' ? '.work-item-board' : '.work-item-list')
      const held = source().element
      await wrapper.setProps({
        view: 'graph',
        routeState: { view: 'graph', chain: 'MAIN-1', query: 'missing' },
        chainPending: true,
      })
      await wrapper.setProps({ chainPending: false, chain: chain() })
      expect(source().element).toBe(held)
      expect(source().isVisible()).toBe(false)
      expect(wrapper.get('.workspace-return').text()).toMatch(/filter/iu)
      await wrapper.get('.workspace-return').trigger('click')
      expect(wrapper.emitted('state')?.at(-1)).toEqual([routeState])
      await wrapper.setProps({ view, routeState, chain: null })
      expect(source().element).toBe(held)
      expect(source().isVisible()).toBe(true)
      expect(wrapper.find('.workspace-return').exists()).toBe(false)
    },
  )

  it('leaves a chain on the graph without restoring the previous filter or the board', async () => {
    const wrapper = workspace({ routeState: { query: 'MAIN-12' } })
    await wrapper.setProps({
      view: 'graph',
      routeState: { view: 'graph', chain: 'MAIN-1' },
      chain: chain(),
    })
    expect(wrapper.get('.workspace-return').text()).toMatch(/filter/iu)
    await wrapper.setProps({ routeState: { view: 'graph' }, chain: null })
    expect(wrapper.find('.workspace-return').exists()).toBe(false)
    expect(wrapper.find('.work-item-board').exists()).toBe(false)
    expect(wrapper.get('.graph-double').isVisible()).toBe(true)
    expect(wrapper.get('input[role="combobox"]').element).toHaveProperty('value', '')
    expect(wrapper.emitted('state')).toBeUndefined()
  })

  it('offers no invented return on a direct graph link or after changing spaces', async () => {
    const linked = {
      view: 'graph' as const,
      routeState: { view: 'graph', chain: 'MAIN-1' },
      chain: chain(),
    }
    expect(workspace(linked).find('.workspace-return').exists()).toBe(false)
    const wrapper = workspace({ view: 'graph', routeState: { view: 'graph', query: 'MAIN-1' } })
    await wrapper.setProps(linked)
    expect(wrapper.get('.workspace-return').text()).toMatch(/filter/iu)
    await wrapper.setProps({ viewPlace: 'scope:SIDE' })
    expect(wrapper.find('.workspace-return').exists()).toBe(false)
  })

  it.each(['none', 'goal', 'stage', 'project'] as const)(
    'keeps a foreign native state reachable in the %s board, with and without a filter',
    async (grouping) => {
      const other_space = { key: 'SIDE', name: 'Side' }
      const state_id = '71111111-0000-4000-8000-000000000211'
      const row = boardItem(73, 'todo', {
        other_space,
        reference: 'SIDE-73',
        state: { ...boardState('todo'), state_id },
      })
      const wrapper = workspace({ grouping, model: { ...model, work_items: [...space, row] } })
      try {
        await flushPromises()
        const summary = 'Work from other spaces (1)'
        const trigger = getButton(wrapper, summary)
        expect(trigger.attributes('aria-expanded')).toBe('false')
        await trigger.trigger('click')
        await flushPromises()
        const reference = wrapper.get('button[data-reference="SIDE-73"]')
        expect(reference.isVisible()).toBe(true)
        expect(reference.text()).toContain('From Side')
        expect(countsLine(wrapper)).not.toContain('from other spaces')
        expect(wrapper.find('[data-lane="space:SIDE"]').exists()).toBe(false)
        await wrapper.get('input[role="combobox"]').setValue('SIDE-73')
        const match = wrapper.get('button[data-reference="SIDE-73"]')
        expect(match.isVisible()).toBe(true)
        expect(countsLine(wrapper)).toContain('1 from other spaces')
        expect(wrapper.findAll('[data-reference="SIDE-73"]')).toHaveLength(1)
        expect(countsLine(wrapper)).not.toContain('Goals and stages')
        await match.trigger('click')
        expect(wrapper.emitted('open')).toEqual([['SIDE-73']])
        expect(wrapper.get('input[role="combobox"]').element).toHaveProperty('value', 'SIDE-73')
        const aligned = boardItem(74, 'todo', { other_space, reference: 'SIDE-74' })
        const work_items = [...space, row, aligned]
        await wrapper.setProps({ model: { ...model, work_items }, routeState: {} })
        expect(wrapper.text()).toContain(summary)
        expect(countsLine(wrapper)).toContain('2 from other spaces')
        for (const view of ['list', 'graph'] as const) {
          await wrapper.setProps({ view })
          expect(countsLine(wrapper)).toContain('2 from other spaces')
        }
      } finally {
        wrapper.unmount()
      }
    },
  )

  it('keeps the graph’s whole-space choice while the list replaces the graph', async () => {
    const wrapper = workspace({ view: 'graph' })
    const graph = () => wrapper.getComponent({ name: 'GraphDouble' })
    expect(graph().props('spaceShowDone')).toBe(false)
    graph().vm.$emit('update:spaceShowDone', true)
    await nextTick()
    expect(graph().props('spaceShowDone')).toBe(true)
    await wrapper.setProps({ view: 'list' })
    expect(wrapper.findComponent({ name: 'GraphDouble' }).exists()).toBe(false)
    expect(wrapper.getComponent(WorkItemList).isVisible()).toBe(true)
    await wrapper.setProps({ view: 'graph' })
    expect(graph().props('spaceShowDone')).toBe(true)
    wrapper.unmount()
  })
  it('offers creation in a genuinely empty writable space and only resets a filter hiding real items', async () => {
    const empty = workspace({ model: { ...model, work_items: [] } })
    await getButton(empty, messages.en.workItem.create).trigger('click')
    expect(empty.emitted('create')).toHaveLength(1)
    empty.unmount()
    const hidden = workspace({ routeState: { query: 'nothing matches this title' } })
    expect(hidden.text()).toContain(
      messages.en.workBrief.hidden.replace('{count}', String(space.length)),
    )
    // The filter reads titles alone, so the words go on to the finder, which reads the texts.
    const everywhere = 'Search for “nothing matches this title” in all projects'
    await getButton(hidden, everywhere).trigger('click')
    expect(hidden.emitted('find')).toEqual([['nothing matches this title']])
    const reset = hidden
      .findAll<HTMLButtonElement>('button')
      .filter((button) => button.text().startsWith(messages.en.workItem.filter.reset))
    expect(reset).toHaveLength(1)
    present(reset[0], 'reset button').element.focus()
    await present(reset[0], 'reset button').trigger('click')
    await nextTick()
    expect(hidden.getComponent(WorkItemBoard).isVisible()).toBe(true)
    expect(document.activeElement).toBe(hidden.get('input[role="combobox"]').element)
    hidden.unmount()
  })

  it('gives the chain chip the number the counts line says, the board drawing its members', () => {
    const wrapper = workspace({ chain: chain() })
    expect(wrapper.get('.workspace-chip').text()).toBe('With discoveries · MAIN-1 · 3')
    expect(countsLine(wrapper)).toBe('3 open of 3 · Goals and stages outside columns: 1 (1 open)')
    // The board draws the members: the root goal is under way, and a goal under way is no
    // tile (`standsAsTile`).
    const tiles = wrapper
      .findAll('[data-reference]')
      .map((tile) => tile.attributes('data-reference'))
    expect(tiles).not.toContain('MAIN-1')
    expect(tiles).toHaveLength(2)
  })

  it('counts the chain, not the space, while the graph draws the chain', () => {
    const wrapper = workspace({ chain: chain(), view: 'graph' })
    expect(countsLine(wrapper)).toBe('3 open of 3')
    expect(wrapper.get('.graph-double').text()).toBe('chip 3')
  })

  it('counts a search inside the chain while the graph draws the chain', async () => {
    const wrapper = workspace({ chain: chain(), view: 'graph' })
    await wrapper.get('input[role="combobox"]').setValue('MAIN-1')
    expect(wrapper.get('.workspace-figures').text()).toBe('3 of 3 open · Reset')
  })

  it('keeps the chain exit above an empty graph without clearing the query', async () => {
    const wrapper = workspace({ chain: chain(), view: 'graph' })
    const graph = wrapper.get('.graph-double')
    expect(graph.isVisible()).toBe(true)
    expect(wrapper.find('.workspace-chip').exists()).toBe(false)
    const filter = wrapper.get<HTMLInputElement>('input[role="combobox"]')
    await filter.setValue('MAIN-12')
    expect(graph.isVisible()).toBe(false)
    const exit = wrapper.get('.workspace-chip')
    expect(exit.isVisible()).toBe(true)
    expect(exit.text()).toBe('With discoveries · MAIN-1 · 3')
    await exit.trigger('click')
    expect(wrapper.emitted('exit-chain')).toHaveLength(1)
    await wrapper.setProps({ chain: null })
    expect(filter.element.value).toBe('MAIN-12')
    expect(graph.isVisible()).toBe(true)
    expect(countsLine(wrapper)).toBe('1 of 5 open · Reset')
    wrapper.unmount()
  })

  it('says how many goals the grouped board draws as rows, and counts the rest in its columns', () => {
    const wrapper = workspace({ grouping: 'goal' })
    expect(countsLine(wrapper)).toBe('5 open of 7 · Goals and stages outside columns: 2 (1 open)')
    const totals = wrapper.findAll('[data-column-total]')
    expect(totals).toHaveLength(boardWorkflow.states.length)
    const columns = totals.reduce((sum, count) => sum + Number(count.text()), 0)
    // Two goals head lanes: the number the lanes' own head is to say.
    expect(columns + 2).toBe(7)
  })

  it('answers a filter with what it lets through of the open work', async () => {
    const wrapper = workspace({ grouping: 'goal' })
    await wrapper.get('input[role="combobox"]').setValue('item 1')
    // MAIN-1 heads a lane; MAIN-10 to MAIN-13 are tiles; all five are open.
    const line = wrapper.get('.workspace-figures')
    expect(line.get('.workspace-fact').text()).toBe('5 of 5 open')
    expect(line.get('.workspace-rows').text()).toBe(
      '· Goals and stages outside columns: 1 (1 open)',
    )
    expect(line.findAll('button').map((button) => button.text())).toEqual([
      'First · Backlog',
      'Reset',
    ])
    expect(wrapper.find('.workspace-left-out').exists()).toBe(false)
  })

  it('keeps multiple outside matches together and the first tile reachable', async () => {
    const wrapper = workspace({ grouping: 'none' })
    await wrapper.get('input[role="combobox"]').setValue('item')
    const more = getButton(wrapper, 'Other matches outside columns (2)')
    expect(more.attributes('aria-expanded')).toBe('false')
    expect(wrapper.text()).toContain('First · Backlog')
    await more.trigger('click')
    expect(more.attributes('aria-expanded')).toBe('true')
    await wrapper.get('button[data-reference="MAIN-2"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['MAIN-2']])
  })

  it.each(['goal', 'stage'] as const)(
    'opens a matching %s with no matching work in a Kanban column',
    async (kind) => {
      const emptyGoal = boardGoal(71)
      const stage = boardItem(72, 'todo', {
        kind: 'stage',
        state: null,
        parent_id: emptyGoal.work_item_id,
      })
      const wrapper = workspace({ model: { ...model, work_items: [...space, emptyGoal, stage] } })
      const reference = kind === 'goal' ? emptyGoal.reference : stage.reference
      await wrapper.get('input[role="combobox"]').setValue(reference)
      expect(wrapper.text()).toContain('All matches are outside the columns')
      const results = wrapper
        .findAll('button')
        .filter((button) => button.text().startsWith(reference))
      expect(results).toHaveLength(1)
      await results[0]?.trigger('click')
      expect(wrapper.emitted('open')).toEqual([[reference]])
      await wrapper.setProps({ view: 'list' })
      expect(wrapper.get(`button[data-reference="${reference}"]`).isVisible()).toBe(true)
    },
  )

  it('promises no groups for the whole-space graph, which draws its parents as frames', () => {
    const wrapper = workspace({ view: 'graph' })
    expect(countsLine(wrapper)).toBe('5 open of 7')
    expect(wrapper.find('.workspace-left-out').exists()).toBe(false)
  })

  it('names containers omitted by flat and project columns, while the list and graph draw them', async () => {
    for (const grouping of ['none', 'project'] as const) {
      expect(countsLine(workspace({ view: 'kanban', grouping }))).toBe(
        '5 open of 7 · Goals and stages outside columns: 2 (1 open)',
      )
    }
    const list = workspace({ view: 'list' })
    expect(countsLine(list)).toBe('5 open of 7')
    expect(await goalSpent(list)).toBe('Spent 2\u{A0}h · 30K tokens')
    expect(countsLine(workspace({ view: 'graph', chain: chain() }))).toBe('3 open of 3')
  })
})

describe('one filter for every view', () => {
  it('takes a view’s filter event as a token, writes it to the address, and narrows', async () => {
    const wrapper = workspace({ view: 'list', routeState: { view: 'list' } })
    const list = wrapper.getComponent(WorkItemList)
    list.vm.$emit('filter', { facet: 'kind', value: 'goal' })
    await nextTick()
    expect(wrapper.emitted('state')?.at(-1)).toEqual([{ view: 'list', kind: 'goal' }])
    expect(list.props('items').map((item) => item.reference)).toEqual(['MAIN-1', 'MAIN-2'])
    expect(wrapper.get('.workspace-chips .filter-chip').text()).toBe('Kind: Goal')
    // The list marks the glyph already in the filter as the way back out of it.
    expect(list.props('filter')).toEqual({ text: '', kind: ['goal'] })
    // The same mark clicked again takes it out.
    list.vm.$emit('filter', { facet: 'kind', value: 'goal' })
    await nextTick()
    expect(list.props('items')).toHaveLength(space.length)
    expect(await goalSpent(wrapper)).toBe('Spent 2\u{A0}h · 30K tokens')
  })

  it('hands the board the filter, and takes a mark from the card beside the views', async () => {
    const wrapper = workspace({ routeState: undefined })
    // What the card's label chips call through the surface.
    wrapper.vm.toggleFilter({ facet: 'labels', value: 'ui' })
    await nextTick()
    // The board marks a chip already in the filter as the way back out of it.
    expect(wrapper.getComponent(WorkItemBoard).props('filter')).toEqual({
      text: '',
      labels: ['ui'],
    })
    expect(wrapper.emitted('state')?.at(-1)).toEqual([{ labels: 'ui' }])
  })

  it('reads the filter the address holds, and drops it when the address does', async () => {
    const wrapper = workspace({ view: 'list', routeState: { view: 'list', labels: 'missing' } })
    expect(wrapper.find('.data-empty').exists()).toBe(true)
    expect(wrapper.get('.data-empty').text()).toContain('No work matches this filter.')
    // Back, or a space switch, to an address without a filter.
    await wrapper.setProps({ routeState: { view: 'list' } })
    expect(wrapper.find('.data-empty').exists()).toBe(false)
    expect(wrapper.getComponent(WorkItemList).props('items')).toHaveLength(space.length)
    expect(await goalSpent(wrapper)).toBe('Spent 2\u{A0}h · 30K tokens')
  })
})
