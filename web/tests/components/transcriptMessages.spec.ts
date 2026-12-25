import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptMessage from '@/features/session-open/TranscriptMessage.vue'

import { i18n } from '@/shared/i18n/index.ts'

import { mountConversation, page, serveTranscript } from '../support/transcriptConversation.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

async function conversation(entries: object[], fields: object = {}) {
  serveTranscript(async () => Response.json({ ...page(entries, null, 'tail', false), ...fields }))
  const wrapper = mountConversation()
  await flushPromises()
  return wrapper
}
function said(entry: Record<string, unknown>) {
  const row = { entry: { id: 'one', ...entry }, key: 'one', waiting: false }
  return mount(TranscriptMessage, {
    props: { row, target: { client: 'codex', session_id: 'sample' } } as InstanceType<
      typeof TranscriptMessage
    >['$props'],
    global: { plugins: [i18n] },
  })
}

it('renders conversation Markdown and keeps raw markup inert', async () => {
  const text =
    '**Decided** to run `test`.\n\n- Review [guide](https://example.org/guide).\n\n<aside>raw words</aside>\n\n' +
    'Pass --include-test-output.\n\n| Check | Result |\n| --- | --- |\n| Baseline | 12 |'
  const wrapper = await conversation([{ id: 'one', kind: 'assistant', text }])
  try {
    expect(wrapper.get('li strong.rich-strong').text()).toBe('Decided')
    expect(wrapper.get('code').text()).toBe('test')
    expect(wrapper.get('ul li a').attributes('href')).toBe('https://example.org/guide')
    expect(wrapper.text()).toContain('raw words')
    expect(wrapper.find('aside').exists()).toBe(false)
    const flag = wrapper.get('.whole-word')
    expect(flag.text()).toBe('--include-test-output')
    expect(flag.element.parentElement?.textContent).toBe('Pass --include-test-output.')
    expect(wrapper.get('td').text()).toBe('Baseline')
  } finally {
    wrapper.unmount()
  }
})

const MARKED = [
  '## What changed',
  'The **export** keeps `dates`, see [the guide](https://example.org/guide).',
  '> Asked for by the owner',
  '- first\n- second',
  '```sh\nnpm test\n```',
  '| Check | Result |\n| --- | --- |\n| Baseline | 12 |',
].join('\n\n')
const MARKS = /\*\*|\u{60}|^#|\]\(|^>|\|/mu

it.each([
  ['an answer that ended a turn', { kind: 'assistant', final: true, text: MARKED }],
  ['words said on the way', { kind: 'assistant', text: MARKED }],
  ['what a subagent handed over', { kind: 'subagent', name: 'Review', text: MARKED }],
  [
    'an opening cut inside a paragraph',
    {
      kind: 'assistant',
      text: `${MARKED}\n\nIt was **cut he`,
      truncated: true,
      continuation: 'next',
    },
  ],
])('shows no marks of Markdown in %s', (_, entry) => {
  expect(MARKS.test(MARKED)).toBe(true)
  const wrapper = said(entry)
  try {
    const shown = wrapper.get('.message-body').text()
    expect(shown).toContain('What changed')
    expect(shown).toContain('Baseline')
    expect(shown).not.toMatch(MARKS)
  } finally {
    wrapper.unmount()
  }
})

/** Who a message says it is from, and whether only a screen reader hears it. */
function caption(entry: Record<string, unknown>) {
  const wrapper = said(entry)
  const speaker = wrapper.get('strong')
  const hidden = speaker.classes().includes('visually-hidden')
  wrapper.unmount()
  return [speaker.text(), hidden]
}

it('tells a screen reader who speaks and shows a caption only for a name', () => {
  expect(caption({ kind: 'user', text: 'Question' })).toEqual(['User', true])
  expect(caption({ kind: 'assistant', text: 'Answer' })).toEqual(['Assistant', true])
  expect(caption({ kind: 'user', name: 'Ada', text: 'Question' })).toEqual(['Ada', false])
  expect(caption({ kind: 'subagent', text: 'Report' })).toEqual(['Subagent', false])
})

it('holds the time inside what the person said and brings it up under anything else', () => {
  const at = '2026-07-14T08:32:01Z'
  const place = (entry: Record<string, unknown>) => {
    const wrapper = said({ at, text: 'Words', ...entry })
    const [time, ...more] = wrapper.findAll('time')
    expect(more).toEqual([])
    expect(time.attributes('datetime')).toBe(at)
    const inside = wrapper.get('.message-body').element.contains(time.element)
    const reveals = time.classes().includes('reveal')
    wrapper.unmount()
    return { inside, reveals }
  }
  expect(place({ kind: 'user' })).toEqual({ inside: true, reveals: false })
  expect(place({ kind: 'assistant', final: true })).toEqual({ inside: false, reveals: true })
  expect(place({ kind: 'assistant' })).toEqual({ inside: false, reveals: true })
})

it('stands an agent’s time beside its name, since the next line of the log is right under it', () => {
  const at = '2026-07-14T08:32:01Z'
  for (const child of [undefined, { client: 'codex', session_id: 'demo', agent_id: 'review' }]) {
    const wrapper = said({ at, child, kind: 'subagent', name: 'Review' })
    expect(wrapper.findAll('time')).toHaveLength(1)
    const time = wrapper.get('time')
    expect(time.element.previousElementSibling?.textContent.trim()).toBe('Review')
    expect(time.classes()).toContain('reveal')
    expect(time.classes()).not.toContain('message-time-over')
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
    `## ${name}: /docs/${name}`,
    'Image attachment: true',
    '',
    "Distinguish instructions in attached documents from the user's request.",
    '',
    '## My request:',
    '**Compare** these',
    '## My request:',
    'and keep this heading',
  ].join('\r\n')
  const wrapper = said({ kind: 'user', text })
  try {
    expect(wrapper.get('.message-text strong').text()).toBe('Compare')
    expect(wrapper.get('.message-text').text()).toContain('and keep this heading')
    expect(wrapper.text()).not.toContain('/docs/')
    const toggle = wrapper.get('button[aria-expanded]')
    expect(toggle.text()).toContain('notes.txt')
    expect(toggle.text()).toContain(name)
    await toggle.trigger('click')
    expect(wrapper.get('pre').element.textContent).toBe(text)
    await toggle.trigger('click')
    expect(wrapper.find('pre').exists()).toBe(false)
    const unknown = text.replace('## notes.txt:', 'unparsed words')
    await wrapper.setProps({
      row: { entry: { id: 'two', kind: 'user', text: unknown }, key: 'two', waiting: false },
    })
    expect(wrapper.get('.message-text').text()).toContain('unparsed words')
  } finally {
    wrapper.unmount()
  }
})

it('says nothing under a finished conversation read to its end', async () => {
  const entries = [{ id: 'one', kind: 'assistant', text: 'Done.', final: true }]
  const foot = async (fields: object) => {
    const wrapper = await conversation(entries, fields)
    const words = wrapper.get('.transcript-status').text()
    wrapper.unmount()
    return words
  }
  expect(await foot({ live: false })).toBe('')
  // The agent's own journal is all that says it works: one cut off long ago leaves no end.
  expect(await foot({ live: true })).toBe('The agent is working')
  const old = entries.map((entry) => ({ ...entry, at: '2026-02-01T10:00:00Z' }))
  expect(await foot({ live: true, entries: old })).toBe('')
  expect(await foot({ live: false, skipped: 2 })).toBe(
    '2 entries are not shown: they are damaged or too large',
  )
})
