import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

async function conversation(entries: object[], text = '') {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          state: 'ready',
          entries,
          before: null,
          after: 'tail',
          live: false,
          skipped: 0,
        }),
      )
      .mockResolvedValueOnce(Response.json({ text, truncated: true })),
  )
  const wrapper = mount(TranscriptConversation, {
    props: { target: { client: 'claude', session_id: 'fiction' }, active: true },
    global: { plugins: [i18n] },
  })
  await flushPromises()
  return wrapper
}

it('keeps the tool of a non-adjacent result even if the short identifiers coincide', async () => {
  const first = 'a'.repeat(24)
  const second = first.slice(0, 8) + 'b'.repeat(16)
  const name = `tool_${'long_name_'.repeat(20)}`
  const wrapper = await conversation([
    { id: '1', kind: 'tool', name, pair_id: first },
    { id: '2', kind: 'tool', name: 'Sleep', pair_id: second },
    { id: '3', kind: 'result', pair_id: first },
    { id: '4', kind: 'tool', name: 'Read', pair_id: second },
    { id: '5', kind: 'result', pair_id: second },
  ])
  try {
    const rows = wrapper.findAll('li')
    expect(rows).toHaveLength(5)
    expect(rows[0]?.text()).toContain(name)
    expect(rows[2]?.text()).toContain(name)
    expect(rows[2]?.text()).not.toContain('Sleep')
    expect(rows[4]?.text()).not.toContain('Read')
    expect(rows[4]?.attributes('aria-description')).toBeUndefined()
  } finally {
    wrapper.unmount()
  }
})

it('opens tool input as plain keyboard-scrollable text and clears it on close', async () => {
  const text = `<a href="https://example.com">Example</a>\n${'x'.repeat(100_000)}`
  const wrapper = await conversation(
    [{ id: 'call', kind: 'tool', name: 'Read', detail_token: 'sample', truncated: true }],
    text,
  )
  try {
    const disclosure = wrapper.get('button')
    expect(disclosure.text()).toBe(i18n.global.t('transcript.input'))
    expect(wrapper.find('pre').exists()).toBe(false)
    await disclosure.trigger('click')
    await flushPromises()
    const log = wrapper.get('pre')
    expect(log.attributes('tabindex')).toBe('0')
    expect(log.attributes('aria-label')).toBe(i18n.global.t('transcript.input'))
    expect(log.element.textContent).toBe(text)
    expect(log.find('a').exists()).toBe(false)
    expect(wrapper.findAll('small').map((label) => label.text())).toEqual([
      i18n.global.t('transcript.clipped'),
    ])
    await disclosure.trigger('click')
    expect(wrapper.find('pre').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(text)
  } finally {
    wrapper.unmount()
  }
})
