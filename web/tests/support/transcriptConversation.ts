import { mount } from '@vue/test-utils'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

export const identity = {
  client: 'claude',
  session_id: 'fiction-session',
  agent_id: 'fiction-review',
}
export const mountConversation = () =>
  mount(TranscriptConversation, {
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
