import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptCall from '@/features/session-open/TranscriptCall.vue'

import { i18n } from '@/shared/i18n/index.ts'

import { mountConversation, page, serveTranscript } from '../support/transcriptConversation.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

async function conversation(entries: object[], text = '') {
  const load = serveTranscript(
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(page(entries, null, 'tail', false)))
      .mockResolvedValueOnce(Response.json({ text, truncated: true })),
  )
  const wrapper = mountConversation()
  await flushPromises()
  const row = (id: string) => wrapper.get(`[data-transcript-entry="${id}"]`)
  const outcome = (id: string) =>
    row(id)
      .findAll('[data-dimension="transcript-result"]')
      .map((sign) => sign.attributes('data-state'))
  const order = () =>
    wrapper
      .findAll('[data-transcript-entry]')
      .map((entry) => entry.attributes('data-transcript-entry'))
  return { wrapper, load, row, outcome, order }
}

it('distinguishes consecutive exec calls without opening their private input', async () => {
  const { wrapper, load, row } = await conversation([
    { id: 'a', kind: 'tool', name: 'exec', at: '2026-07-14T08:32:01Z', detail_token: 'a' },
    {
      id: 'b',
      kind: 'tool',
      name: 'exec',
      text: '  ',
      at: '2026-07-14T08:32:12Z',
      detail_token: 'b',
    },
    { id: 'c', kind: 'tool', name: 'exec_command', text: 'Inspect labels', detail_token: 'c' },
  ])
  try {
    const calls = ['a', 'b', 'c'].map((id) => row(id))
    expect(calls[0].text()).toContain(':01')
    expect(calls[1].text()).toContain(':12')
    expect(calls[2].text()).toContain('Inspect labels')
    expect(load).toHaveBeenCalledTimes(1)
  } finally {
    wrapper.unmount()
  }
})

it('pairs a non-adjacent result by its whole identifier even if the short ones coincide', async () => {
  const first = 'a'.repeat(24)
  const second = first.slice(0, 8) + 'b'.repeat(16)
  const name = `tool_${'long_name_'.repeat(20)}`
  const { wrapper, row, outcome, order } = await conversation([
    { id: '1', kind: 'tool', name, pair_id: first },
    { id: '2', kind: 'tool', name: 'Sleep', pair_id: second },
    { id: '3', kind: 'result', pair_id: first },
    { id: '4', kind: 'tool', name: 'Read', pair_id: second },
    { id: '5', kind: 'result', pair_id: second },
  ])
  try {
    expect(order()).toEqual(['1', '2', '4', '5'])
    expect(row('1').text()).toContain(name)
    expect(row('1').attributes('data-transcript-result')).toBe('3')
    expect(row('5').text()).not.toContain('Read')
    expect(['1', '2', '4', '5'].map((id) => outcome(id))).toEqual([
      [],
      ['unknown'],
      ['unknown'],
      [],
    ])
  } finally {
    wrapper.unmount()
  }
})

it('keeps an adjacent call and its failed output together and reads only on demand', async () => {
  const pair = 'abcdef01'.repeat(3)
  const { wrapper, load, row, order } = await conversation(
    [
      { id: 'a', kind: 'tool', name: 'Search', pair_id: pair, detail_token: 'query' },
      { id: 'b', kind: 'result', pair_id: pair, status: 'error', detail_token: 'log' },
    ],
    'pattern',
  )
  try {
    load.mockResolvedValueOnce(Response.json({ text: '<em>no match</em>', truncated: false }))
    const call = row('a')
    expect(order()).toEqual(['a'])
    expect(call.text()).toContain('Search')
    expect(call.text()).toContain(i18n.global.t('transcript.error'))
    expect(call.text()).not.toContain(pair)
    expect(load).toHaveBeenCalledTimes(1)
    const disclosure = call.get('button')
    await disclosure.trigger('click')
    await flushPromises()
    expect(load).toHaveBeenCalledTimes(3)
    const parts = call.findAll('pre')
    expect(parts.map((part) => part.element.textContent)).toEqual(['pattern', '<em>no match</em>'])
    expect(call.find('em').exists()).toBe(false)
    expect(parts.map((part) => part.attributes('aria-label'))).toEqual([
      i18n.global.t('transcript.input'),
      i18n.global.t('transcript.output'),
    ])
    await disclosure.trigger('click')
    expect(call.find('pre').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('keeps the words, the tool and the time of a call apart, and its frame names the tool', async () => {
  const { wrapper, load, row } = await conversation([
    {
      id: 'a',
      kind: 'tool',
      name: 'mcp__catalog__find_page',
      text: 'Look for the menu',
      at: '2026-07-14T08:32:54Z',
      detail_token: 'a',
    },
  ])
  try {
    expect(row('a').get('[data-transcript-call]').text()).toBe('Look for the menu')
    expect(row('a').get('.call-tool').text()).toBe('catalog · find_page')
    expect(row('a').get('time').text()).toContain(':54')
    await row('a').get('button').trigger('click')
    expect(row('a').get('.call-tool').classes()).toContain('visually-hidden')
    expect(row('a').get('.call-head').text()).toBe('catalog · find_page')
    expect(load).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
  }
})

it('reads the words of a call without their marks, and a pattern as it was given', async () => {
  const { wrapper, row } = await conversation([
    { id: 'words', kind: 'tool', name: 'Agent', text: 'Review the **export** of `dates`' },
    { id: 'pattern', kind: 'tool', name: 'Glob', text: 'src/**/*.ts and __init__' },
  ])
  try {
    const words = (id: string) => row(id).get('[data-transcript-call]').text()
    expect(words('words')).toBe('Review the export of dates')
    expect(words('pattern')).toBe('src/**/*.ts and __init__')
  } finally {
    wrapper.unmount()
  }
})

it.each([
  ['2026-07-14T08:32:00.400Z', 'Bash'],
  ['2026-07-14T08:32:41Z', 'BashTook 41\u{A0}s'],
  ['2026-07-14T08:34:05Z', 'BashTook 2\u{A0}min'],
])('says how long a call took once it is a second or more: answered at %s', async (at, head) => {
  const pair = 'ab'.repeat(12)
  const { wrapper, row } = await conversation([
    {
      id: 'a',
      kind: 'tool',
      name: 'Bash',
      text: 'Run the checks',
      at: '2026-07-14T08:32:00Z',
      pair_id: pair,
      detail_token: 'a',
    },
    { id: 'b', kind: 'result', at, pair_id: pair },
  ])
  try {
    await row('a').get('button').trigger('click')
    expect(row('a').get('.call-head').text()).toBe(head)
  } finally {
    wrapper.unmount()
  }
})

it('lays out what a tool gave back as JSON and copies it as it was given', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const source = '{"pages":[1,2],"note":"first\\nsecond"}'
  const { wrapper } = await conversation(
    [{ id: 'one', kind: 'result', name: 'mcp__catalog__find_page', detail_token: 'out' }],
    source,
  )
  try {
    await wrapper.get('button[aria-expanded]').trigger('click')
    await flushPromises()
    const log = wrapper.get('pre')
    expect(log.element.textContent).toBe(
      '{\n  "pages": [\n    1,\n    2\n  ],\n  "note": "first\n    second"\n}',
    )
    expect(log.findAll('[data-syntax="name"]').map((part) => part.text())).toEqual([
      '"pages"',
      '"note"',
    ])
    await wrapper.get('button[aria-label="Copy tool output"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith(source)
  } finally {
    wrapper.unmount()
  }
})

it('opens only a call the journal keeps more about', async () => {
  const { wrapper, row } = await conversation([
    { id: 'kept', kind: 'tool', name: 'Read', text: 'Read the notes', detail_token: 'kept' },
    { id: 'bare', kind: 'tool', name: 'Read', text: 'Read the menu' },
  ])
  try {
    expect(row('kept').get('button').attributes('aria-expanded')).toBe('false')
    expect(row('bare').get('[data-transcript-call]').text()).toBe('Read the menu')
    expect(row('bare').find('button').exists()).toBe(false)
    expect(row('bare').find('[aria-expanded]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('leaves missing, ambiguous and mismatched pairs in chronological order', async () => {
  const pair = 'b'.repeat(24)
  const { wrapper, row, outcome, order } = await conversation([
    { id: 'a', kind: 'tool', name: 'First' },
    { id: 'b', kind: 'result', status: 'ok' },
    { id: 'c', kind: 'tool', name: 'Second', pair_id: pair },
    { id: 'd', kind: 'result', name: 'Different', pair_id: pair },
    { id: 'e', kind: 'tool', name: 'Third', pair_id: 'a'.repeat(24) },
    { id: 'f', kind: 'result', pair_id: 'a'.repeat(24) },
    { id: 'g', kind: 'result', pair_id: 'a'.repeat(24) },
  ])
  try {
    expect(order()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(outcome('a')).toEqual(['unknown'])
    expect(outcome('c')).toEqual(['unknown'])
    expect(row('d').text()).toContain('Different')
    expect(row('d').text()).not.toContain('Second')
  } finally {
    wrapper.unmount()
  }
})

it('names a question put to the reader as one, and says that it waits for the answer', () => {
  const entry = { id: 'ask', kind: 'tool' as const, name: 'AskUserQuestion' }
  const wrapper = mount(TranscriptCall, {
    props: { row: { entry, key: 'ask', waiting: true }, target: { session_id: 'fiction' } },
    global: { plugins: [i18n] },
  })
  expect(wrapper.text()).toContain('Question to you')
  expect(wrapper.text()).toContain('Awaiting your answer')
  expect(wrapper.text()).not.toContain('AskUserQuestion')
  wrapper.unmount()
})

it('adds the output to an open call when its result arrives', async () => {
  const load = serveTranscript(
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ text: 'query text', truncated: false }))
      .mockResolvedValueOnce(Response.json({ text: 'late output', truncated: false })),
  )
  const entry = { id: 'first', kind: 'tool' as const, detail_token: 'question' }
  const wrapper = mount(TranscriptCall, {
    props: { row: { entry, key: 'first', waiting: true }, target: { session_id: 'fiction' } },
    global: { plugins: [i18n] },
  })
  try {
    expect(wrapper.text()).toContain('Waiting for result')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('pre').text()).toBe('query text')
    const input = wrapper.get('pre').element
    await wrapper.setProps({
      row: {
        entry,
        key: 'first',
        waiting: false,
        result: { id: 'second', kind: 'result', status: 'error', detail_token: 'answer' },
      },
    })
    await flushPromises()
    expect(load).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain(i18n.global.t('transcript.error'))
    expect(wrapper.text()).not.toContain('Waiting for result')
    expect(wrapper.findAll('pre').map((part) => part.text())).toEqual(['query text', 'late output'])
    expect(wrapper.get('pre').element).toBe(input)
  } finally {
    wrapper.unmount()
  }
})

it.each([
  [
    'Bash',
    'rg --fixed-strings "<a> $name" \\\n  --hidden | head -n 2\n',
    '--fixed-strings',
    '"<a> $name"',
  ],
  [
    'PowerShell',
    "Get-Item -Path 'a''b <tag>' `\r\n  | Format-List -Property Name",
    '-Path',
    "'a''b <tag>'",
  ],
])(
  'marks the visible %s input and copies the original characters',
  async (name, command, flag, value) => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { wrapper, load } = await conversation(
      [{ id: 'tool', kind: 'tool', name, detail_token: 'input' }],
      command,
    )
    try {
      expect(load).toHaveBeenCalledTimes(1)
      const disclosure = wrapper.get('button[aria-expanded]')
      await disclosure.trigger('click')
      await flushPromises()
      const log = wrapper.get('pre')
      expect(log.element.textContent).toBe(`$ ${command}`)
      expect(log.get('[aria-hidden="true"]').text()).toBe('$')
      expect(log.get('[data-syntax="option"]').text()).toBe(flag)
      expect(log.get('[data-syntax="string"]').text()).toBe(value)
      expect(log.get('[data-syntax="operator"]').text()).toBe('|')
      expect(log.find('a, tag').exists()).toBe(false)
      await wrapper.get('button[aria-label="Copy tool input"]').trigger('click')
      expect(writeText).toHaveBeenCalledWith(command)
      expect(load).toHaveBeenCalledTimes(2)
      await disclosure.trigger('click')
      expect(wrapper.find('pre').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  },
)

it('keeps shell-looking output inert even when the name identifies a shell', async () => {
  const output = 'echo --no-color "text" | grep -q result'
  const { wrapper } = await conversation(
    [{ id: 'one', kind: 'result', name: 'Bash', detail_token: 'out' }],
    output,
  )
  try {
    await wrapper.get('button[aria-expanded]').trigger('click')
    await flushPromises()
    expect(wrapper.get('pre').element.textContent).toBe(output)
    expect(wrapper.find('[data-syntax]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('opens tool input as plain keyboard-scrollable text and clears it on close', async () => {
  const text = `<a href="https://example.com">Example</a>\n${'x'.repeat(100_000)}`
  const { wrapper } = await conversation(
    [{ id: 'call', kind: 'tool', name: 'Read', detail_token: 'sample', truncated: true }],
    text,
  )
  try {
    const disclosure = wrapper.get('button')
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
    expect(log.find('[data-syntax]').exists()).toBe(false)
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

it('keeps ambiguous results independent and preserves the full Markdown source', async () => {
  const pair = 'c'.repeat(24)
  const long = 'Readable text. '.repeat(400)
  const { wrapper, row, outcome } = await conversation([
    { id: 'call', kind: 'tool', name: 'Read', pair_id: pair },
    { id: 'one', kind: 'result', status: 'ok', pair_id: pair },
    { id: 'two', kind: 'result', status: 'error', pair_id: pair },
    { id: 'reply', kind: 'assistant', text: `${long}**End**` },
  ])
  try {
    expect(outcome('call')).toEqual(['unknown'])
    expect(outcome('one')).toEqual([])
    expect(outcome('two')).toEqual(['error'])
    const reply = row('reply')
    expect(reply.get('.message-text').text()).toBe(`${long}End`)
    expect(reply.get('.message-text strong').text()).toBe('End')
  } finally {
    wrapper.unmount()
  }
})
