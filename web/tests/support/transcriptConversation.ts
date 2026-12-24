import { mount } from '@vue/test-utils'
import { vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

export const identity = {
  client: 'claude',
  session_id: 'fiction-session',
  agent_id: 'fiction-review',
}
export const mountConversation = (options: { attachTo?: Element } = {}) =>
  mount(TranscriptConversation, {
    ...options,
    props: { target: identity, active: true },
    global: { plugins: [i18n] },
  })
export const page = (entries: object[], before: string | null, after: string, live = true) => ({
  state: 'ready',
  skipped: 0,
  entries,
  before,
  after,
  live,
})
export const message = (id: string) => ({ id, kind: 'assistant', text: id })

type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>

/**
 * Serves the pages and the details of a conversation. The read for the marks of the person's
 * messages stands beside them and is answered here, so `answer` counts and orders its own.
 */
export function serveTranscript<Load extends Answer>(answer: Load, replies: object[] = []) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    new URL(url, 'http://localhost').searchParams.has('replies')
      ? Response.json({ state: 'ready', replies })
      : answer(url, init),
  )
  return answer
}
