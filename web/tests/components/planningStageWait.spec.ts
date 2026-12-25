import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import PlanningWorkspace from '@/pages/planning/PlanningWorkspace.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { boardGoal, boardItem, boardWorkflow } from '../fixtures/board.ts'
import { emptyChain } from '../fixtures/chain.ts'
import { goalRow, serveGoalVolumes } from '../support/volumesDouble.ts'

vi.mock('@/pages/planning/utils/graphView.ts', () => ({
  graphView: { component: { render: () => null }, ready: { value: true }, prefetch() {} },
}))

function workspace(
  props: { view: 'kanban' | 'list'; reading?: boolean; writable?: boolean },
  items = [boardItem(12, 'backlog')],
) {
  return mount(PlanningWorkspace, {
    attachTo: document.body,
    props: {
      model: {
        interface_version: 'valkama-planning-read-model',
        planning_spaces: [],
        planning_space: null,
        workflow: boardWorkflow,
        work_items: items,
        links: [],
        stale_claims: [],
      },
      routeState: undefined,
      stale: false,
      stateBytes: 2048,
      version: 1,
      viewPlace: 'scope:MAIN',
      writable: false,
      ...props,
    },
    global: { plugins: [createAppI18n('en')] },
  })
}

it('cancels the queued form with Escape while the workspace is still loading', async () => {
  const wrapper = workspace({ view: 'kanban', reading: true, writable: true })
  await wrapper.setProps({ creating: true })
  await wrapper.get('.workspace-action').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('cancel-create')).toHaveLength(1)
  wrapper.unmount()
})

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([
  { view: 'kanban', wait: 'reading', field: '.work-item-board' },
  { view: 'list', wait: 'reading', field: '.work-item-list' },
  { view: 'kanban', wait: 'chainPending', field: '.work-item-board' },
  { view: 'list', wait: 'chainPending', field: '.work-item-list' },
] as const)(
  'does not reveal $view during the minimum $wait presentation',
  async ({ view, wait, field }) => {
    const wrapper = workspace({ view, reading: wait === 'reading' })
    const waiting = () => wrapper.find('.workspace-stage [data-part="wait-mark"]').exists()
    const visible = () => wrapper.findAll(field).some((node) => node.isVisible())
    try {
      if (wait === 'chainPending') await wrapper.setProps({ chainPending: true })
      vi.advanceTimersByTime(LOADING_DELAY_MS)
      await nextTick()
      expect(waiting()).toBe(true)
      expect(visible()).toBe(false)
      await wrapper.setProps({ [wait]: false })
      vi.advanceTimersByTime(LOADING_MIN_SHOWN_MS - 1)
      await nextTick()
      expect(waiting()).toBe(true)
      expect(visible()).toBe(false)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(waiting()).toBe(false)
      expect(visible()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  },
)

it.each([
  { duration: LOADING_DELAY_MS - 1, move: 'none' },
  { duration: LOADING_DELAY_MS, move: 'none' },
  { duration: LOADING_DELAY_MS, move: 'pointer' },
  { duration: LOADING_DELAY_MS, move: 'Tab' },
] as const)(
  'respects a $move focus move after returning from a $duration ms chain read',
  async ({ duration, move }) => {
    const wrapper = workspace({ view: 'kanban' })
    const pane = wrapper.get<HTMLElement>('.workspace').element
    pane.dataset.workspacePanel = 'board'
    pane.dataset.workspaceActive = 'true'
    const sidebar = document.createElement('button')
    document.body.append(sidebar)
    try {
      const tile = wrapper.get<HTMLButtonElement>('.tile-open')
      // Let the first focus event bubble past listeners installed at mount on this fake clock.
      vi.advanceTimersByTime(1)
      tile.element.focus()
      expect(document.activeElement).toBe(tile.element)
      await wrapper.setProps({
        view: 'graph',
        routeState: { view: 'graph', chain: 'MAIN-12' },
        chainPending: true,
      })
      vi.advanceTimersByTime(duration)
      await nextTick()
      const back = wrapper.get<HTMLButtonElement>('.workspace-return')
      back.element.focus()
      await back.trigger('click')
      await wrapper.setProps({ view: 'kanban', routeState: undefined, chainPending: false })
      if (duration >= LOADING_DELAY_MS) {
        expect(tile.isVisible()).toBe(false)
        expect(document.activeElement).not.toBe(tile.element)
        if (move !== 'none') {
          if (move === 'pointer')
            sidebar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
          else
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
          sidebar.focus()
          expect(document.activeElement).toBe(sidebar)
        }
        vi.advanceTimersByTime(LOADING_MIN_SHOWN_MS)
        await nextTick()
      }
      await nextTick()
      expect(wrapper.get('.tile-open').element).toBe(tile.element)
      expect(tile.isVisible()).toBe(true)
      expect(document.activeElement).toBe(move === 'none' ? tile.element : sidebar)
    } finally {
      sidebar.remove()
      wrapper.unmount()
    }
  },
)

it('pauses staged goal reads and list shortcuts while a chain covers the list', async () => {
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(36)
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: (text: string) => ({ width: text.length }),
  } as unknown as CanvasRenderingContext2D)
  const goals = Array.from({ length: 60 }, (_, index) => boardGoal(index + 10))
  const reads = serveGoalVolumes(
    goals.map((goal) => goalRow({ reference: goal.reference, id: goal.work_item_id })),
  )
  const wrapper = workspace({ view: 'list', writable: true }, goals)
  try {
    await flushPromises()
    const initial = reads.flat()
    expect(initial.length).toBeGreaterThan(0)
    expect(initial.length).toBeLessThan(goals.length)
    await wrapper.setProps({
      view: 'graph',
      routeState: { view: 'graph', chain: 'MAIN-384' },
      chain: emptyChain('MAIN-384'),
    })
    expect(wrapper.get('.work-item-list').isVisible()).toBe(false)
    expect(wrapper.get('.work-item-list-frame').attributes('inert')).toBeDefined()
    const find = new KeyboardEvent('keydown', {
      key: 'f',
      code: 'KeyF',
      ctrlKey: true,
      cancelable: true,
    })
    window.dispatchEvent(find)
    expect(find.defaultPrevented).toBe(false)
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(reads.flat()).toEqual(initial)
    await wrapper.get('.workspace-return').trigger('click')
    await wrapper.setProps({ view: 'list', routeState: undefined, chain: null })
    await flushPromises()
    expect(reads.flat().some((id) => !initial.includes(id))).toBe(true)
  } finally {
    wrapper.unmount()
    height.mockRestore()
    canvas.mockRestore()
  }
})

it('keeps the original list row mounted until the restored chain finishes reading', async () => {
  const wrapper = workspace({ view: 'list' })
  try {
    // The rows stand once the list has read its own width, a flush after its outline goes.
    await nextTick()
    const state = { view: 'list', chain: 'MAIN-12', chain_scope: 'tree', query: 'MAIN-12' }
    await wrapper.setProps({ routeState: state })
    const row = wrapper.get<HTMLElement>('.list-open')
    vi.advanceTimersByTime(1)
    row.element.focus()
    await wrapper.setProps({
      view: 'graph',
      routeState: { ...state, view: 'graph', chain_scope: 'chain' },
    })
    const back = wrapper.get<HTMLButtonElement>('.workspace-return')
    back.element.focus()
    await back.trigger('click')
    await wrapper.setProps({ view: 'list', routeState: state, chainPending: true })
    expect(wrapper.get('.list-open').element).toBe(row.element)
    expect(row.isVisible()).toBe(false)
    await wrapper.setProps({ chainPending: false })
    await nextTick()
    expect(row.isVisible()).toBe(true)
    expect(document.activeElement).toBe(row.element)
  } finally {
    wrapper.unmount()
  }
})
