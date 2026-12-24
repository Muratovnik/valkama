/**
 * What a conversation's card says beside its name: what it does and when it or its subagent last
 * gave a sign, where it ran, its id and the way to its own client.
 */
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import SessionCard from '@/features/session-open/SessionCard.vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'

import { liveFrame, liveRow, liveSpace } from '../support/liveFrame.ts'
import { hintOf, rail, row, unmountRails } from '../support/navRail.ts'
import { executor, plan, SESSION, vscode, windowSteps } from '../support/openActionHarness.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

vi.mock('@vueuse/core', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@vueuse/core')>()),
    useDocumentVisibility: () => ref('visible'),
    useElementVisibility: () => ref(true),
  }
})

const openLabel = () => 'Open session'
const TITLE = 'Build the demo'
const STARTED = new Date(2024, 0, 5, 18, 40).toISOString()
const SIGN = '[data-session-signal]'
const NOW = '2026-11-01T09:20:00Z'
const working: SessionTurn = { state: 'working', since: '2026-11-01T09:10:00Z' }

interface Signal {
  at: string | null
  silent: boolean
  state: string
  tool: string | null
}
const twoMinutes: Signal = {
  state: 'ready',
  at: '2026-11-01T09:18:00Z',
  tool: 'Bash',
  silent: false,
}
const twentyMinutes: Signal = { ...twoMinutes, at: '2026-11-01T09:00:00Z', silent: true }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval'] })
  vi.setSystemTime(new Date(NOW))
})

afterEach(() => {
  vi.useRealTimers()
  unmountRails()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

/** The card of a conversation, with the turn the live frame has and the journal's answers. */
async function card(options: {
  answers: Signal[]
  agent?: string
  locale?: 'en' | 'ru'
  turn?: SessionTurn
}) {
  const asked: Record<string, string>[] = []
  const answers = [...options.answers]
  vi.stubGlobal('fetch', async (url: string) => {
    const { pathname, searchParams } = new URL(url, 'https://example.test')
    if (pathname === '/api/planning/sessions')
      return sessionNamesAnswer([namedSession(SESSION, { started_at: STARTED, title: TITLE })])
    if (pathname !== '/api/session-transcript')
      return Response.json(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps, 'live'))
    asked.push(Object.fromEntries(searchParams))
    return Response.json(answers.length > 1 ? answers.shift() : answers[0])
  })
  const turn = ref(options.turn)
  const target = {
    session_id: SESSION,
    client: 'claude',
    ...(options.agent ? { agent_id: options.agent, sessionTitle: 'Check the export' } : {}),
  }
  const Host = defineComponent({
    setup() {
      provideTranscriptOpening(vi.fn(), openLabel, () => turn.value)
    },
    render() {
      return h(SessionCard, { target })
    },
  })
  const wrapper = mount(Host, {
    attachTo: document.body,
    global: { plugins: [createPinia(), createAppI18n(options.locale ?? 'ru')] },
  })
  await flushPromises()
  return { asked, turn, wrapper }
}

it('says where it ran and since when, its id to copy and the way to its client', async () => {
  const { wrapper } = await card({ answers: [twoMinutes], locale: 'en' })
  expect(wrapper.get('.session-card-name').text()).toBe(TITLE)
  expect(wrapper.findAll('.session-card-line').map((line) => line.text())).toEqual([
    'Claude Code · orchard · since Jan 05, 2024, 06:40 PM',
    SESSION,
  ])
  expect(wrapper.get('.session-copy').attributes('aria-label')).toBe('Copy session ID')
  expect(wrapper.get('button.open-action').text()).toBe('Open in VS Code')
  // Nothing is known of what it does, so nothing is said of it.
  expect(wrapper.find('[data-session-activity]').exists()).toBe(false)
  wrapper.unmount()
})

it('names the conversation a subagent works for, which is what its client opens', async () => {
  const { wrapper } = await card({ agent: 'a1', answers: [twoMinutes], locale: 'en' })
  expect(wrapper.get('.session-card-name').text()).toBe('Check the export')
  expect(wrapper.findAll('.session-card-line').map((line) => line.text())).toEqual([
    `${TITLE} · Claude Code · orchard · since Jan 05, 2024, 06:40 PM`,
    'a1',
  ])
  expect(wrapper.get('button.open-action').text()).toBe('Open the parent session in VS Code')
  wrapper.unmount()
})

it.each([
  ['ru', 'последний сигнал 2\u{A0}мин\u{A0}назад · Bash'],
  ['en', 'last signal 2\u{A0}min\u{A0}ago · Bash'],
] as const)('says the time and the call of a running session in %s', async (locale, said) => {
  const { asked, wrapper } = await card({ answers: [twoMinutes], locale, turn: working })
  expect(wrapper.get(SIGN).text()).toBe(said)
  expect(wrapper.get(SIGN).attributes('datetime')).toBe(twoMinutes.at)
  expect(asked).toEqual([{ session_id: SESSION, client: 'claude', progress: 'signal' }])
  wrapper.unmount()
})

it('moves on with the journal and counts minutes while it is still', async () => {
  const fresh = { ...twoMinutes, at: '2026-11-01T09:20:05Z', tool: 'Read' }
  const { asked, wrapper } = await card({ answers: [twoMinutes, fresh], turn: working })
  await vi.advanceTimersByTimeAsync(9000)
  expect(asked).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(asked).toHaveLength(2)
  expect(wrapper.get(SIGN).text()).toBe('последний сигнал только что · Read')
  await vi.advanceTimersByTimeAsync(3 * 60_000)
  expect(wrapper.get(SIGN).text()).toBe('последний сигнал 2\u{A0}мин\u{A0}назад · Read')
  wrapper.unmount()
})

it('doubts a long silence only where no turn is known to run', async () => {
  const { turn, wrapper } = await card({ answers: [twentyMinutes], turn: working })
  const said = 'последний сигнал 20\u{A0}мин\u{A0}назад · Bash'
  expect(wrapper.get(SIGN).text()).toBe(said)
  turn.value = undefined
  await flushPromises()
  expect(wrapper.get(SIGN).text()).toBe(`нет признаков работы · ${said}`)
  wrapper.unmount()
})

it('says nothing of an unknown turn with a fresh signal, nor of a session that waits', async () => {
  const { asked, turn, wrapper } = await card({ answers: [twoMinutes] })
  expect(wrapper.find(SIGN).exists()).toBe(false)
  turn.value = { state: 'waiting', since: NOW, wait_reason: 'question' }
  await flushPromises()
  const before = asked.length
  await vi.advanceTimersByTimeAsync(30_000)
  expect(asked).toHaveLength(before)
  expect(wrapper.find(SIGN).exists()).toBe(false)
  turn.value = working
  await flushPromises()
  expect(wrapper.get(SIGN).text()).toContain('Bash')
  wrapper.unmount()
})

it('reads the journal of the subagent, not its parent’s', async () => {
  const { asked, wrapper } = await card({ agent: 'a1', answers: [twoMinutes], turn: working })
  expect(asked).toEqual([
    { session_id: SESSION, client: 'claude', agent_id: 'a1', progress: 'signal' },
  ])
  expect(wrapper.get(SIGN).text()).toBe('последний сигнал 2\u{A0}мин\u{A0}назад · Bash')
  expect(wrapper.find('[data-session-activity]').exists()).toBe(false)
  wrapper.unmount()
})

it('says nothing where the journal cannot be read', async () => {
  const { asked, wrapper } = await card({
    answers: [{ state: 'unavailable', at: null, tool: null, silent: false }],
    turn: working,
  })
  expect(asked).toHaveLength(1)
  expect(wrapper.find(SIGN).exists()).toBe(false)
  wrapper.unmount()
})

it('gives a working row of the live list its last sign in the hint, asked under the pointer alone', async () => {
  setActivePinia(createPinia())
  const asked: Record<string, string>[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(Object.fromEntries(new URL(url, 'https://example.test').searchParams))
    return Response.json(twoMinutes)
  })
  const held = { ...executor(vscode, 'live'), agent: 'worker-1' }
  const { wrapper } = rail(
    liveFrame([
      liveSpace('MAIN', [
        liveRow('MAIN-1', { state: 'working', executor: held }),
        liveRow('MAIN-2', { state: 'waiting', executor: held }),
      ]),
    ]),
  )
  await flushPromises()
  const atWork = row(wrapper, 'MAIN-1')
  const waiting = row(wrapper, 'MAIN-2')
  expect(asked).toEqual([])
  waiting.dispatchEvent(new Event('pointerenter'))
  atWork.dispatchEvent(new Event('pointerenter'))
  await flushPromises()
  expect(asked).toEqual([
    { session_id: SESSION, agent_id: 'worker-1', client: 'claude', progress: 'signal' },
  ])
  expect(hintOf(atWork)).toBe('last signal 2\u{A0}min\u{A0}ago · Bash')
  expect(hintOf(waiting)).toBe('no activity seen')
  atWork.dispatchEvent(new Event('pointerleave'))
  await flushPromises()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(asked).toHaveLength(1)
})
