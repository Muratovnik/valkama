import { h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

/**
 * The latest events of the home page (`HomeEvents`): which list, of which space and how much of
 * it, and how that choice is kept. What a row says is `homePage.spec.ts`'s.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import HomeEvents from '@/pages/planning/home/HomeEvents.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'

import { requestUrl } from '../support/request.ts'

const STORE = '33333333-3333-4333-8333-333333333333'
const NAMES = { TASK: 'Example', NEW: 'New space' }
const outcome = (event_id: number, reference: string, more = {}) => ({
  event_id,
  reference,
  title: `Work ${reference}`,
  goal_or_stage: false,
  action: 'transitioned',
  state_category: 'completed',
  author: 'agent',
  at: '2026-10-24T12:00:00Z',
  ...more,
})
let outcomes: (query: URLSearchParams) => Promise<Response>
/** Every read of the events, as its address asked. */
let askedEvents: string[] = []
const answerOutcomes = (activity: unknown[]) => {
  outcomes = async (query) =>
    Response.json({
      interface_version: '1',
      activity: activity.slice(0, Number(query.get('limit'))),
    })
}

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

beforeEach(() => {
  localStorage.clear()
  askedEvents = []
  answerOutcomes([])
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const query = requestUrl(input).split('?')[1]
    askedEvents.push(query)
    return outcomes(new URLSearchParams(query))
  })
})
afterEach(() => vi.unstubAllGlobals())

it('tells how the work goes on the word, and keeps that choice for the next time', async () => {
  const home = mountEvents()
  await flushPromises()
  expect(askedEvents).toEqual(['list=outcomes&limit=8'])
  answerOutcomes([
    outcome(4, 'TASK-9', { action: 'request_created', state_category: null }),
    outcome(3, 'TASK-9', { state_category: 'active' }),
    outcome(2, 'TASK-9', { action: 'created', state_category: 'triage' }),
  ])
  await pick(home, 'Course of work')
  expect(askedEvents.at(-1)).toBe('list=course&limit=8')
  expect(facts(home)).toEqual([
    'Question asked · TASK-9 · Example',
    'In progress TASK-9 · Example',
    'New task · TASK-9 · Example',
  ])
  mountEvents()
  await flushPromises()
  expect(askedEvents.at(-1)).toBe('list=course&limit=8')
})

it('narrows to a space kept from before, and to none that is gone', async () => {
  localStorage.setItem('valkama-home-events', JSON.stringify({ space: 'NEW' }))
  answerOutcomes([outcome(1, 'NEW-1')])
  const home = mountEvents()
  await flushPromises()
  expect(askedEvents).toEqual(['list=outcomes&limit=8&space=NEW'])
  expect(home.get('[role="combobox"]').text()).toBe('New space')
  // Every row is of that space, so none names it.
  expect(facts(home)).toEqual(['Done NEW-1'])
  localStorage.setItem('valkama-home-events', JSON.stringify({ kind: 'all', space: 'GONE' }))
  mountEvents()
  await flushPromises()
  expect(askedEvents.at(-1)).toBe('list=outcomes&limit=8')
})

it('opens the rest in place, says when it could not, and keeps it open on a refresh', async () => {
  const many = Array.from({ length: 12 }, (_, n) => outcome(n + 1, `TASK-${n + 1}`))
  answerOutcomes(many)
  const home = mountEvents()
  await flushPromises()
  expect(rows(home)).toHaveLength(7)
  outcomes = async () => new Response('{}', { status: 500 })
  await home.get('[data-part="more-events"]').trigger('click')
  await flushPromises()
  expect(rows(home)).toHaveLength(7)
  expect(home.text()).toContain('The events could not be read.')
  answerOutcomes(many)
  await home.get('.result-notice button').trigger('click')
  await flushPromises()
  expect(askedEvents.at(-1)).toBe('list=outcomes&limit=28')
  expect(rows(home)).toHaveLength(12)
  expect(home.find('[data-part="more-events"]').exists()).toBe(false)
  // The button is gone, so focus stands on the first row it brought.
  expect(document.activeElement?.textContent).toContain('Work TASK-8')
  await home.vm.refresh()
  await flushPromises()
  expect(rows(home)).toHaveLength(12)
})
