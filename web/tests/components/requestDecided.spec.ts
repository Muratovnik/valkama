/**
 * «Decided» in «Needs my answer»: the owner's own answers can be found again, and one that was
 * replaced is never read as the one in force. The oracle is its passage of DESIGN.md.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { fetchDecidedRequests, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry, InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { deferred } from '../fixtures/workItem.ts'
import { inboxTab } from '../support/inboxMenu.ts'
import { answered, requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { RequestsShell } from '../support/requestsShell.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchDecidedRequests: vi.fn(),
  fetchInputRequests: vi.fn(),
}))
vi.mock('@/shared/api/turnResultApi.ts', () => ({
  fetchSpaceChanges: vi.fn(() => Promise.reject(new Error('not read here'))),
  fetchTurnResults: vi.fn(() => Promise.reject(new Error('not read here'))),
}))
residentView(requestListView)

const mounted: VueWrapper[] = []
/** The same answer to a question of its own number and title. */
function decision(n: number, title = `Decision ${n}`): InputRequestEntry {
  const entry = answered(requestEntry())
  const request_id = `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
  return { ...entry, request: { ...entry.request, request_id, title } }
}
/** Yes at noon the day before, then No. */
function changed(): InputRequestEntry {
  const entry = decision(1, 'Pick a region')
  return {
    ...entry,
    request: {
      ...entry.request,
      answers: { proceed: false },
      answer_version: 2,
      history: [
        {
          version: 1,
          answers: { proceed: true },
          own: {},
          field_notes: {},
          note: null,
          answered_by: 'user',
          by_person: true,
          answered_at: '2026-10-23T12:00:00Z',
        },
      ],
    },
  }
}
const page = (items: InputRequestEntry[], more: Partial<InputRequestList> = {}) => ({
  ...requestList(items),
  waiting: null,
  ...more,
})
const calls = () => vi.mocked(fetchDecidedRequests).mock.calls.map(([asked]) => asked)
const titles = (wrapper: VueWrapper) =>
  wrapper.findAll('[data-decided] .request-title').map((title) => title.text())
async function open() {
  const wrapper = mount(RequestsShell, {
    props: { open: true, primaryScopeId: requestEntry().target.space_ref.data_scope_id },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')], stubs: { teleport: true, OpenAction: true } },
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}
async function openDecided() {
  const wrapper = await open()
  await inboxTab(wrapper, 'Decided').trigger('click')
  await flushPromises()
  return wrapper
}
async function search(wrapper: VueWrapper, words: string) {
  await wrapper.get('input[type="search"]').setValue(words)
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-10-24T13:00:00Z') })
  vi.resetAllMocks()
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
})
afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
})

it('reads nothing until its tab is opened, then finds by words once typing rests', async () => {
  vi.mocked(fetchDecidedRequests).mockImplementation(async ({ words }) =>
    page(words ? [changed()] : [changed(), decision(2)]),
  )
  const wrapper = await open()
  expect(calls()).toHaveLength(0)
  await inboxTab(wrapper, 'Decided').trigger('click')
  await flushPromises()
  expect(titles(wrapper)).toEqual(['Pick a region', 'Decision 2'])
  expect(wrapper.get('.decided-status').text()).toContain('Decisions: 2.')

  const field = wrapper.get('input[type="search"]')
  await field.setValue('reg')
  await search(wrapper, ' region ')
  expect(calls().map(({ offset, words }) => [words, offset])).toEqual([
    ['', 0],
    ['region', 0],
  ])
  expect(titles(wrapper)).toEqual(['Pick a region'])
})

it('shows the answer in force, and one it replaced only as replaced', async () => {
  vi.mocked(fetchDecidedRequests).mockResolvedValue(page([changed()]))
  const wrapper = await openDecided()
  const row = wrapper.get('[data-decided="TASK-7"]')
  expect(row.find('.request-history-version').exists()).toBe(false)
  expect(row.get('.request-reply').text()).toContain('No')

  // The words may be the replaced answer's, so a search shows it at once.
  await search(wrapper, 'yes')
  const old = wrapper.get('.request-history-version').text()
  expect(old).toContain('Yes')
  expect(old).toMatch(/replaced .*Oct 24/u)
})

it('drops a page that lands after the words moved on', async () => {
  const slow = deferred<InputRequestList>()
  vi.mocked(fetchDecidedRequests).mockImplementation(({ words }) =>
    words === 'old' ? slow.promise : Promise.resolve(page([decision(2, words || 'All')])),
  )
  const wrapper = await openDecided()
  await search(wrapper, 'old')
  await search(wrapper, 'new')
  slow.resolve(page([decision(3, 'old')]))
  await flushPromises()
  expect(titles(wrapper)).toEqual(['new'])
})

it('brings the next page under the first, each answer once, with focus on what came', async () => {
  vi.mocked(fetchDecidedRequests).mockImplementation(async ({ offset }) =>
    offset
      ? page([decision(2), decision(3)], { total: 3 })
      : page([decision(1), decision(2)], { limit: 20, total: 3, has_more: true }),
  )
  const wrapper = await openDecided()
  await present(
    wrapper.findAll('button').find((button) => button.text() === 'Show 1 more'),
    'Show 1 more',
  ).trigger('click')
  await flushPromises()
  expect(calls().at(-1)?.offset).toBe(2)
  expect(titles(wrapper)).toEqual(['Decision 1', 'Decision 2', 'Decision 3'])
  expect(document.activeElement?.textContent).toContain('Decision 3')
  expect(wrapper.text()).not.toContain('Show 1 more')
})

it('never calls a failed read an empty one, and reads again by a press beside it', async () => {
  vi.mocked(fetchDecidedRequests).mockRejectedValueOnce(new Error('down'))
  const wrapper = await openDecided()
  expect(wrapper.text()).toContain('Could not read your decisions.')
  expect(wrapper.text()).not.toContain('You have not answered')
  vi.mocked(fetchDecidedRequests).mockResolvedValue(page([]))
  await wrapper.get('.decided-status button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('You have not answered any questions yet')
  await search(wrapper, 'dinosaur')
  expect(wrapper.text()).toContain('No decisions hold these words')
})
