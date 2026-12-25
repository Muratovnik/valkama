import { defineComponent, h, nextTick, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { i18n } from '@/shared/i18n/index.ts'
import { provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'

import { openedTranscript } from '../support/transcriptOpening.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const identity = { client: 'claude', session_id: 'fiction-session', agent_id: 'fiction-review' }

it('only describes a fresh tool in a confirmed turn and clears the action on a wait or end', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const since = '2026-11-01T09:00:00Z'
  vi.setSystemTime(new Date(since))
  const turn = ref<SessionTurn>()
  const local = ref(true)
  const child = ref<{ agent_id?: string; via?: string }>({})
  let live = true
  let skipped = 0
  const call = {
    id: 'tool',
    kind: 'tool',
    name: 'Bash',
    at: since,
    text: 'Check the menu labels',
    detail_token: 'closed',
  }
  let entries: object[] = [call]
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url)
    const answer = Response.json({
      state: 'ready',
      entries,
      before: null,
      after: 'head',
      live,
      skipped,
    })
    entries = []
    return answer
  })
  const wrapper = mount(
    defineComponent({
      setup() {
        openedTranscript(() => turn.value)
        provideTranscriptScope(() => local.value)
      },
      render() {
        return h(TranscriptConversation, {
          target: { session_id: identity.session_id, client: identity.client, ...child.value },
          active: true,
        })
      },
    }),
    { global: { plugins: [i18n] } },
  )
  const status = () => wrapper.find('[data-session-activity]')
  const activity = () => wrapper.get('.transcript-status').text()
  try {
    await flushPromises()
    expect(status().exists()).toBe(false)
    turn.value = { state: 'working', since }
    await nextTick()
    expect(status().text()).toBe('Running a command')
    // Its own line in the journal says which command; the words under it do not repeat that.
    expect(activity()).not.toContain(call.text)
    expect(requests.some((url) => url.includes('detail='))).toBe(false)
    child.value = { agent_id: identity.agent_id }
    await nextTick()
    expect(status().exists()).toBe(false)
    child.value = { via: 'verified-parent' }
    await nextTick()
    expect(status().exists()).toBe(false)
    child.value = {}
    local.value = false
    await nextTick()
    expect(status().exists()).toBe(false)
    local.value = true
    turn.value = { state: 'waiting', since, wait_reason: 'permission' }
    await nextTick()
    expect(status().text()).toBe('awaiting permission')
    expect(activity()).not.toContain(call.text)
    expect(status().getComponent(SessionSign).props('turnComplete')).toBe(false)
    turn.value = { state: 'waiting', since: '2026-11-01T08:43:00Z', wait_reason: 'unknown' }
    await nextTick()
    expect(status().text()).toBe('needs input · reason unknown · 17\u{A0}min')
    expect(status().get('time').attributes('datetime')).toBe('2026-11-01T08:43:00Z')
    turn.value = { state: 'working', since: '2026-11-01T09:00:01Z' }
    await nextTick()
    expect(status().text()).toBe('Working on the request')
    entries = [{ ...call, id: 'new', name: 'private-name', at: '2026-11-01T09:00:02Z' }]
    await vi.advanceTimersByTimeAsync(3000)
    expect(status().text()).toBe('Using a tool')
    expect(activity()).not.toContain('private-name')
    // A question put to the person reads as asked before the client's notice of it comes.
    entries = [{ ...call, id: 'ask', name: 'AskUserQuestion', at: '2026-11-01T09:00:04Z' }]
    await vi.advanceTimersByTimeAsync(3000)
    expect(status().text()).toBe('awaiting an answer')
    expect(status().attributes('data-session-activity')).toBe('asks')
    entries = [{ ...call, id: 'after', name: 'private-name', at: '2026-11-01T09:00:07Z' }]
    await vi.advanceTimersByTimeAsync(3000)
    expect(status().text()).toBe('Using a tool')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(status().text()).toBe('Working on the request')
    expect(activity()).not.toContain(call.text)
    entries = [{ ...call, id: 'later', at: new Date().toISOString() }]
    await vi.advanceTimersByTimeAsync(3000)
    expect(status().text()).toBe('Running a command')
    const notice = () => wrapper.find('[role="note"]')
    expect(notice().exists()).toBe(false)
    skipped = 1
    await vi.advanceTimersByTimeAsync(3000)
    skipped = 0
    expect(notice().text()).toBe('1 entry is not shown: it is damaged or too large')
    expect(status().text()).toBe('Working on the request')
    turn.value = { state: 'waiting', since }
    await nextTick()
    expect(status().text()).toBe('Turn complete')
    expect(status().find('time').exists()).toBe(false)
    expect(status().getComponent(SessionSign).props('turnComplete')).toBe(true)
    live = false
    await vi.advanceTimersByTimeAsync(3000)
    expect(status().exists()).toBe(false)
    expect(notice().text()).toBe('1 entry is not shown: it is damaged or too large')
  } finally {
    wrapper.unmount()
  }
})
