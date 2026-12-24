/**
 * A conversation is one thing wherever it is named: its title, or the folder and the start it is
 * told by, with a press that opens it in Valkama. Its id is on its card alone. Where nothing can
 * be opened, the words stand as text.
 */
import { defineComponent, h, nextTick, reactive, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { NamedSession } from '@/shared/api/sessionNamesApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

import { deferred } from '../fixtures/workItem.ts'
import { hintOf } from '../support/hint.ts'
import { requestUrl } from '../support/request.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'
import { openedTranscript } from '../support/transcriptOpening.ts'

type Props = InstanceType<typeof SessionLink>['$props']

let serial = 0
/** The names are kept for the page, so every test names a session of its own. */
function newSession() {
  serial += 1
  return `01a29a4e-67c5-7000-8000-${String(serial).padStart(12, '0')}`
}
const STARTED = new Date(2024, 0, 5, 18, 40).toISOString()

afterEach(() => vi.unstubAllGlobals())

/** A link in a card with the reader of this page, over what the server knows. */
async function link(
  props: Props,
  known: NamedSession[],
  { locale = 'en' as 'en' | 'ru', local = ref(true), turn = ref<SessionTurn>() } = {},
) {
  const asked = vi.fn(async (..._request: Parameters<typeof fetch>) => sessionNamesAnswer(known))
  vi.stubGlobal('fetch', asked)
  const shown = reactive({ ...props })
  const Host = defineComponent({
    setup() {
      const target = openedTranscript(() => turn.value)
      provideTranscriptScope(() => local.value)
      return () =>
        h('div', [h(SessionLink, shown), h('output', JSON.stringify(target.value ?? null))])
    },
  })
  const wrapper = mount(Host, { global: { plugins: [createAppI18n(locale)] } })
  await flushPromises()
  const name = () => wrapper.get('.session-link')
  return {
    asked,
    link: () => name().find('[role="button"]'),
    name,
    opened: () => JSON.parse(wrapper.get('output').text()) as unknown,
    shown,
    wrapper,
  }
}

it('goes by its title and opens the conversation', async () => {
  const session = newSession()
  const known = [namedSession(session, { title: 'Build the demo' })]
  const drawn = await link({ session, client: 'claude', fallback: 'claude' }, known)
  expect(drawn.name().text()).toBe('Build the demo')
  await drawn.link().trigger('click')
  expect(drawn.opened()).toEqual({ session_id: session, client: 'claude' })
  drawn.wrapper.unmount()
})

it.each([
  ['en', 'orchard', 'claude', 'orchard · Jan 05, 2024, 06:40 PM'],
  ['ru', 'orchard', 'claude', 'orchard · 05 янв. 2024 г., 18:40'],
  // A record that names no folder is told by its client.
  ['en', '', 'codex', 'Codex · Jan 05, 2024, 06:40 PM'],
] as const)(
  'with no title goes by where it ran and when it began, never by its id: %s, "%s"',
  async (locale, folder, client, name) => {
    const session = newSession()
    const known = [namedSession(session, { client, folder, started_at: STARTED })]
    const drawn = await link({ session, client, fallback: 'signed' }, known, { locale })
    expect(drawn.name().text()).toBe(name)
    expect(drawn.wrapper.get('.session-link').html()).not.toContain(session)
    drawn.wrapper.unmount()
  },
)

it('names a subagent by what it was started for, or as one of its conversation', async () => {
  const session = newSession()
  const known = [namedSession(session, { title: 'Build the demo' })]
  const props = { session, client: 'claude', agent: 'a1' }
  const drawn = await link({ ...props, name: 'Check the export' }, known)
  expect(drawn.name().text()).toBe('Check the export')
  await drawn.link().trigger('click')
  expect(drawn.opened()).toEqual({
    session_id: session,
    client: 'claude',
    agent_id: 'a1',
    sessionTitle: 'Check the export',
  })
  drawn.shown.name = undefined
  await nextTick()
  expect(drawn.name().text()).toBe('Subagent · Build the demo')
  drawn.wrapper.unmount()
})

it('shows no other words for a name that is being read', async () => {
  const session = newSession()
  const answer = deferred<Response>()
  vi.stubGlobal('fetch', () => answer.promise)
  const waiting = mount(SessionLink, {
    props: { session, fallback: 'claude-fable' },
    global: { plugins: [createAppI18n('en')] },
  })
  await flushPromises()
  // Read out by the words the record was signed with, which the eye is not shown.
  expect(waiting.text()).toBe('claude-fable')
  expect(waiting.get('[data-part="awaited-name"]').attributes('data-waiting')).toBe('true')
  answer.resolve(sessionNamesAnswer([namedSession(session, { title: 'Build the demo' })]))
  await flushPromises()
  expect(waiting.text()).toBe('Build the demo')
  expect(waiting.get('[data-part="awaited-name"]').attributes('data-waiting')).toBeUndefined()
  waiting.unmount()
})

it('is text where it cannot be opened: another store, another client, a session nobody knows', async () => {
  const session = newSession()
  const local = ref(true)
  const known = [namedSession(session, { title: 'Build the demo' })]
  const props = { session, client: 'claude', fallback: 'claude' }
  const drawn = await link(props, known, { local })
  expect(drawn.link().exists()).toBe(true)
  local.value = false
  await nextTick()
  // Another store's conversation has no name here either.
  expect(drawn.link().exists()).toBe(false)
  expect(drawn.name().text()).toBe('claude')
  local.value = true
  drawn.shown.client = 'other'
  await nextTick()
  expect(drawn.link().exists()).toBe(false)
  drawn.wrapper.unmount()

  const unknown = await link({ ...props, session: newSession() }, known)
  expect(unknown.link().exists()).toBe(false)
  expect(unknown.name().text()).toBe('claude')
  unknown.wrapper.unmount()
})

it('asks nothing for a holder who is no session', async () => {
  const drawn = await link({ session: null, fallback: 'the owner' }, [])
  expect(drawn.name().text()).toBe('the owner')
  expect(drawn.link().exists()).toBe(false)
  expect(drawn.asked).not.toHaveBeenCalled()
  drawn.wrapper.unmount()
})

it('names many sessions of one screen in one read, and keeps the names for the next', async () => {
  const ids = [newSession(), newSession()]
  const asked = vi.fn(async (..._request: Parameters<typeof fetch>) =>
    sessionNamesAnswer(ids.map((id, at) => namedSession(id, { title: `Work ${at + 1}` }))),
  )
  vi.stubGlobal('fetch', asked)
  const screen = () =>
    mount(() => ids.map((session) => h(SessionLink, { session })), {
      global: { plugins: [createAppI18n('en')] },
    })
  const first = screen()
  await flushPromises()
  expect(asked.mock.calls.map(([url]) => requestUrl(url))).toEqual([
    `/api/planning/sessions?session_id=${ids[0]}&session_id=${ids[1]}`,
  ])
  first.unmount()
  // Drawn whole at once, with no second read.
  const second = screen()
  expect(second.findAll('.session-link').map((one) => one.text())).toEqual(['Work 1', 'Work 2'])
  await flushPromises()
  expect(asked).toHaveBeenCalledTimes(1)
  second.unmount()
})

const WAITING = { state: 'waiting', since: '2026-11-01T09:10:00Z' } as const

it('leads with the sign of what it does now only where somebody is at work', async () => {
  const session = newSession()
  const known = [namedSession(session, { title: 'Build the demo' })]
  const turn = ref<SessionTurn>()
  const drawn = await link({ session, client: 'claude', live: true }, known, { turn })
  const sign = () => drawn.name().find('[data-session-activity]')
  expect(sign().exists()).toBe(false)
  turn.value = { state: 'working', since: '2026-11-01T09:10:00Z' }
  await nextTick()
  expect(sign().attributes('data-session-activity')).toBe('working')
  expect(sign().attributes('role')).toBe('img')
  expect(sign().attributes('aria-label')).toBe('Working on the request')
  expect(hintOf(sign())).toBe('Working on the request')
  // A turn that asks for the person says what it asks for.
  turn.value = { ...WAITING, wait_reason: 'question' }
  await nextTick()
  expect(sign().attributes('aria-label')).toBe('awaiting an answer')
  // A subagent's own turn is not its conversation's, and a mere mention of one has no sign.
  drawn.shown.agent = 'a1'
  await nextTick()
  expect(sign().exists()).toBe(false)
  drawn.shown.agent = null
  drawn.shown.live = false
  await nextTick()
  expect(sign().exists()).toBe(false)
  drawn.wrapper.unmount()
})

it('names a holder in a sentence as its link does, and anybody else by the signature', async () => {
  const session = newSession()
  const known = [namedSession(session, { title: 'Build the demo' })]
  vi.stubGlobal('fetch', async () => sessionNamesAnswer(known))
  const holders = [
    `codex (session ${session})`,
    `claude agent a1b2 (session ${session})`,
    `codex (session ${newSession()})`,
    'claude agent a1b2',
    'codex:executor',
  ]
  const wrapper = mount(
    {
      setup() {
        const { holderName } = useSessionNames()
        return () => holders.map((raw) => h('p', holderName(raw)))
      },
    },
    { global: { plugins: [createAppI18n('en')] } },
  )
  await flushPromises()
  expect(wrapper.findAll('p').map((one) => one.text())).toEqual([
    'Build the demo',
    'Subagent · Build the demo',
    'codex',
    'Subagent · claude',
    'codex:executor',
  ])
  wrapper.unmount()
})
