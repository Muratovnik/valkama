/**
 * One session has one name wherever a person meets it: over the result of its turn, over the
 * question it asked, on the tab of its conversation and on what it wrote in a discussion. Each
 * reads `GET /api/planning/sessions`.
 */
import { defineComponent } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import InspectorCommentMove from '@/widgets/work-item-inspector/components/InspectorCommentMove.vue'
import InspectorMentionLine from '@/widgets/work-item-inspector/components/InspectorMentionLine.vue'
import { mentionLines } from '@/widgets/work-item-inspector/utils/mentionLines.ts'

import RequestHead from '@/features/input-requests/components/RequestHead.vue'
import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'
import TurnResults from '@/features/session-open/TurnResults.vue'

import { i18n } from '@/shared/i18n/index.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'

import { workItemFixture } from '../fixtures/workItem.ts'
import { requestEntry } from '../support/inputRequests.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'
import { turnResult } from '../support/turnResult.ts'

const ROW = turnResult(1, {
  session: '01a29a4e-67c5-7000-8000-000000000003',
  client: 'codex',
  reference: 'MAIN-2',
  task: 'Demo stand',
  folder: 'orchard',
})
const global = { plugins: [i18n], stubs: { OpenAction: true } }
const STARTED = new Date(2024, 0, 5, 18, 40).toISOString()

afterEach(() => vi.unstubAllGlobals())

/** The three names of one session, as the server knows it. */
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
    result: results.get('.turn-name').text(),
    question: question.get('.meta-who').text(),
    tab: conversation.emitted('named')?.at(-1)?.[0],
  }
  for (const wrapper of [results, conversation, question]) wrapper.unmount()
  return names
}

it('is the title its client gave it on all three', async () => {
  const name = 'Build the demo'
  expect(await namesOf('01a29a4e-67c5-7000-8000-000000000001', name)).toEqual({
    result: name,
    question: name,
    tab: name,
  })
})

it('is its folder with no title, told from the folder’s other sessions by when it began', async () => {
  const name = 'orchard · Jan 5, 2024, 18:40'
  const names = await namesOf('01a29a4e-67c5-7000-8000-000000000002', null)
  expect(names).toEqual({ result: name, question: name, tab: name })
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

it('signs a move under a comment and a mention on another task, whose signature names nobody', async () => {
  const session = '01a29a4e-67c5-7000-8000-000000000005'
  vi.stubGlobal('fetch', async () =>
    sessionNamesAnswer([namedSession(session, { client: 'claude', title: 'Move the export' })]),
  )
  const move = {
    action: 'transitioned' as const,
    at: STARTED,
    author: 'claude',
    detail: 'deferred: Waits for the notes',
    eventId: 72,
    identity: { state: 'confirmed' as const, source: 'meta', session_id: session, agent_id: null },
  }
  const [line] = mentionLines([
    {
      at: STARTED,
      author: 'claude',
      author_session: { client: 'claude', session_id: session },
      by_person: false,
      comment_id: 41,
      from: 'MAIN-265',
      in: 'comment',
      quote: 'The step waits for the export.',
    },
  ])
  const signed = [
    mount(InspectorCommentMove, { props: { move }, global }),
    mount(InspectorMentionLine, {
      props: { item: workItemFixture('Export', 1), line, when: () => '10:00' },
      global,
    }),
  ]
  await vi.waitFor(() =>
    expect(signed.map((wrapper) => wrapper.get('.meta-who').text())).toEqual([
      'Move the export',
      'Move the export',
    ]),
  )
  for (const wrapper of signed) wrapper.unmount()
})

const nothing = () => null

it('names the person at this window «you» wherever a record or a claim is signed by them', () => {
  const said: string[] = []
  const Names = defineComponent({
    setup() {
      const { holderInLine, holderName, signature } = useSessionNames()
      said.push(
        holderName('user'),
        signature('', '', 'user'),
        holderInLine('user'),
        // An agent that signs a name of its own, and one whose conversation signs beside it.
        holderName('worker'),
        signature('01a29a4e', '', 'user'),
      )
      return nothing
    },
  })
  mount(Names, { global })
  expect(said).toEqual(['You', 'You', 'you', 'worker', 'user'])
})
