import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

it.each(['Bash', 'search_work_items_'.repeat(4)])(
  'gives each of two calls to %s made together one row with its own result',
  async (name) => {
    const first = 'a'.repeat(24)
    const second = `${'a'.repeat(23)}b`
    const entries = [
      { id: 'a', kind: 'tool', name, pair_id: first, detail_token: 'a' },
      { id: 'b', kind: 'tool', name, pair_id: second, detail_token: 'b' },
      { id: 'c', kind: 'result', pair_id: first, detail_token: 'c' },
      { id: 'd', kind: 'result', status: 'error', pair_id: second, detail_token: 'd' },
      { id: 'e', kind: 'user', text: 'Question', at: '2026-07-14T08:32:01Z' },
    ]
    const request = vi.fn(async () =>
      Response.json({
        state: 'ready',
        skipped: 0,
        entries,
        before: null,
        after: 'end',
        live: false,
      }),
    )
    vi.stubGlobal('fetch', request)
    const wrapper = mount(TranscriptConversation, {
      props: { target: { session_id: 'fiction' }, active: true },
      global: { plugins: [i18n] },
    })
    try {
      await flushPromises()
      const rows = wrapper.findAll('li')
      expect(rows.map((row) => row.attributes('data-transcript-entry'))).toEqual(['a', 'b', 'e'])
      expect(rows[0]?.attributes('data-transcript-result')).toBe('c')
      expect(rows[1]?.attributes('data-transcript-result')).toBe('d')
      const buttons = wrapper.findAll('li button')
      expect(buttons).toHaveLength(2)
      for (const [index, button] of buttons.entries()) {
        expect(button.text()).toContain(name)
        expect(button.text()).toContain(`#${index + 1}`)
        expect(button.text()).toContain('Tool input and output')
      }
      expect(buttons[0]?.text()).not.toContain('Failed')
      expect(buttons[1]?.text()).toContain('Failed')
      const user = wrapper.get('[data-transcript-entry="e"]')
      expect(user.text()).not.toContain('User')
      expect(user.get('time').attributes('datetime')).toBe('2026-07-14T08:32:01Z')
      expect(request).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  },
)

const pair = 'a'.repeat(24)
const call = { id: 'call', kind: 'tool', name: 'Bash', pair_id: pair }
const other = { ...call, id: 'other', name: 'Read', pair_id: 'b'.repeat(24) }
const read = { id: 'read', kind: 'result', pair_id: other.pair_id, status: 'ok' }
const said = { id: 'said', kind: 'assistant', text: 'Moving on.' }
const twice = [
  { id: 'one', kind: 'result', pair_id: pair },
  { id: 'two', kind: 'result', pair_id: pair },
]

const words = { waiting: 'Waiting for result', unknown: 'No result' }

it.each([
  ['a live call waits for its result', [call, other, read], {}, 'waiting'],
  ['a call before a later message', [call, said], {}, 'unknown'],
  ['a call of a finished session', [call], { live: false }, 'unknown'],
  ['a call in a tail with skipped records', [call], { skipped: 1 }, 'unknown'],
  ['a call with two results', [call, ...twice], {}, 'unknown'],
] as const)('%s, and its row says so unopened', async (_, entries, fields, state) => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      state: 'ready',
      skipped: 0,
      entries,
      before: null,
      after: 'end',
      live: true,
      ...fields,
    }),
  )
  const wrapper = mount(TranscriptConversation, {
    props: { target: { session_id: 'fiction' }, active: true },
    global: { plugins: [i18n] },
  })
  try {
    await flushPromises()
    const sign = wrapper.get('[data-transcript-entry="call"] [data-dimension="transcript-result"]')
    expect(sign.attributes('data-state')).toBe(state)
    expect(sign.classes()).toContain('variant-inline')
    expect(sign.text()).toBe(words[state])
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})
