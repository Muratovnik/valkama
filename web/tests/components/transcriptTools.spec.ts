import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

async function conversation(entries: object[], text = '', live = false) {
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
          live,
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

it('renders conversation Markdown and keeps raw markup inert while following a live session', async () => {
  const text =
    '**Decided** to run `test`.\n\n- Review [guide](https://example.org/guide).\n\n<aside>raw words</aside>'
  const wrapper = await conversation([{ id: 'one', kind: 'assistant', text }], '', true)
  try {
    expect(wrapper.get('li strong.rich-strong').text()).toBe('Decided')
    expect(wrapper.get('code').text()).toBe('test')
    expect(wrapper.get('ul li a').attributes('href')).toBe('https://example.org/guide')
    expect(wrapper.text()).toContain('raw words')
    expect(wrapper.find('aside').exists()).toBe(false)
    const status = wrapper.get('.transcript-status')
    expect(status.text()).toBe(i18n.global.t('transcript.active'))
    expect(status.get('svg').classes().join(' ')).toContain('ellipsis')
    expect(status.find('button').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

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
    const states = rows.map((row) =>
      row.get('[data-dimension="transcript-result"]').attributes('data-state'),
    )
    expect(states).toEqual(['received', 'unknown', 'received', 'unknown', 'received'])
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
    expect(disclosure.text()).toContain(i18n.global.t('transcript.input'))
    expect(disclosure.text()).toContain('Read')
    expect(disclosure.attributes('aria-expanded')).toBe('false')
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

it('does not pair ambiguous results or collapse a long message', async () => {
  const pair = 'c'.repeat(24)
  const long = 'Readable text. '.repeat(400)
  const wrapper = await conversation([
    { id: 'call', kind: 'tool', name: 'Read', pair_id: pair },
    { id: 'one', kind: 'result', status: 'ok', pair_id: pair },
    { id: 'two', kind: 'result', status: 'error', pair_id: pair },
    { id: 'reply', kind: 'assistant', text: `${long}**End**` },
  ])
  try {
    expect(wrapper.get('[data-dimension="transcript-result"]').attributes('data-state')).toBe(
      'unknown',
    )
    expect(
      wrapper.get('[data-transcript-entry="one"]').attributes('aria-description'),
    ).toBeUndefined()
    const reply = wrapper.get('[data-transcript-entry="reply"]')
    expect(reply.find('button').exists()).toBe(false)
    expect(reply.get('.transcript-text').text()).toBe(`${long}End`)
    expect(reply.get('.transcript-text strong').text()).toBe('End')
  } finally {
    wrapper.unmount()
  }
})

it('lists each loaded child once and keeps agents of one session distinct', async () => {
  const entries = Array.from({ length: 87 }, (_, i) => ({
    id: String(i),
    name: 'Review',
    kind: 'subagent',
    child: { client: 'claude', session_id: 'parent', agent_id: `child-${i}` },
  }))
  const wrapper = await conversation([...entries, { ...entries[0], id: 'again' }])
  try {
    const panel = wrapper.get('.transcript-children')
    const toggle = panel.get('button')
    expect(toggle.text()).toContain('87')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    const links = panel.findAll('.transcript-child')
    expect(links).toHaveLength(87)
    await links[86].trigger('click')
    expect(wrapper.emitted('child')).toEqual([[entries[86].child, links[86].element]])
  } finally {
    wrapper.unmount()
  }
})
