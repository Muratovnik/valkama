/**
 * What «Needs my answer» holds beside its list: a draft, across the ways the questions are shown
 * and over a refresh after which its question is in no list any more, and a question that only its
 * address names. The oracle is its passage of DESIGN.md:
 * a draft is kept until the person deletes it and is said with its words, and the row, the number
 * on the tab and the place on the way agree.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'
import { questionAddress, requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import {
  fetchInputRequest,
  fetchInputRequests,
  InputRequestError,
} from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { answered, requestEntry, requestList, twoQuestions } from '../support/inputRequests.ts'
import { noticesSaid } from '../support/noticesSaid.ts'
import { present } from '../support/present.ts'
import { answer, checkedLabels } from '../support/radioAnswers.ts'
import { asksBeforeLeaving, requestRows, rowTitles, showRow } from '../support/requestsHost.ts'
import { RequestsShell } from '../support/requestsShell.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))
// What is new stands beside the questions and is none of theirs.
vi.mock('@/features/session-open/SpaceChanges.vue', () => ({ default: { template: '<i />' } }))
vi.mock('@/features/session-open/TurnResults.vue', () => ({ default: { template: '<i />' } }))

const POLL = 30_000
const wrappers: VueWrapper[] = []
residentView(requestListView)

const serve = (items: InputRequestEntry[]) =>
  vi.mocked(fetchInputRequests).mockImplementation(async () => requestList(items))
async function open(
  locale: 'en' | 'ru' = 'en',
  more: Partial<InstanceType<typeof RequestsShell>['$props']> = {},
  provide = {},
) {
  const wrapper = mount(RequestsShell, {
    props: { open: true, ...more },
    attachTo: document.body,
    global: {
      plugins: [createAppI18n(locale)],
      provide,
      stubs: { teleport: true, OpenAction: true },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
const tabs = (wrapper: VueWrapper) => wrapper.findAll('[role="tab"]').map((tab) => tab.text())
/** What a refresh of the page left of a draft, by the identity it was written under. */
function keep(entry: InputRequestEntry, draft: Partial<RequestDraft>) {
  const kept = { [requestIdentity(entry)]: JSON.stringify({ ...EMPTY_DRAFT, ...draft }) }
  sessionStorage.setItem('valkama:draft:1:requests', JSON.stringify(kept))
}

/** The question under the number of the task its own was merged into. */
function mergedAway() {
  const moved = requestEntry()
  moved.target.reference = 'TASK-9'
  moved.request = {
    ...moved.request,
    reference: 'TASK-9',
    work_item_id: '33333333-3333-4333-8333-333333333339',
  }
  return moved
}

beforeEach(() => {
  sessionStorage.clear()
  vi.useFakeTimers({ now: Date.parse('2026-10-24T12:00:00Z') })
  vi.resetAllMocks()
})
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
})

describe('a draft whose question is not in the list', () => {
  it('is shown with its words once the question is gone, and leaves at a press', async () => {
    keep(requestEntry(), { note: 'Only after the backup', answers: { why: 'It is late' } })
    serve([])
    vi.mocked(fetchInputRequest).mockRejectedValue(new InputRequestError('not_found', 404))
    const { said, provide } = noticesSaid()
    const wrapper = await open('ru', {}, provide)
    const notice = wrapper.get('[data-lost-draft]')
    expect(notice.text()).toContain('Вопроса больше нет')
    expect(notice.text()).toContain('Only after the backup')
    expect(notice.text()).toContain('It is late')
    expect(asksBeforeLeaving()).toBe(true)
    // It is known now: the next read of the list asks for it no more.
    await vi.advanceTimersByTimeAsync(POLL)
    expect(fetchInputRequest).toHaveBeenCalledTimes(1)
    const remove = present(
      wrapper.findAll('button').find((button) => button.text() === 'Удалить черновик'),
      'the way to delete it',
    )
    remove.element.focus()
    await remove.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-lost-draft]').exists()).toBe(false)
    expect(asksBeforeLeaving()).toBe(false)
    expect(document.activeElement).not.toBe(document.body)
    // The press took the only copy of the words: the notice of it brings them back.
    said[0]?.action?.run()
    await flushPromises()
    expect(wrapper.get('[data-lost-draft]').text()).toContain('Only after the backup')
    expect(asksBeforeLeaving()).toBe(true)
  })

  it('is kept over a failed read, and its question is asked for at the next one', async () => {
    const [entry] = twoQuestions()
    keep(entry, { note: 'Only after the backup' })
    serve([])
    vi.mocked(fetchInputRequest).mockResolvedValue(entry)
    vi.mocked(fetchInputRequest).mockRejectedValueOnce(new InputRequestError('busy', 503))
    const wrapper = await open()
    expect(wrapper.find('[data-lost-draft]').exists()).toBe(false)
    expect(rowTitles(wrapper)).toEqual([])
    expect(asksBeforeLeaving()).toBe(true)
    await vi.advanceTimersByTimeAsync(POLL)
    expect(rowTitles(wrapper)).toEqual(['Newer question'])
    const card = await showRow(wrapper, 'Newer question')
    expect(card.get('textarea').element.value).toBe('Only after the backup')
  })

  it('goes with its question to the task that one was merged into', async () => {
    const moved = mergedAway()
    keep(requestEntry(), { answers: { proceed: true } })
    serve([])
    vi.mocked(fetchInputRequest).mockResolvedValue(moved)
    const wrapper = await open()
    const card = await showRow(wrapper, 'TASK-9')
    expect(checkedLabels(card)).toEqual(['Yes'])
    expect(fetchInputRequest).toHaveBeenCalledTimes(1)
  })

  it('goes there from the question on show too, which stands in the list once', async () => {
    serve([requestEntry()])
    const wrapper = await open()
    await showRow(wrapper, 'TASK-7')
    await answer(wrapper, 'Yes')
    serve([mergedAway()])
    vi.mocked(fetchInputRequest).mockResolvedValue(mergedAway())
    await vi.advanceTimersByTimeAsync(POLL)
    await flushPromises()
    const rows = requestRows(wrapper).map((row) => row.text())
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('TASK-9')
    expect(checkedLabels(wrapper.get('.request-card'))).toEqual(['Yes'])
  })

  it('stands in sight when the question was answered elsewhere', async () => {
    keep(requestEntry(), { note: 'Only after the backup' })
    serve([twoQuestions()[0]])
    vi.mocked(fetchInputRequest).mockResolvedValue(answered(requestEntry(), 'codex'))
    const wrapper = await open()
    // Not among the folded answers of the day, under a tab that says it holds something unsent.
    expect(rowTitles(wrapper)).toEqual(['Newer question', 'Confirm deployment'])
    expect(tabs(wrapper)[0]).toBe('Answer 1')
    const card = await showRow(wrapper, 'Confirm deployment')
    expect(card.text()).toContain('Only after the backup')
  })
})

it('keeps typed words and the comment with their question across a step to another and back', async () => {
  const [first, second] = twoQuestions()
  first.request.fields = [
    ...first.request.fields,
    { id: 'why', label: 'Why', type: 'text', required: false, options: [] },
  ]
  serve([first, second])
  const wrapper = await open()
  const held = () => {
    const card = wrapper.get('.request-card')
    const words = card.findAll('textarea').map(({ element }) => element.value)
    return [card.get('h3').text(), checkedLabels(card), words]
  }
  await answer(wrapper, 'Yes')
  await wrapper.get('textarea').setValue('It is late')
  await wrapper.get('[aria-label^="Comment on the block"]').trigger('click')
  await present(wrapper.findAll('textarea').at(-1), 'comment').setValue('Only after the backup')
  const written = ['Newer question', ['Yes'], ['It is late', 'Only after the backup']]
  expect(held()).toEqual(written)

  await wrapper.get('[aria-label="Next question"]').trigger('click')
  await flushPromises()
  expect(held()).toEqual(['Older question', [], []])
  await wrapper.get('[aria-label="Previous question"]').trigger('click')
  await flushPromises()
  expect(held()).toEqual(written)
})

it('counts a question on show from outside the scope as it stands in the list', async () => {
  const [listed, away] = twoQuestions()
  const scope = { space: away.target.space_ref, project: 'alpha', kinds: [], labels: [] }
  vi.mocked(fetchInputRequests).mockImplementation(async (options = {}) =>
    requestList(options.scope ? [listed] : [listed, away]),
  )
  vi.mocked(fetchInputRequest).mockResolvedValue(away)
  const at = requestsRoute(scope, { question: questionAddress(away), tab: null })
  const wrapper = await open('en', { at })
  const said = () => [
    tabs(wrapper)[0],
    wrapper.get('.request-navigator-now').text(),
    rowTitles(wrapper),
  ]
  const whole = ['Answer 2', 'Question 2 of 2', ['Newer question', 'Older question']]
  expect(said()).toEqual(whole)
  // Nor does it stop waiting at the next read, which does not bring it either.
  await vi.advanceTimersByTimeAsync(POLL)
  expect(said()).toEqual(whole)
  expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 2, incomplete: false }])
})

it('reads nothing in a window that shows no section', async () => {
  serve(twoQuestions())
  const wrapper = await open('en', { open: false, read: false })
  await vi.advanceTimersByTimeAsync(POLL)
  expect(fetchInputRequests).not.toHaveBeenCalled()
  await wrapper.setProps({ read: true })
  await flushPromises()
  expect(fetchInputRequests).toHaveBeenCalled()
})
