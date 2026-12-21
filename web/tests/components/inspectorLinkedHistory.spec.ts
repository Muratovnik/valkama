import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorActivity from '@/widgets/work-item-inspector/components/InspectorActivity.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { boardWorkflow } from '../fixtures/board.ts'
import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { mountInspector, useInspectorHarness } from '../support/inspectorHarness.ts'
import { root } from '../support/threadCard.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

function linkedItem() {
  const item = workItemFixture('Linked transition', 1)
  const unproved = { state: 'unconfirmed', source: null, session_id: null, agent_id: null } as const
  item.comments = [root(3)]
  item.events = [
    {
      action: 'transitioned',
      at: '2026-10-23T12:00:00Z',
      detail: 'review: check labels',
      author: 'A',
      identity: unproved,
      related: { event_id: 619, comment_id: 3 },
    },
    {
      action: 'transitioned',
      at: '2026-10-19T12:00:00Z',
      detail: 'ready: 619',
      author: 'B',
      identity: unproved,
    },
  ]

  return item
}
describe('linked transitions', () => {
  useInspectorHarness()
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  it('finds the visible day and linked number without treating hidden keys as terms', async () => {
    const item = linkedItem()
    const wrapper = mount(InspectorActivity, {
      props: { item },
      global: { plugins: [createAppI18n('ru')] },
    })
    const query = wrapper.getComponent(VTextInput)
    expect(wrapper.findAll('li')).toHaveLength(2)
    for (const term of ['23 октября', '619', '№619']) {
      await query.setValue(term)
      expect(wrapper.findAll('li')).toHaveLength(1)
      expect(wrapper.get('li').text()).toContain('№619')
    }
    await query.setValue('activity.transitioned')
    expect(wrapper.findAll('li')).toHaveLength(0)
    wrapper.unmount()
  })

  it('opens the same renamed transition from discussion in history', async () => {
    const item = linkedItem()
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.error()))
    const workflow = {
      ...boardWorkflow,
      states: boardWorkflow.states.map((state) =>
        state.key === 'dev'
          ? { ...state, key: 'review', category: 'review' as const, name: 'Приёмка' }
          : state,
      ),
    }
    const wrapper = mountInspector(item, { workflow })
    await flushPromises()
    await getButton(wrapper, 'State changed to “Приёмка” · #619').trigger('click')
    await getButton(wrapper, 'Show in history').trigger('click')
    const page = wrapper.getComponent(InspectorActivity)
    expect(page.findAll('li')).toHaveLength(1)
    expect(page.get('li').text()).toContain('Приёмка: check labels')
    expect(page.get('li').text()).toContain('#619')
    wrapper.unmount()
  })
})
