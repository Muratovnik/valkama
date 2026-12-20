import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import InspectorExecutorQuestions from '@/widgets/work-item-inspector/components/InspectorExecutorQuestions.vue'

import { sendExecutorQuestion } from '@/shared/api/inputRequestApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { requestEntry } from '../support/inputRequests.ts'

vi.mock('@/shared/api/inputRequestApi.ts', () => ({
  fetchExecutorQuestions: async () => ({ items: [], next_offset: null }),
  sendExecutorQuestion: vi.fn(),
}))

function assigned(name: string, session: string) {
  const item = workItemFixture('Check the figures', 1)
  item.claim = {
    holder: `${name} (session ${session})`,
    session_id: session,
    agent_id: null,
    state: 'live',
    source: 'hook',
    acquired_at: null,
    last_seen: null,
    expires_at: null,
    executor: {
      session,
      agent: null,
      opened_in: '',
      opened_host: '',
      family: 'other',
      state: 'live',
    },
  }
  return item
}

it('keeps the chosen recipient through refreshes and compares it with the latest executor', async () => {
  const first = '00000000-0000-4000-8000-000000000080'
  const next = '00000000-0000-4000-8000-000000000081'
  const last = '00000000-0000-4000-8000-000000000082'
  const wrapper = mount(InspectorExecutorQuestions, {
    props: { item: assigned('Sam', first), refreshToken: 0, target: requestEntry().target },
    global: { plugins: [createAppI18n('en')] },
  })
  await flushPromises()
  await getButton(wrapper, 'Ask the executor').trigger('click')
  const draft = wrapper.get('textarea')
  await draft.setValue('Are the figures final?')
  const send = getButton(wrapper, 'Send question')
  await wrapper.setProps({ item: assigned('Sam', first) })
  expect(send.attributes('disabled')).toBeUndefined()
  await wrapper.setProps({ item: assigned('Lee', next) })
  await wrapper.setProps({ item: assigned('Ada', last) })
  const change = wrapper.get('[role="alert"]')
  expect(change.text()).toContain('Sam')
  expect(change.text()).toContain(first)
  expect(change.text()).toContain('Ada')
  expect(change.text()).toContain(last)
  expect(change.text()).not.toContain(next)
  expect(send.attributes('disabled')).toBeDefined()
  await wrapper.get('form').trigger('submit')
  await getButton(wrapper, 'Use current executor').trigger('click')
  expect(sendExecutorQuestion).not.toHaveBeenCalled()
  expect(draft.element.value).toBe('Are the figures final?')
  expect(wrapper.text()).toContain(last)
  expect(wrapper.text()).not.toContain(first)
  expect(send.attributes('disabled')).toBeUndefined()
})
