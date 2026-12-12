import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'

import { getButton, stateOf, workItemFixture } from '../fixtures/workItem.ts'
import {
  choose,
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'

vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})

vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const SUMMARY_REFUSAL =
  '[summary] QA-320 has no closing summary; record what was done and what comes next before closing it'

const transitionPath = '/api/planning/work-item/transition'
const REVIEW = {
  state_id: '00000000-0000-4000-8000-000000000022',
  key: 'verification',
  name: 'Verification',
  category: 'review',
  is_terminal: false,
} as const
const BLOCKED = {
  state_id: '00000000-0000-4000-8000-000000000023',
  key: 'waiting-vendor',
  name: 'Waiting for vendor',
  category: 'blocked',
  is_terminal: false,
} as const

function transitionWorkflow(item: WorkItem): PlanningWorkflow {
  const from = stateOf(item)
  return {
    workflow_id: 'workflow',
    name: 'Task workflow',
    initial_state_id: from.state_id,
    states: [
      { ...from, position: 0 },
      { ...REVIEW, position: 1 },
      { ...BLOCKED, position: 2 },
    ],
    transitions: [REVIEW, BLOCKED].map((state) => ({ from: from.state_id, to: state.state_id })),
  }
}

const transitions = (writes: ReturnType<typeof serveWrites>) =>
  writes.filter((write) => write.path === '/api/planning/work-item/transition')

describe('manual inspector transitions', () => {
  useInspectorHarness()

  it('focuses a requested move field and lets Escape keep the original state', async () => {
    const item = workItemFixture('Review this', 4)
    const writes = serveWrites({})
    const wrapper = mountInspector(item, {
      transitionRequest: REVIEW.key,
      workflow: transitionWorkflow(item),
    })
    await flushPromises()
    const selector = 'textarea[aria-label="What should the owner check?"]'
    const input = wrapper.get(selector)
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.emitted('transition-request-taken')).toHaveLength(1)
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find(selector).exists()).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(writes).toHaveLength(0)
    wrapper.unmount()
  })

  it.each([
    {
      target: REVIEW,
      label: 'What should the owner check?',
      field: 'to_check',
      text: 'Open the export.',
    },
    {
      target: BLOCKED,
      label: 'External reason for blocking',
      field: 'reason',
      text: 'Waiting for the vendor.',
    },
  ])('asks for $field before moving to $target.name', async ({ target, label, field, text }) => {
    const item = workItemFixture('Move me', 4)
    const writes = serveWrites({
      [transitionPath]: () => {
        const moved = { ...item, state: target, revision: 5 }
        vi.mocked(fetchWorkItem).mockResolvedValue(moved)
        return json(moved)
      },
    })
    const wrapper = mountInspector(item, { workflow: transitionWorkflow(item) })
    await flushPromises()
    await choose(wrapper, target.key)
    const input = wrapper.get(`textarea[aria-label="${label}"]`)
    await input.setValue('   ')
    await getButton(wrapper, 'Move').trigger('click')
    expect(wrapper.get('[role="alert"]').text()).toContain('Enter')
    expect(writes).toHaveLength(0)

    await input.setValue(` ${text} `)
    await getButton(wrapper, 'Move').trigger('click')
    await flushPromises()
    expect(transitions(writes).map(({ body }) => body)).toEqual([
      { author: 'user', id: item.reference, state: target.key, [field]: text },
    ])
    expect(wrapper.find(`textarea[aria-label="${label}"]`).exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the review question and explains a mixed refusal without offering an override', async () => {
    const item = workItemFixture('Review this', 4)
    const writes = serveWrites({
      [transitionPath]: () =>
        json(
          {
            error: {
              code: 'workflow_guard',
              message: '[executor] Claim this work; [summary] Record its outcome',
            },
          },
          409,
        ),
    })
    const wrapper = mountInspector(item, { workflow: transitionWorkflow(item) })
    await flushPromises()
    await choose(wrapper, REVIEW.key)
    const input = wrapper.get<HTMLTextAreaElement>(
      'textarea[aria-label="What should the owner check?"]',
    )
    await input.setValue('Open the export.')
    await getButton(wrapper, 'Move').trigger('click')
    await flushPromises()
    expect(transitions(writes)).toHaveLength(1)
    expect(wrapper.get('.refusal').text()).toContain(
      'Claim this work; [summary] Record its outcome',
    )
    expect(wrapper.text()).not.toContain('Move anyway')
    expect(input.element.value).toBe('Open the export.')
    wrapper.unmount()
  })

  it('carries the review question through the outcome repair', async () => {
    const item = workItemFixture('Review this', 4)
    let reported = false
    const writes = serveWrites({
      [transitionPath]: () => {
        if (!reported)
          return json({ error: { code: 'workflow_guard', message: SUMMARY_REFUSAL } }, 409)
        const moved = { ...item, state: REVIEW, revision: 6 }
        vi.mocked(fetchWorkItem).mockResolvedValue(moved)
        return json(moved)
      },
      '/api/planning/work-item/report': () => {
        reported = true
        return json({ ...item, revision: 5 })
      },
    })
    const wrapper = mountInspector(item, { workflow: transitionWorkflow(item) })
    await flushPromises()
    await choose(wrapper, REVIEW.key)
    await wrapper
      .get('textarea[aria-label="What should the owner check?"]')
      .setValue('Open the export.')
    await getButton(wrapper, 'Move').trigger('click')
    await flushPromises()
    await getButton(wrapper, 'Write the outcome').trigger('click')
    await flushPromises()
    await wrapper.get('textarea[aria-label="What was done"]').setValue('Shipped')
    await wrapper.get('textarea[aria-label="What comes next"]').setValue('Watch it')
    await wrapper.get('.closing-form').trigger('submit')
    await flushPromises()
    expect(transitions(writes).map(({ body }) => body)).toEqual([
      { author: 'user', id: item.reference, state: REVIEW.key, to_check: 'Open the export.' },
      { author: 'user', id: item.reference, state: REVIEW.key, to_check: 'Open the export.' },
    ])
    expect(wrapper.find('.refusal').exists()).toBe(false)
    wrapper.unmount()
  })
})
