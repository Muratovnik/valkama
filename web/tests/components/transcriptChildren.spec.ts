import { flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import TranscriptChildren from '@/features/session-open/TranscriptChildren.vue'

import { i18n } from '@/shared/i18n/index.ts'

it('distinguishes children with the same prefix and preserves the exact nested route', async () => {
  const first = {
    client: 'codex',
    session_id: 'parent',
    agent_id: 'same-prefix-12-one',
    via: 'root',
  }
  const second = { ...first, agent_id: 'same-prefix-12-two' }
  const wrapper = mount(TranscriptChildren, {
    props: {
      entries: [
        { id: 'one', kind: 'subagent', child: first },
        { id: 'two', kind: 'subagent', child: second },
      ],
      children: [{ target: first, label: 'Check title', last_activity_at: null, ended_at: null }],
    },
    global: { plugins: [i18n] },
  })
  try {
    await flushPromises()
    const buttons = wrapper.get('nav').findAll('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0].text()).toContain('Check title')
    expect(buttons[0].text()).toContain(first.agent_id)
    expect(buttons[1].text()).toContain(second.agent_id)
    await buttons[1].trigger('click')
    expect(wrapper.emitted('child')).toEqual([[second, buttons[1].element]])
  } finally {
    wrapper.unmount()
  }
})
