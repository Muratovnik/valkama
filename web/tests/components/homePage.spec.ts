/**
 * The home page: what waits for the owner, what was opened last, every space and what came to an
 * end lately. Each block reads, waits, is empty and fails on its own, and each row leads where it
 * says.
 */
import { h, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HomePage from '@/pages/planning/home/HomePage.vue'

import { provideInbox } from '@/features/input-requests/composables/useInbox.ts'
import type { Inbox } from '@/features/input-requests/composables/useInbox.ts'
import { questionAddress, requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'
import { provideSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'

import type { InputRequestEntry, WaitingSession } from '@/shared/api/inputRequestModel.ts'
import { planningSpaceRoute, planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformPlanningReady } from '@/shared/api/platformPlanningTypes.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useRecentStore } from '@/shared/stores/recentStore.ts'

import { WAIT_MARK } from '../fixtures/waits.ts'
import { requestEntry, waitingSession } from '../support/inputRequests.ts'
import { ended, outcomeRow, outcomesAnswer } from '../support/outcomes.ts'
import type { OutcomeRow } from '../support/outcomes.ts'
import { asked } from '../support/purposeQuestions.ts'
import { requestUrl } from '../support/request.ts'
import { sessionNamesAnswer } from '../support/sessionNames.ts'

// The line of projects in no space reads the project registry; this spec is about the blocks.
vi.mock('@/shared/api/spaceWindowApi.ts', async () => {
  const { noRegistryModule } = await import('../support/noRegistry.ts')
  return noRegistryModule()
})

const NOW = Date.parse('2026-10-24T12:00:00Z')
const STORE = requestEntry().target.space_ref.data_scope_id
const space = (space_key: string, title: string) => ({
  space_ref: { data_scope_id: STORE, space_key },
  title,
  work_item_count: 3,
  default_project: null,
  projects: [],
})
const SPACES = [space('TASK', 'Example'), space('NEW', 'New space')]
const listed = (spaces = SPACES) => uiReady<PlatformPlanningReady>({ planning_spaces: [], spaces })

/** What the server answers of what the work came to; a rejection stands for no answer. */
let outcomes: (query: URLSearchParams) => Promise<Response>
const answerOutcomes = (rows: readonly OutcomeRow[]) => {
  outcomes = async (query) => Response.json(outcomesAnswer(rows, query))
}

interface Waiting {
  entries: InputRequestEntry[]
  failed: boolean
  read: boolean
  sessions: WaitingSession[]
}

function mountHome(
  options: {
    locale?: 'en' | 'ru'
    missingSpace?: string
    portfolio?: PlatformUiState<PlatformPlanningReady>
    waiting?: Partial<Waiting>
    writable?: boolean
  } = {},
) {
  const { locale = 'en', missingSpace, portfolio = listed(), waiting, writable = true } = options
  const total = reactive({
    entries: waiting?.entries ?? [],
    failed: waiting?.failed ?? false,
    refresh: vi.fn(async () => {}),
    result: waiting?.read === false ? null : {},
    sessions: waiting?.sessions ?? [],
    waits: () => true,
  })
  const openConversation = vi.fn((_selection: object) => true)
  const props = reactive({ portfolio, store: STORE, missingSpace })
  const shell = mount(
    {
      setup() {
        provideInbox({ total } as unknown as Inbox)
        provideSpaceNames(
          ref(SPACES.map(({ space_ref, title }) => ({ ...space_ref, name: title }))),
        )
        provideSpaceWindow(() => (writable ? STORE : null), vi.fn())
        provideTranscriptOpening({ open: openConversation })
      },
      render: () => h(HomePage, props),
    },
    {
      attachTo: document.body,
      global: {
        plugins: [
          createI18n({ legacy: false, locale, fallbackLocale: 'en', messages, pluralRules }),
        ],
      },
    },
  )
  const home = shell.getComponent(HomePage)
  /** One block of the page by its heading. */
  const block = (title: string) => {
    const found = home
      .findAll('section')
      .find((each) => each.get('h2').text() === title && each.attributes('aria-labelledby'))
    if (!found) throw new Error(`no block ${title}`)
    return found
  }
  const rows = (title: string) => block(title).findAll('li')
  return { block, home, openConversation, props, rows, total }
}

type Home = ReturnType<typeof mountHome>
const titles = (home: Home) =>
  home.rows('Waiting for you').map((row) => row.get('.row-title').text())
const cards = (home: Home) => home.block('Spaces').findAll('[data-space]')
const words = (home: Home, title: string) =>
  home.block(title).get('[role="status"], .state-notice').text()

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  answerOutcomes([])
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const [path, query] = requestUrl(input).split('?')
    return path === '/api/planning/outcomes'
      ? outcomes(new URLSearchParams(query))
      : sessionNamesAnswer([])
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const question = (n: number) => {
  const entry = requestEntry()
  const request_id = `22222222-2222-4222-8222-22222222222${n}`
  entry.request = { ...entry.request, request_id, title: `Question ${n}` }
  return entry
}

describe('what waits for the owner', () => {
  const review = asked('review', [], { title: 'Accept the export' })

  it('puts the stopped conversations first, says what each is, and leads there', async () => {
    const home = mountHome({
      waiting: { entries: [question(1), review], sessions: [waitingSession()] },
    })
    expect(titles(home)).toEqual(['Rename the export', 'Question 1', 'Accept the export'])
    expect(home.rows('Waiting for you').map((row) => row.get('.row-line').text())).toEqual([
      'awaiting an answer · TASK-7',
      'Question · TASK-7 · Example',
      'Result to accept · TASK-7 · Example',
    ])
    const [session, first] = home.rows('Waiting for you')
    await first.get('a').trigger('click')
    expect(home.home.emitted('go')).toEqual([
      [requestsRoute(null, { question: questionAddress(question(1)), tab: 'answer' })],
    ])
    await session.get('button').trigger('click')
    expect(home.openConversation.mock.lastCall?.at(0)).toEqual({
      session_id: waitingSession().session,
      client: 'claude',
      sessionTitle: 'Rename the export',
    })
  })

  it('narrows to one kind where both wait, with the number of each', async () => {
    const home = mountHome({ waiting: { entries: [question(1), question(2), review] } })
    const choices = home.block('Waiting for you').findAll('[role="radio"]')
    expect(choices.map((choice) => choice.text())).toEqual(['All 3', 'Questions 2', 'To accept 1'])
    await choices[2].trigger('click')
    expect(titles(home)).toEqual(['Accept the export'])
    home.total.entries = [question(1), question(2)]
    await flushPromises()
    expect(home.block('Waiting for you').find('[role="radio"]').exists()).toBe(false)
    expect(titles(home)).toEqual(['Question 1', 'Question 2'])
  })

  it('shows the first five and a way to all of them', async () => {
    const home = mountHome({ waiting: { entries: [1, 2, 3, 4, 5, 6].map((n) => question(n)) } })
    expect(titles(home)).toHaveLength(5)
    const all = home.block('Waiting for you').get('.waiting-all')
    expect(all.text()).toBe('Show all 6')
    await all.trigger('click')
    expect(home.home.emitted('go')).toEqual([[requestsRoute()]])
  })
})

describe('what was opened last', () => {
  it('lists tasks and conversations, the latest first, and each opens again', async () => {
    const recent = useRecentStore()
    recent.note({
      kind: 'task',
      data_scope_id: STORE,
      space_key: 'TASK',
      reference: 'TASK-7',
      title: 'Confirm deployment',
    })
    vi.setSystemTime(NOW + 60_000)
    recent.note({ kind: 'conversation', session_id: 'chat-9', client: 'codex', title: 'Tidy up' })
    vi.setSystemTime(NOW + 180_000)
    const { home, openConversation, rows } = mountHome()
    const list = rows('Opened recently')
    expect(list.map((row) => [row.get('.row-title').text(), row.get('.row-line').text()])).toEqual([
      ['Tidy up', 'Conversation'],
      ['Confirm deployment', 'TASK-7 · Example'],
    ])
    expect(list.map((row) => row.get('time').text())).toEqual([
      '2\u{A0}min\u{A0}ago',
      '3\u{A0}min\u{A0}ago',
    ])
    await list[0].get('button').trigger('click')
    expect(openConversation.mock.lastCall?.at(0)).toEqual({
      session_id: 'chat-9',
      client: 'codex',
      sessionTitle: 'Tidy up',
    })
    await list[1].get('a').trigger('click')
    const { space_ref } = requestEntry().target
    expect(home.emitted('go')).toEqual([
      [planningTargetRoute({ reference: 'TASK-7', space_ref, writable: true })],
    ])
  })
})

describe('the spaces', () => {
  it('gives every space a card that is a link to its board, and counts nothing on it', async () => {
    const home = mountHome()
    expect(cards(home).map((card) => card.text())).toEqual(['Example/ TASK', 'New space/ NEW'])
    const [, second] = cards(home)
    const link = second.get('a[data-part="open-space"]')
    expect(link.attributes('href')).toBe(
      serializePlatformRoute(planningSpaceRoute(SPACES[1].space_ref)),
    )
    await link.trigger('click')
    expect(home.home.emitted('open-space')).toEqual([[SPACES[1].space_ref]])
  })

  it('tells two stores’ spaces of one key apart', () => {
    const other = { data_scope_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', space_key: 'TASK' }
    const home = mountHome({
      portfolio: listed([SPACES[0], { ...SPACES[0], space_ref: other }]),
    })
    const keys = cards(home).map((card) => card.get('[data-part="key"]').text())
    expect(keys).toEqual(['/ TASK · 111111…', '/ TASK · bbbbbb…'])
    // A space of an attached store is opened read-only, so nothing offers to change it.
    expect(cards(home).map((card) => card.find('[data-part="configure"]').exists())).toEqual([
      true,
      false,
    ])
  })

  it.each([
    [true, listed(), 'new-space'],
    [true, uiEmpty<PlatformPlanningReady>(), 'create-first'],
    [false, listed(), null],
    [false, uiEmpty<PlatformPlanningReady>(), null],
  ])('offers a new space where the store can be written (%s)', (writable, portfolio, part) => {
    const block = mountHome({ portfolio, writable }).block('Spaces')
    const offers = block.findAll('[data-part="new-space"], [data-part="create-first"]')
    expect(offers.map((offer) => offer.attributes('data-part'))).toEqual(part ? [part] : [])
  })
})

describe('the latest events', () => {
  it('names the end each task came to, a goal filed as new, and what ended under a goal', async () => {
    answerOutcomes([
      outcomeRow('TASK-2', {
        came_to: null,
        goal_or_stage: true,
        title: 'First release',
        under: ended({ completed: 3, cancelled: 1 }),
      }),
      outcomeRow('TASK-4'),
      outcomeRow('TASK-9', { came_to: 'filed', goal_or_stage: true, title: 'Second release' }),
      outcomeRow('NEW-1', { came_to: 'cancelled' }),
    ])
    const { home, rows } = mountHome()
    await flushPromises()
    const list = rows('Latest events')
    expect(list.map((row) => row.get('.row-title').text())).toEqual([
      'First release',
      'Work TASK-4',
      'Second release',
      'Work NEW-1',
    ])
    const facts = list.map((row) =>
      Array.from(row.get('.row-line').element.children, (fact) => fact.textContent?.trim()),
    )
    expect(facts).toEqual([
      ['Under it: 3 done, 1 cancelled · TASK-2 · Example'],
      ['Done', 'TASK-4 · Example'],
      ['New goal · TASK-9 · Example'],
      ['Cancelled', 'NEW-1 · New space'],
    ])
    await list[0].get('a').trigger('click')
    expect(home.emitted('go')).toHaveLength(1)
  })

  it('keeps what is on show when a later read fails', async () => {
    answerOutcomes([outcomeRow('TASK-4')])
    const { home, rows } = mountHome()
    await flushPromises()
    outcomes = async () => new Response('{}', { status: 500 })
    await home.vm.refresh()
    await flushPromises()
    expect(rows('Latest events')).toHaveLength(1)
  })
})

describe('each block on its own', () => {
  it('waits in outlines of what it holds, painted only when the wait is long', async () => {
    outcomes = () => new Promise(() => {})
    const home = mountHome({ portfolio: uiLoading(), waiting: { read: false } })
    const waits = ['Waiting for you', 'Spaces', 'Latest events'].map((title) => home.block(title))
    expect(waits.map((block) => block.findAll('[aria-busy="true"]').length)).toEqual([1, 1, 1])
    expect(waits.some((block) => block.find(WAIT_MARK).exists())).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(waits.every((block) => block.find(WAIT_MARK).exists())).toBe(true)
    expect(home.block('Opened recently').find('[aria-busy="true"]').exists()).toBe(false)
  })

  it('says each absence in one line', async () => {
    const home = mountHome({ portfolio: uiEmpty() })
    await flushPromises()
    expect(
      ['Waiting for you', 'Opened recently', 'Spaces', 'Latest events'].map((title) =>
        home.block(title).get('.state-notice').text(),
      ),
    ).toEqual([
      'Nothing waits for your answer',
      'Tasks and conversations you open will be here',
      'No spaces yet',
      'No task has come to an end yet',
    ])
  })

  it('says what was not read beside the way to read it again, and spares the others', async () => {
    outcomes = async () => new Response('{}', { status: 500 })
    const home = mountHome({
      portfolio: uiError('offline'),
      waiting: { failed: true, read: false },
    })
    await flushPromises()
    expect(words(home, 'Waiting for you')).toContain('What waits for you could not be read.')
    expect(words(home, 'Spaces')).toContain('The spaces could not be read.')
    expect(words(home, 'Latest events')).toContain('The events could not be read.')
    expect(home.block('Opened recently').text()).not.toContain('could not')
    await home.block('Waiting for you').get('button').trigger('click')
    expect(home.total.refresh).toHaveBeenCalledOnce()
    await home.block('Spaces').get('.result-notice button').trigger('click')
    expect(home.home.emitted('retry')).toHaveLength(1)
    answerOutcomes([outcomeRow('TASK-4')])
    await home.block('Latest events').get('.result-notice button').trigger('click')
    await flushPromises()
    expect(home.rows('Latest events')).toHaveLength(1)
  })

  it('names the space an address asked for and this workstation lacks, over the spaces', () => {
    const { block, home } = mountHome({ missingSpace: 'GONE' })
    expect(home.get('.home > :first-child').text()).toContain('Space GONE was not found.')
    expect(home.get('.home > :first-child').find('button').exists()).toBe(false)
    expect(block('Spaces').findAll('[data-space]')).toHaveLength(2)
  })
})
