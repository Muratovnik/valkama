import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'

import { getButton, stateOf, workItemFixture } from '../fixtures/workItem.ts'
import {
  choose,
  DONE,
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
const READY = {
  state_id: '00000000-0000-4000-8000-000000000024',
  key: 'queue',
  name: 'Queue',
  category: 'ready',
  is_terminal: false,
} as const

function transitionWorkflow(item: WorkItem): PlanningWorkflow {
  const from = stateOf(item)
  const others = [REVIEW, BLOCKED, READY].filter((state) => state.state_id !== from.state_id)
  return {
    workflow_id: 'workflow',
    name: 'Task workflow',
    initial_state_id: from.state_id,
    states: [from, ...others].map((state, position) => ({ ...state, position })),
    transitions: others.map((state) => ({ from: from.state_id, to: state.state_id })),
  }
}

const transitions = (writes: ReturnType<typeof serveWrites>) =>
  writes.filter((write) => write.path === '/api/planning/work-item/transition')

describe('manual inspector transitions', () => {
  useInspectorHarness()

  it('asks before closing a finished task and cancels without sending anything', async () => {
    const item = {
      ...workItemFixture('Ready to finish', 4),
      summary: { done: 'Shipped', next: 'None' },
    }
    const writes = serveWrites({
      '/api/planning/work-item/transition': () =>
        json({ ...item, open: false, state: DONE, revision: 5 }),
    })
    const wrapper = mountInspector(item)
    await flushPromises()
    await choose(wrapper, 'done')
    expect(writes).toHaveLength(0)
    expect(wrapper.get('.state-move-prompt').text()).toContain('Close QA-320 as “Done”?')
    await wrapper.get('.state-move-prompt .confirm-cancel').trigger('click')
    expect(writes).toHaveLength(0)
    await choose(wrapper, 'done')
    await wrapper.get('.state-move-prompt .confirm-go').trigger('click')
    await flushPromises()
    expect(transitions(writes).map(({ body }) => body)).toEqual([
      { author: 'user', id: item.reference, state: 'done', expected_revision: 4 },
    ])
    wrapper.unmount()
  })

  it('refuses a close with open conditions at once, in Russian, and leads to them', async () => {
    const item = {
      ...workItemFixture('Close me', 4),
      checklist: [
        {
          id: '00000000-0000-4000-8000-000000000022',
          text: 'Проверить выгрузку',
          done: false,
          claimed_by: '',
          done_by: '',
          by_previous_holder: false,
        },
      ],
    }
    const message =
      '[checklist] QA-320 has 1 open checklist step(s); tick or reopen them honestly before closing it'
    const writes = serveWrites({
      '/api/planning/work-item/transition': () =>
        json({ error: { code: 'workflow_guard', message } }, 409),
    })
    const wrapper = mountInspector(item, {}, 'ru')
    await flushPromises()
    await choose(wrapper, 'done')
    await flushPromises()
    expect(wrapper.find('.state-move-prompt').exists()).toBe(false)
    expect(transitions(writes).map(({ body }) => body)).toEqual([
      { author: 'user', id: 'QA-320', state: 'done', expected_revision: 4 },
    ])
    const refusal = wrapper.get('.refusal')
    expect(refusal.text()).toContain('Есть невыполненные условия.')
    expect(refusal.text()).not.toContain('checklist')
    expect(getButton(wrapper, 'К условиям')).toBeDefined()
    wrapper.unmount()
  })

  it('keeps the server’s sentence, held to three lines, where a guard has no words', async () => {
    const message = '[new_guard] QA-320 waits for something this build does not know'
    serveWrites({
      '/api/planning/work-item/transition': () =>
        json({ error: { code: 'workflow_guard', message } }, 409),
    })
    const wrapper = mountInspector(workItemFixture('Close me', 4))
    await flushPromises()
    await choose(wrapper, 'done')
    await wrapper.get('.state-move-prompt .confirm-go').trigger('click')
    await flushPromises()
    // The whole of it stays in the document behind the toggle.
    const reason = wrapper.get('.refusal .refusal-reason')
    expect(reason.get('.collapsible-text').classes()).toContain('clamped')
    expect(reason.attributes('style')).toContain('--collapsible-lines: 3')
    expect(reason.text()).toContain('does not know')
    wrapper.unmount()
  })

  it('keeps the original step holder’s revision through a reread and an override', async () => {
    const held = {
      id: '00000000-0000-4000-8000-000000000022',
      text: 'Read the export',
      done: false,
      claimed_by: 'claude',
      done_by: '',
      by_previous_holder: false,
    }
    const item = { ...workItemFixture('A handoff', 4), checklist: [held] }
    const changed = { ...item, revision: 5, checklist: [{ ...held, claimed_by: 'codex' }] }
    const writes = serveWrites({
      '/api/planning/work-item/checklist/tick': (body) => {
        vi.mocked(fetchWorkItem).mockResolvedValue(changed)
        return body.force
          ? json({ error: { code: 'revision_conflict', message: 'A new holder' } }, 409)
          : json({ error: { code: 'invalid_request', message: 'Held by claude' } }, 400)
      },
    })
    const wrapper = mountInspector(item)
    await flushPromises()
    await wrapper.get('button.step').trigger('click')
    await flushPromises()
    await getButton(wrapper, 'Complete anyway').trigger('click')
    expect(wrapper.get('.confirm-strip').text()).toContain('claude holds this condition')
    await wrapper.get('.confirm-strip .confirm-go').trigger('click')
    await flushPromises()
    expect(writes.map(({ body }) => [body.expected_revision, body.force])).toEqual([
      [4, undefined],
      [4, true],
    ])
    expect(wrapper.get('.refusal').text()).toContain('A new holder')
    expect(wrapper.get('button.step').attributes('aria-checked')).toBe('false')
    wrapper.unmount()
  })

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
    {
      from: REVIEW,
      target: READY,
      label: 'What to fix',
      field: 'reason',
      text: 'The third case fails.',
    },
  ])('asks for $label before moving to $target.name', async (move) => {
    const { target, label, field, text, from } = move
    const item = { ...workItemFixture('Move me', 4), ...(from ? { state: from } : {}) }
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
      {
        author: 'user',
        id: item.reference,
        state: target.key,
        expected_revision: 4,
        [field]: text,
      },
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
    const refusal = wrapper.get('.refusal').text()
    expect(refusal).toContain('The work has no executor.')
    expect(refusal).toContain('There is no closing summary')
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
      {
        author: 'user',
        id: item.reference,
        state: REVIEW.key,
        expected_revision: 4,
        to_check: 'Open the export.',
      },
      {
        author: 'user',
        id: item.reference,
        state: REVIEW.key,
        expected_revision: 5,
        to_check: 'Open the export.',
      },
    ])
    expect(wrapper.find('.refusal').exists()).toBe(false)
    wrapper.unmount()
  })
})
