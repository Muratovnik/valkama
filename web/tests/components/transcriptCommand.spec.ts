/**
 * The line of a command the agent gave no words of its own: how it begins, as it was typed and in
 * one line. A described one says its description, which wraps as words do.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { mountConversation, page, serveTranscript } from '../support/transcriptConversation.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('says how a command begins that nobody described, as it was typed', async () => {
  const entries = [
    { id: 'bare', kind: 'tool', name: 'Bash', command: 'rg "a **b**" src …', detail_token: 'a' },
    { id: 'said', kind: 'tool', name: 'Bash', text: 'Look for it', detail_token: 'b' },
  ]
  serveTranscript(
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(page(entries, null, 'tail', false)))
      .mockResolvedValueOnce(Response.json({ text: 'rg', truncated: false })),
  )
  const wrapper = mountConversation()
  await flushPromises()
  const row = (id: string) => wrapper.get(`[data-transcript-entry="${id}"]`)
  const line = (id: string) => row(id).get('[data-transcript-call]')
  expect(line('bare').text()).toBe('rg "a **b**" src …')
  expect(line('bare').classes()).toContain('one-line')
  expect(line('said').text()).toBe('Look for it')
  expect(line('said').classes()).not.toContain('one-line')
  // The shell is still named, to a screen reader at the line and to everyone in the open frame.
  expect(row('bare').get('.call-tool').text()).toBe('Bash')
  await row('bare').get('button').trigger('click')
  expect(row('bare').get('.call-head').text()).toBe('Bash')
  wrapper.unmount()
})
