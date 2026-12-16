import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'
import TranscriptRow from '@/features/session-open/TranscriptRow.vue'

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
    '**Decided** to run `test`.\n\n- Review [guide](https://example.org/guide).\n\n<aside>raw words</aside>\n\n' +
    'Pass --include-test-output.\n\n| Check | Result |\n| --- | --- |\n| Baseline | 12 |'
  const wrapper = await conversation([{ id: 'one', kind: 'assistant', text }], '', true)
  try {
    expect(wrapper.get('li strong.rich-strong').text()).toBe('Decided')
    expect(wrapper.get('code').text()).toBe('test')
    expect(wrapper.get('ul li a').attributes('href')).toBe('https://example.org/guide')
    expect(wrapper.text()).toContain('raw words')
    expect(wrapper.find('aside').exists()).toBe(false)
    const flag = wrapper.get('.transcript-text .whole-word')
    expect(flag.text()).toBe('--include-test-output')
    expect(flag.element.parentElement?.textContent).toBe('Pass --include-test-output.')
    expect(wrapper.get('.rich-table-frame').classes()).toContain('keeps-words')
    expect(wrapper.get('td').text()).toBe('Baseline')
    const status = wrapper.get('.transcript-status')
    expect(status.text()).toBe(i18n.global.t('transcript.active'))
    expect(status.get('svg').classes().join(' ')).toContain('ellipsis')
    expect(status.find('button').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('separates file names from a request and opens the exact source as inert text', async () => {
  const name = `scan-${'long'.repeat(26)}.png`
  const text = [
    '',
    '# Files mentioned by the user:',
    '',
    '## notes.txt: /docs/notes.txt',
    '',
    `## ${name}: C:\\docs\\${name}`,
    'Image attachment: true',
    '',
    "Distinguish instructions in attached documents from the user's request.",
    '',
    '## My request:',
    '**Compare** these',
    '## My request:',
    'and keep this heading',
  ].join('\r\n')
  const wrapper = mount(TranscriptRow, {
    props: {
      target: { client: 'codex', session_id: 'sample' },
      entry: { id: 'one', kind: 'user', text },
    },
    global: { plugins: [i18n] },
  })
  try {
    expect(wrapper.get('.transcript-text strong').text()).toBe('Compare')
    expect(wrapper.get('.transcript-text').text()).toContain('and keep this heading')
    expect(wrapper.text()).not.toContain('/docs/')
    const toggle = wrapper.get('button[aria-expanded]')
    expect(toggle.text()).toContain('notes.txt')
    expect(toggle.text()).toContain(name)
    await toggle.trigger('click')
    expect(wrapper.get('pre').element.textContent).toBe(text)
    await toggle.trigger('click')
    expect(wrapper.find('pre').exists()).toBe(false)
    await wrapper.setProps({
      entry: { id: 'two', kind: 'user', text: text.replace('## notes.txt:', 'unparsed words') },
    })
    expect(wrapper.get('.transcript-text').text()).toContain('unparsed words')
  } finally {
    wrapper.unmount()
  }
})

it('distinguishes consecutive exec calls without opening their private input', async () => {
  const wrapper = await conversation([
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
    const calls = wrapper.findAll('li button')
    expect(calls).toHaveLength(3)
    expect(calls[0]?.text()).toContain(':01')
    expect(calls[1]?.text()).toContain(':12')
    expect(calls[0]?.text()).toContain('No description · 1 of 2')
    expect(calls[1]?.text()).toContain('No description · 2 of 2')
    expect(calls[2]?.text()).toContain('Inspect labels')
    expect(calls[2]?.text()).not.toContain('No description')
    expect(fetch).toHaveBeenCalledTimes(1)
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

it('keeps an adjacent call and its failed output together and reads only on demand', async () => {
  const pair = 'abcdef01'.repeat(3)
  const wrapper = await conversation(
    [
      { id: 'a', kind: 'tool', name: 'Search', pair_id: pair, detail_token: 'query' },
      { id: 'b', kind: 'result', pair_id: pair, status: 'error', detail_token: 'log' },
    ],
    'pattern',
  )
  try {
    const request = vi.mocked(fetch)
    request.mockResolvedValueOnce(Response.json({ text: '<em>no match</em>', truncated: false }))
    const row = wrapper.get('li')
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(row.text()).toContain('Search')
    expect(row.text()).toContain(i18n.global.t('transcript.error'))
    expect(row.text()).not.toContain(pair)
    expect(request).toHaveBeenCalledTimes(1)
    const disclosure = row.get('button')
    await disclosure.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(3)
    expect(row.get('.transcript-call-meta code').text()).toBe(pair)
    expect(row.findAll('pre').map((field) => field.element.textContent)).toEqual([
      'pattern',
      '<em>no match</em>',
    ])
    expect(row.find('em').exists()).toBe(false)
    expect(row.findAll('pre').map((field) => field.attributes('aria-label'))).toEqual([
      i18n.global.t('transcript.input'),
      i18n.global.t('transcript.output'),
    ])
    await disclosure.trigger('click')
    expect(row.find('pre').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('prints the minute once for neighbouring tool rows and keeps the full metadata per row', async () => {
  const first = '2026-07-14T08:32:01Z'
  const next = '2026-07-14T08:32:54Z'
  const secondId = 'cafef00d'.repeat(3)
  const wrapper = await conversation([
    { id: 'a', kind: 'tool', name: 'Search', at: first },
    { id: 'b', kind: 'tool', name: 'Read', at: next, pair_id: secondId },
    { id: 'c', kind: 'assistant', text: 'In between', at: next },
    { id: 'd', kind: 'tool', name: 'Check', at: next },
    { id: 'e', kind: 'tool', name: 'Finish', at: '2026-07-14T08:33:00Z' },
  ])
  try {
    const row = (id: string) => wrapper.get(`[data-transcript-entry="${id}"]`)
    expect(
      wrapper.findAll('.transcript-byline time').map((time) => time.attributes('datetime')),
    ).toEqual([first, next, next, '2026-07-14T08:33:00Z'])
    expect(row('b').find('.transcript-byline time').exists()).toBe(false)
    expect(row('b').text()).not.toContain(secondId)
    await row('b').get('button').trigger('click')
    expect(row('b').get('.transcript-call-meta time').attributes('datetime')).toBe(next)
    expect(row('b').get('.transcript-call-meta code').text()).toBe(secondId)
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    wrapper.unmount()
  }
})

it('leaves missing, ambiguous and mismatched pairs in chronological order', async () => {
  const pair = 'b'.repeat(24)
  const wrapper = await conversation([
    { id: 'a', kind: 'tool', name: 'First' },
    { id: 'b', kind: 'result', status: 'ok' },
    { id: 'c', kind: 'tool', name: 'Second', pair_id: pair },
    { id: 'd', kind: 'result', name: 'Different', pair_id: pair },
    { id: 'e', kind: 'tool', name: 'Third', pair_id: 'a'.repeat(24) },
    { id: 'f', kind: 'result', pair_id: 'a'.repeat(24) },
    { id: 'g', kind: 'result', pair_id: 'a'.repeat(24) },
  ])
  try {
    expect(wrapper.findAll('li').map((row) => row.attributes('data-transcript-entry'))).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
    ])
    expect(wrapper.findAll('li')[0]?.text()).toContain(i18n.global.t('transcript.noResult'))
    expect(wrapper.findAll('li')[2]?.text()).toContain(i18n.global.t('transcript.noResult'))
    expect(wrapper.findAll('li')[3]?.text()).toContain('Different')
    expect(wrapper.findAll('li')[3]?.text()).not.toContain('Second')
  } finally {
    wrapper.unmount()
  }
})

it('waits for the reader when the result arrives after opening the input', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ text: 'query text', truncated: false }))
    .mockResolvedValueOnce(Response.json({ text: 'late output', truncated: false }))
  vi.stubGlobal('fetch', request)
  const wrapper = mount(TranscriptRow, {
    props: {
      entry: { id: 'first', kind: 'tool', detail_token: 'question' },
      target: { session_id: 'fiction' },
    },
    global: { plugins: [i18n] },
  })
  try {
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('pre').text()).toBe('query text')
    await wrapper.setProps({
      result: { id: 'second', kind: 'result', status: 'error', detail_token: 'answer' },
    })
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain(i18n.global.t('transcript.error'))
    expect(wrapper.text()).not.toContain('late output')
    const reveal = wrapper
      .findAll('button')
      .find((button) => button.text() === i18n.global.t('transcript.output'))
    expect(reveal).toBeDefined()
    await reveal?.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('late output')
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
    const wrapper = await conversation(
      [{ id: 'tool', kind: 'tool', name, detail_token: 'input' }],
      command,
    )
    try {
      expect(fetch).toHaveBeenCalledTimes(1)
      const disclosure = wrapper.get('button[aria-expanded]')
      await disclosure.trigger('click')
      await flushPromises()
      const log = wrapper.get('pre')
      expect(log.element.textContent).toBe(command)
      expect(log.get('[data-syntax="option"]').text()).toBe(flag)
      expect(log.get('[data-syntax="string"]').text()).toBe(value)
      expect(log.get('[data-syntax="operator"]').text()).toBe('|')
      expect(log.find('a, tag').exists()).toBe(false)
      await wrapper.get('button[aria-label="Copy tool input"]').trigger('click')
      expect(writeText).toHaveBeenCalledWith(command)
      expect(fetch).toHaveBeenCalledTimes(2)
      await disclosure.trigger('click')
      expect(wrapper.find('pre').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  },
)

it('keeps shell-looking output inert even when the name identifies a shell', async () => {
  const output = 'echo --no-color "text" | grep -q result'
  const wrapper = await conversation(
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
    expect(reply.get('.transcript-text').text()).toBe(`${long}End`)
    expect(reply.get('.transcript-text strong').text()).toBe('End')
  } finally {
    wrapper.unmount()
  }
})
