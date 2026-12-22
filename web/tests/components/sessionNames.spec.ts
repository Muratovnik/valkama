/**
 * One session has one name wherever a person meets it: in the live queue, over the result of its
 * turn, over the question it asked and on the tab of its conversation. The server reads all four
 * from one place (`live_sessions.names`), and these are the four that draw it.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { liveList } from '@/widgets/app-nav/utils/liveList.ts'
import { rowTitle } from '@/widgets/app-nav/utils/liveWords.ts'

import { askerName } from '@/features/input-requests/utils/askerName.ts'
import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'
import TurnResults from '@/features/session-open/TurnResults.vue'

import { i18n } from '@/shared/i18n/index.ts'

import { liveSession } from '../support/liveFrame.ts'

const SESSION = '01a29a4e-67c5-7000-8000-000000000001'
const ROW = {
  event_id: 1,
  session: SESSION,
  client: 'codex',
  at: '2024-01-05T18:00:00Z',
  reference: 'MAIN-2',
  task: 'Demo stand',
  title: null,
  folder: 'orchard',
  message: null,
}
const global = { plugins: [i18n], stubs: { OpenAction: true } }

afterEach(() => vi.unstubAllGlobals())

async function namesOf(title: string | null) {
  const folder = 'orchard'
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(
      url.startsWith('/api/planning/turn-results')
        ? {
            items: [{ ...ROW, title, folder }],
            has_more: false,
          }
        : {
            state: 'ready',
            entries: [],
            name: { title, folder },
            skipped: 0,
            before: null,
            after: 'tail',
            live: false,
          },
    ),
  )
  const [entry] = liveList([], [liveSession(SESSION, { title, folder })]).live
  const results = mount(TurnResults, { props: { scope: null }, global })
  const conversation = mount(TranscriptPanel, {
    props: { inline: true, target: { client: 'codex', session_id: SESSION } },
    global,
  })
  await flushPromises()
  const names = {
    queue: rowTitle(i18n.global.t, entry),
    result: results.get('.turn-action').text(),
    question: askerName({
      author: `codex (session ${SESSION})`,
      author_session: {
        client: 'codex',
        session_id: SESSION,
        ...(title ? { title } : { folder }),
      },
    }),
    tab: conversation.emitted('named')?.at(-1)?.[0],
  }
  results.unmount()
  conversation.unmount()
  return names
}

it('is the title its client gave it on all four', async () => {
  const name = 'Build the demo'
  expect(await namesOf(name)).toEqual({ queue: name, result: name, question: name, tab: name })
})

it('is its folder with no title, told from the folder’s other sessions by its id', async () => {
  const name = 'orchard · 01a29a4e-67c5'
  const { queue, ...rest } = await namesOf(null)
  expect(rest).toEqual({ result: name, question: name, tab: name })
  // The queue draws the id only where two rows of it share the folder (navHeldGroups).
  expect(queue).toBe('orchard')
})

it('leaves a subagent the name it signed with, since the session is its parent’s', () => {
  expect(
    askerName({
      author: `worker-b (session ${SESSION})`,
      author_session: { client: 'codex', session_id: SESSION, agent_id: 'w1', title: 'Parent' },
    }),
  ).toBe('worker-b')
})

it('puts the session’s name first, then what the agent said as words alone, then the task', async () => {
  const said = {
    ...ROW,
    title: 'Build the demo',
    folder: 'orchard',
    reference: 'MAIN-2',
    task: 'Demo stand',
    message:
      '## Done\n\nSee **the** [report](https://example.test/r) ![x](https://example.test/p.png)',
  }
  vi.stubGlobal('fetch', async () =>
    Response.json({
      items: [
        said,
        {
          ...ROW,
          event_id: 2,
          session: '01a29a4e-67d9-7000-8000-000000000002',
          folder: 'orchard',
          message: '---',
        },
      ],
      has_more: false,
    }),
  )
  const wrapper = mount(TurnResults, { props: { scope: null }, global })
  try {
    await flushPromises()
    const [one, other] = wrapper.findAll('li')
    expect(one.get('.turn-action').text()).toBe('Build the demo')
    expect(one.get('.turn-said').text()).toMatch(/^Done See the report/u)
    expect(one.findAll('.turn-said a, .turn-said img')).toHaveLength(0)
    expect(one.get('.turn-time').text()).toMatch(/^MAIN-2 Demo stand · codex · /u)
    // With no title it is told from its folder's other sessions by its id.
    expect(other.get('.turn-action').text()).toBe('orchard · 01a29a4e-67d9')
    // A message with no words in it takes no line.
    expect(other.find('.turn-said').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})
