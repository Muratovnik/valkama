import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import { transcriptBranches } from '@/features/session-open/transcriptBranches.ts'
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
      branches: transcriptBranches(
        [{ target: first, label: 'Check title', last_activity_at: null, ended_at: null }],
        [
          { id: 'one', kind: 'subagent', child: first },
          { id: 'two', kind: 'subagent', child: second },
          { id: 'three', kind: 'subagent', child: third },
        ],
      ),
    },
    global: { plugins: [i18n] },
  })
  try {
    await flushPromises()
    const toggle = wrapper.get('button[aria-expanded]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('nav').exists()).toBe(false)
    await toggle.trigger('click')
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

it('uses the latest valid mention of an unrecorded child without overriding session data', () => {
  const target = { client: 'codex', session_id: 'parent', agent_id: 'worker' }
  const last = '2026-02-01T04:05:00Z'
  const entries = ['2026-02-01T03:00:00Z', last, 'invalid', '2026-02-01T04:00:00Z'].map(
    (at, id) => ({
      id: String(id),
      kind: 'subagent' as const,
      child: target,
      at,
    }),
  )
  const recorded = { target, label: 'Review', last_activity_at: null, ended_at: last }
  expect([...transcriptBranches([], entries).values()]).toMatchObject([{ last_activity_at: last }])
  expect([...transcriptBranches([recorded], entries).values()]).toMatchObject([recorded])
})

it('lists each loaded child once and keeps agents of one session distinct', async () => {
  const entries = Array.from({ length: 87 }, (_, i) => ({
    id: String(i),
    name: 'Review',
    kind: 'subagent' as const,
    child: { client: 'claude', session_id: 'parent', agent_id: `child-${i}` },
  }))
  const wrapper = mount(TranscriptChildren, {
    props: {
      active: true,
      branches: transcriptBranches([], [...entries, { ...entries[0], id: 'again' }]),
    },
    global: { plugins: [createPinia(), i18n] },
  })
  try {
    const panel = wrapper
    const toggle = panel.get('button')
    expect(toggle.text()).toContain('87')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(panel.find('nav').exists()).toBe(false)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const links = panel.get('nav').findAll('button')
    expect(links).toHaveLength(87)
    await links[86].trigger('click')
    expect(wrapper.emitted('child')).toEqual([[entries[86].child, links[86].element]])
  } finally {
    wrapper.unmount()
  }
})
