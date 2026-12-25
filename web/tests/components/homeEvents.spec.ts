import { h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

/**
 * The latest events of the home page (`HomeEvents`): which of its three lists, of which space and
 * how much of it, and how that choice is kept. What a row of the outcomes says is
 * `homePage.spec.ts`'s.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import HomeEvents from '@/pages/planning/home/HomeEvents.vue'

import { requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'

import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'

import { outcomeRow, outcomesAnswer } from '../support/outcomes.ts'
import type { OutcomeRow } from '../support/outcomes.ts'
import { requestBody, requestUrl, withSecurityBootstrap } from '../support/request.ts'
import { sessionNamesAnswer } from '../support/sessionNames.ts'
import { turnResult } from '../support/turnResult.ts'

const NOW = new Date(2026, 9, 24, 12)
const STORE = '33333333-3333-4333-8333-333333333333'
const NAMES = { TASK: 'Example', NEW: 'New space' }
const OUTCOMES = '/api/planning/outcomes'
const COURSE = '/api/planning/activity'
const REPLIES = '/api/planning/turn-results'

const event = (event_id: number, reference: string, more = {}) => ({
  event_id,
  reference,
  title: `Work ${reference}`,
  goal_or_stage: false,
  action: 'transitioned',
  state_category: 'completed',
  author: 'agent',
  at: '2026-10-24T09:00:00Z',
  ...more,
})
const reply = (event_id: number, more: Partial<TurnResult> = {}) =>
  turnResult(event_id, {
    title: `Conversation ${event_id}`,
    message: `Answer **${event_id}**`,
    ...more,
  })
/** What the server has, by the path of its read; null refuses the read. */
let served: { course: unknown[]; outcomes: readonly OutcomeRow[] | null; replies: TurnResult[] }
/** Every read and write of the block, as its address asked. */
let requests: { path: string; query: URLSearchParams; sent: unknown }[] = []
const askedOf = (path: string) =>
  requests.filter((each) => each.path === path).map(({ query }) => Object.fromEntries(query))

function answer(path: string, query: URLSearchParams): Response {
  if (path === COURSE)
    return Response.json({
      interface_version: '1',
      activity: served.course.slice(0, Number(query.get('limit'))),
    })
  if (path === REPLIES) return Response.json({ items: served.replies, has_more: false })
  if (path === `${REPLIES}/opened`) return Response.json({ event_id: 1 })
  if (path !== OUTCOMES) return sessionNamesAnswer([])
  return served.outcomes
    ? Response.json(outcomesAnswer(served.outcomes, query))
    : new Response('{}', { status: 500 })
}

const openConversation = vi.fn((_selection: object) => true)
function mountEvents() {
  const shell = mount(
    {
      setup() {
        provideSpaceNames(
          ref(
            Object.entries(NAMES).map(([space_key, name]) => ({
              data_scope_id: STORE,
              name,
              space_key,
            })),
          ),
        )
        provideTranscriptOpening({ open: openConversation })
      },
      render: () => h(HomeEvents, { store: STORE }),
    },
    {
      attachTo: document.body,
      global: {
        plugins: [
          createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages, pluralRules }),
        ],
      },
    },
  )
  return shell.getComponent(HomeEvents)
}
type Events = ReturnType<typeof mountEvents>
const rows = (home: Events) => home.findAll('li')
const facts = (home: Events) =>
  rows(home).map((row) =>
    Array.from(row.get('.row-line').element.children, (fact) => fact.textContent?.trim()).join(' '),
  )
async function pick(home: Events, label: string) {
  const radio = home.findAll('[role="radio"]').find((each) => each.text() === label)
  await radio?.trigger('click')
  await flushPromises()
}
async function press(home: Events, part: string, at = 0) {
  await home.findAll(`[data-part="${part}"]`)[at].trigger('click')
  await flushPromises()
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  openConversation.mockClear()
  requests = []
  served = { course: [], outcomes: [], replies: [] }
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap(async (input, init) => {
      const [path, words] = requestUrl(input).split('?')
      const query = new URLSearchParams(words)
      const sent = init?.body ? JSON.parse(requestBody(init.body)) : null
      requests.push({ path, query, sent })
      return answer(path, query)
    }),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('tells how the work goes on the word, and keeps that choice for the next time', async () => {
  const home = mountEvents()
  await flushPromises()
  expect([askedOf(OUTCOMES).length, askedOf(COURSE)]).toEqual([1, []])
  served.course = [
    event(4, 'TASK-9', { action: 'request_created', state_category: null }),
    event(3, 'TASK-9', { state_category: 'active' }),
    event(2, 'TASK-9', { action: 'created', state_category: 'triage' }),
  ]
  await pick(home, 'Course of work')
  expect(askedOf(COURSE)).toEqual([{ list: 'course', limit: '8' }])
  expect(facts(home)).toEqual([
    'Question asked · TASK-9 · Example',
    'In progress TASK-9 · Example',
    'New task · TASK-9 · Example',
  ])
  mountEvents()
  await flushPromises()
  expect([askedOf(OUTCOMES).length, askedOf(COURSE).length]).toEqual([1, 2])
})

it('narrows to a space kept from before, and to none that is gone', async () => {
  localStorage.setItem('valkama-home-events', JSON.stringify({ space: 'NEW' }))
  served.outcomes = [outcomeRow('NEW-1'), outcomeRow('TASK-1')]
  const home = mountEvents()
  await flushPromises()
  expect(askedOf(OUTCOMES).map(({ space }) => space)).toEqual(['NEW'])
  expect(home.get('[role="combobox"]').text()).toBe('New space')
  // Every row is of that space, so none names it.
  expect(facts(home)).toEqual(['Done NEW-1'])
  localStorage.setItem('valkama-home-events', JSON.stringify({ kind: 'all', space: 'GONE' }))
  mountEvents()
  await flushPromises()
  expect(askedOf(OUTCOMES).at(-1)).not.toHaveProperty('space')
})

const day = (date: number, count: number) =>
  Array.from({ length: count }, (_, n) =>
    outcomeRow(`TASK-${date}${n}`, { at: new Date(2026, 9, date, 9).toISOString() }),
  )

it('tells the outcomes by the day: its name, how much ended and what moved most', async () => {
  served.outcomes = [...day(24, 7), ...day(23, 2), ...day(20, 1)]
  const home = mountEvents()
  await flushPromises()
  const days = () => home.findAll('[data-part="day"]')
  const heads = () =>
    days().map((one) => [
      one.get('h3').text(),
      one.get('[data-part="totals"]').text(),
      one.findAll('li').length,
    ])
  expect(heads()).toEqual([
    ['Today', '7 done', 5],
    ['Yesterday', '2 done', 2],
  ])
  await press(home, 'more-events')
  expect(heads().at(-1)).toEqual(['Oct 20', '1 done', 1])
  expect(home.find('[data-part="more-events"]').exists()).toBe(false)
})

it('opens one day whole and folds it back under the same button, and says when it could not', async () => {
  served.outcomes = [...day(24, 7), ...day(23, 7)]
  const home = mountEvents()
  await flushPromises()
  const ways = () => home.findAll('[data-part="whole-day"]').map((way) => way.text())
  expect([rows(home).length, ways()]).toEqual([10, ['2 more', '2 more']])
  await press(home, 'whole-day', 1)
  expect([rows(home).length, ways()]).toEqual([12, ['2 more', 'Show less']])
  await home.vm.refresh()
  await flushPromises()
  expect(rows(home)).toHaveLength(12)
  await press(home, 'whole-day', 1)
  expect([rows(home).length, ways()]).toEqual([10, ['2 more', '2 more']])
  const kept = served.outcomes
  served.outcomes = null
  await press(home, 'whole-day')
  expect(rows(home)).toHaveLength(10)
  expect(home.text()).toContain('The events could not be read.')
  served.outcomes = kept
  await home.get('.result-notice button').trigger('click')
  await flushPromises()
  expect(rows(home)).toHaveLength(12)
})

it('opens the rest of the course in place and puts focus on the first row it brought', async () => {
  localStorage.setItem('valkama-home-events', JSON.stringify({ kind: 'course' }))
  served.course = Array.from({ length: 12 }, (_, n) => event(n + 1, `TASK-${n + 1}`))
  const home = mountEvents()
  await flushPromises()
  expect(rows(home)).toHaveLength(7)
  await press(home, 'more-events')
  expect(askedOf(COURSE).at(-1)).toEqual({ list: 'course', limit: '28' })
  expect(rows(home)).toHaveLength(12)
  // The button is gone, so focus stands on the first row it brought.
  expect(home.find('[data-part="more-events"]').exists()).toBe(false)
  expect(document.activeElement?.textContent).toContain('Work TASK-8')
})

it('tells what the agents answered, and an answer opened from here is read everywhere', async () => {
  served.replies = [
    reply(9, { reference: 'TASK-7', task: 'Confirm deployment' }),
    ...Array.from({ length: 8 }, (_, n) => reply(n + 1)),
  ]
  const home = mountEvents()
  await pick(home, 'Replies')
  expect(rows(home)).toHaveLength(7)
  expect(rows(home)[0].get('.row-title').text()).toBe('Conversation 9')
  expect(facts(home).slice(0, 2)).toEqual(['TASK-7 · Answer 9', 'sample · Answer 1'])
  await rows(home)[0].get('button').trigger('click')
  await flushPromises()
  expect(openConversation.mock.calls.map(([selection]) => selection)).toEqual([
    { session_id: 'session-9', client: 'claude', sessionTitle: 'Conversation 9' },
  ])
  expect(requests.filter(({ sent }) => sent).map(({ path, sent }) => [path, sent])).toEqual([
    [`${REPLIES}/opened`, { session: 'session-9', until: '2026-10-24T09:00:00Z' }],
  ])
  expect(home.text()).not.toContain('Conversation 9')
  await home.get('[data-part="all-replies"]').trigger('click')
  expect(home.emitted('go')).toEqual([[requestsRoute(null, { question: null, tab: 'news' })]])
})

it('keeps a list left for another as it was read, and reads it anew on the return', async () => {
  served.course = [event(1, 'TASK-9')]
  const home = mountEvents()
  await pick(home, 'Course of work')
  await pick(home, 'Replies')
  expect(home.text()).not.toContain('Work TASK-9')
  served.course = [event(2, 'TASK-8'), event(1, 'TASK-9')]
  const back = home.findAll('[role="radio"]').find((each) => each.text() === 'Course of work')
  await back?.trigger('click')
  expect(home.text()).toContain('Work TASK-9')
  await flushPromises()
  expect(home.text()).toContain('Work TASK-8')
})
