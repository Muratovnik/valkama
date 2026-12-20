import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

it.each(['Bash', 'search_work_items_'.repeat(4)])(
  'distinguishes interleaved calls to %s',
  async (name) => {
    const first = 'a'.repeat(24)
    const second = `${'a'.repeat(23)  }b`
    const entries = [
      { id: 'a', kind: 'tool', name, pair_id: first, detail_token: 'a' },
      { id: 'b', kind: 'tool', name, pair_id: second, detail_token: 'b' },
      { id: 'c', kind: 'result', pair_id: first, detail_token: 'c' },
      { id: 'd', kind: 'result', pair_id: second, detail_token: 'd' },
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
      const buttons = wrapper.findAll('li button')
      expect(buttons).toHaveLength(4)
      for (const [index, number] of [1, 2, 1, 2].entries()) {
        expect(buttons[index]?.text()).toContain(name)
        expect(buttons[index]?.text()).toContain(`#${number}`)
      }
      expect(buttons[2]?.text()).toContain(`Tool result · ${name}`)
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
