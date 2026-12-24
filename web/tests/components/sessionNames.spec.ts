/**
 * One session has one name wherever a person meets it: in the live queue, over the result of its
 * turn, over the question it asked and on the tab of its conversation. The live queue carries its
 * own and the others read `GET /api/planning/sessions`; these are the four that draw it.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { liveList } from '@/widgets/app-nav/utils/liveList.ts'
import { rowTitle } from '@/widgets/app-nav/utils/liveWords.ts'

import RequestHead from '@/features/input-requests/components/RequestHead.vue'
import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'
import TurnResults from '@/features/session-open/TurnResults.vue'

import { i18n } from '@/shared/i18n/index.ts'

import { requestEntry } from '../support/inputRequests.ts'
import { liveSession } from '../support/liveFrame.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

const ROW = {
  event_id: 1,
  session: '01a29a4e-67c5-7000-8000-000000000003',
  client: 'codex',
  at: '2024-01-05T18:00:00Z',
  reference: 'MAIN-2',
  task: 'Demo stand',
  title: null,
  folder: 'orchard',
  message: null,
}
const global = { plugins: [i18n], stubs: { OpenAction: true } }
const STARTED = new Date(2024, 0, 5, 18, 40).toISOString()

afterEach(() => vi.unstubAllGlobals())

/** The four names of one session, as the server knows it. */
async function namesOf(session: string, title: string | null) {
  const folder = 'orchard'
  const known = namedSession(session, { client: 'codex', folder, started_at: STARTED, title })
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/planning/sessions')) return sessionNamesAnswer([known])
    if (url.startsWith('/api/planning/turn-results'))
      return Response.json({ items: [{ ...ROW, session, title, folder }], has_more: false })
    return Response.json({
      state: 'ready',
      entries: [],
      name: { title, folder },
      skipped: 0,
      before: null,
      after: 'tail',
      live: false,
    })
  })
  const [entry] = liveList([], [liveSession(session, { title, folder })]).live
  const results = mount(TurnResults, { props: { scope: null }, global })
  const conversation = mount(TranscriptPanel, {
    props: { inline: true, target: { client: 'codex', session_id: session } },
    global,
  })
  const asked = requestEntry()
  asked.request.author = `codex (session ${session})`
  asked.request.author_session = { client: 'codex', session_id: session }
  const question = mount(RequestHead, {
    props: {
      changeable: false,
      changing: false,
      entry: asked,
      metaId: 'meta',
      noteToggle: null,
      project: null,
      space: null,
      standalone: false,
      titleId: 'title',
    },
    global,
  })
  await flushPromises()
  const names = {
    queue: rowTitle(i18n.global.t, entry),
    result: results.get('.turn-name').text(),
    question: question.get('.meta-who').text(),
    tab: conversation.emitted('named')?.at(-1)?.[0],
  }
  for (const wrapper of [results, conversation, question]) wrapper.unmount()
  return names
}

it('is the title its client gave it on all four', async () => {
  const name = 'Build the demo'
  expect(await namesOf('01a29a4e-67c5-7000-8000-000000000001', name)).toEqual({
    queue: name,
    result: name,
    question: name,
    tab: name,
  })
})

it('is its folder with no title, told from the folder’s other sessions by when it began', async () => {
  const name = 'orchard · Jan 05, 2024, 06:40 PM'
  const { queue, ...rest } = await namesOf('01a29a4e-67c5-7000-8000-000000000002', null)
  expect(rest).toEqual({ result: name, question: name, tab: name })
  // The queue is a frame of its own and says the folder alone.
  expect(queue).toBe('orchard')
})

it('puts the session’s name first, then what the agent said as words alone, then the task', async () => {
  const said = {
    ...ROW,
    message:
      '## Done\n\nSee **the** [report](https://example.test/r) ![x](https://example.test/p.png)',
  }
  const names = [namedSession(ROW.session, { title: 'Build the demo' })]
  const silent = { ...ROW, event_id: 2, session: `${ROW.session.slice(0, -1)}4`, message: '---' }
  vi.stubGlobal('fetch', async (url: string) =>
    url.startsWith('/api/planning/sessions')
      ? sessionNamesAnswer(names)
      : Response.json({ items: [said, silent], has_more: false }),
  )
  const wrapper = mount(TurnResults, { props: { scope: null }, global })
  try {
    await flushPromises()
    const [one, other] = wrapper.findAll('li')
    const text = one.text().replaceAll(/\s+/gu, ' ')
    const order = ['Build the demo', 'Done See the report', 'MAIN-2 Demo stand']
    const places = order.map((words) => text.indexOf(words))
    expect(places).not.toContain(-1)
    expect(places).toEqual(places.toSorted((a, b) => a - b))
    expect(one.get('.turn-name').text()).toBe('Build the demo')
    expect(one.findAll('.turn-said a, .turn-said img')).toHaveLength(0)
    // A message with no words in it takes no line.
    expect(other.find('.turn-said').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})
