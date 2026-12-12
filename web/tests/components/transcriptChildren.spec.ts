import { flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import TranscriptChildren from '@/features/session-open/TranscriptChildren.vue'

import { i18n } from '@/shared/i18n/index.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

it('distinguishes children with the same prefix and preserves the exact nested route', async () => {
  const first = {
    client: 'codex',
    session_id: 'parent',
    agent_id: 'same-prefix-12-one',
    via: 'root',
  }
  const second = { ...first, agent_id: 'same-prefix-12-two' }
  const third = { ...first, agent_id: 'other-prefix-123-four' }
  const wrapper = mount(TranscriptChildren, {
    props: {
      entries: [
        { id: 'one', kind: 'subagent', child: first },
        { id: 'two', kind: 'subagent', child: second },
        { id: 'three', kind: 'subagent', child: third },
      ],
      children: [{ target: first, label: 'Check title', last_activity_at: null, ended_at: null }],
    },
    global: { plugins: [i18n] },
  })
  try {
    await flushPromises()
    const buttons = wrapper.get('nav').findAll('button')
    expect(buttons).toHaveLength(3)
    expect(buttons[0].text()).toContain('Check title')
    expect(buttons[0].text()).toContain(first.agent_id)
    expect(buttons[1].text()).toContain(second.agent_id)
    expect(tooltipOf(buttons[0].element)).toBeUndefined()
    expect(tooltipOf(buttons[1].element)).toBeUndefined()
    expect(tooltipOf(buttons[2].element)).toMatchObject({ kind: 'detail', text: third.agent_id })
    await buttons[1].trigger('click')
    expect(wrapper.emitted('child')).toEqual([[second, buttons[1].element]])
  } finally {
    wrapper.unmount()
  }
})
