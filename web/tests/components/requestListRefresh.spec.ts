/**
 * Answering in «Needs my answer» while its list is read again: an answer and a read that cross
 * leave every question once, the answered one answered where it stood and waiting nowhere, what
 * is still out as the person filled it, and what the read brought new in the list.
 */

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import {
  answerInputRequest,
  fetchInputRequest,
  fetchInputRequests,
  InputRequestError,
} from '@/shared/api/inputRequestApi.ts'
import type {
  InputRequestEntry,
  InputRequestField,
  InputRequestList,
} from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { deferred } from '../fixtures/workItem.ts'
import { chooseInMenu } from '../support/inboxMenu.ts'
import { firstAnswer, requestEntry, requestList } from '../support/inputRequests.ts'
import { heldAnswer } from '../support/pendingAnswer.ts'
import { present } from '../support/present.ts'
import { checkedLabels } from '../support/radioAnswers.ts'
import { RequestsHost, rowTitles, showRow } from '../support/requestsHost.ts'
import { residentView } from '../support/residentView.ts'
import { reviewRecommendations } from '../support/reviewRecommendations.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
  fetchInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))

const POLL = 30_000
const wrappers: VueWrapper[] = []

const recommends: InputRequestField = {
  id: 'route',
  label: 'Route',
  type: 'choice',
  required: true,
  options: [
    { id: 'keep', label: 'Keep' },
    { id: 'merge', label: 'Merge', recommended: true },
  ],
}
function question(id: number, title: string): InputRequestEntry {
  const entry = requestEntry()
  entry.request = {
    ...entry.request,
    request_id: `22222222-2222-4222-8222-00000000000${id}`,
    title,
    created_at: `2026-10-24T10:0${id}:00Z`,
    fields: [recommends],
  }
  return entry
}
/** Newest first, as the server lists them. */
const first = question(3, 'First question')
const second = question(2, 'Second question')
const asked = question(4, 'Asked meanwhile')
const answered = (entry: InputRequestEntry): InputRequestEntry => ({
  ...entry,
  request: {
    ...entry.request,
    status: 'answered',
    answers: { route: 'merge' },
    ...firstAnswer,
    answered_by: 'user',
    by_person: true,
    resolved_at: '2026-10-24T12:00:00Z',
    revision: entry.request.revision + 1,
  },
})

function hub() {
  const wrapper = mount(RequestsHost, {
    props: { open: true },
    attachTo: document.body,
    global: {
      plugins: [createAppI18n('en')],
      stubs: { teleport: true },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}
/** The question on show, which has to be this one. */
function cardOf(wrapper: VueWrapper, title: string) {
  const card = wrapper.get('.request-card')
  expect(card.get('h3').text()).toBe(title)
  return card
}
const step = (wrapper: VueWrapper, name: string) =>
  wrapper.get(`button[aria-label="${name}"]`).trigger('click')
async function press(wrapper: VueWrapper, name: string) {
  const button = present(
    wrapper.findAll('button').find((control) => control.text() === name),
    `button ${name}`,
  )
  await button.trigger('click')
  await flushPromises()
}

residentView(requestListView)

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.mocked(fetchInputRequest).mockImplementation(async (_target, id) =>
    present(
      [first, second, asked].find((entry) => entry.request.request_id === id),
      'question',
    ),
  )
})
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
})

describe('answering while the list is read again', () => {
  it('checks a reopened queue before retrying a refused answer, even when the first read fails', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([first, second]))
    vi.mocked(answerInputRequest).mockRejectedValueOnce(new InputRequestError('changed', 409))
    const wrapper = hub()
    await flushPromises()
    const current = () => cardOf(wrapper, 'First question')
    await current().get('input[value="merge"]').setValue(true)
    await press(wrapper, 'Send')
    await wrapper.setProps({ open: false })
    await flushPromises()
    const read = deferred<InputRequestList>()
    vi.mocked(fetchInputRequests).mockReturnValueOnce(read.promise)
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(checkedLabels(current())).toEqual(['Merge'])
    expect(current().text()).not.toContain('Answer status')
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(current().text()).toContain('Answer status · Loading')
    expect(current().text()).not.toContain('Waiting for the server')
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
    read.reject(new Error('Offline'))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
    expect(current().text()).toContain('Could not check the latest answer')
    expect(current().text()).not.toContain('Answer status · Loading')
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(checkedLabels(current())).toEqual(['Merge'])
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(first))
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(2)
    const closed = await showRow(wrapper, 'First question')
    expect(closed.get('.request-state').text()).toContain('You answered')
  })

  it('keeps a write in flight across closing the queue, while other questions stay writable', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([first, second]))
    const write = heldAnswer()
    vi.mocked(answerInputRequest).mockImplementationOnce(write.reply)
    const wrapper = hub()
    await flushPromises()
    await cardOf(wrapper, 'First question').get('input[value="merge"]').setValue(true)
    await press(wrapper, 'Send')
    await wrapper.setProps({ open: false })
    await flushPromises()
    await wrapper.setProps({ open: true })
    await flushPromises()
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    const waiting = 'Waiting for the server…'
    const other = await showRow(wrapper, 'Second question')
    expect(other.get('input[value="keep"]').attributes('disabled')).toBeUndefined()
    expect(other.text()).not.toContain(waiting)
    const held = await showRow(wrapper, 'First question')
    const buttons = held.get('.request-pair')
    expect(buttons.attributes('aria-busy')).toBe('true')
    expect(buttons.get('[role="status"] .visually-hidden').text()).toBe(waiting)
    expect(buttons.get('[role="status"] svg').attributes('aria-hidden')).toBe('true')
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([second]))
    vi.mocked(fetchInputRequest).mockResolvedValueOnce(answered(first))
    write.resolve(answered(first))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
    expect(wrapper.text()).not.toContain(waiting)
    // The reader pressed nothing in it since the section was opened again, so it stays on show.
    expect(cardOf(wrapper, 'First question').get('.request-state').text()).toContain('You answered')
    expect(wrapper.get('.request-status').text()).toBe('Waiting for an answer: 1')
  })

  it('keeps a refused choice blocked across views and steps until its status is checked', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([first, second]))
    vi.mocked(answerInputRequest).mockRejectedValueOnce(new InputRequestError('changed', 409))
    const wrapper = hub()
    await flushPromises()
    const current = () => cardOf(wrapper, 'First question')
    await current().get('input[value="merge"]').setValue(true)
    await press(wrapper, 'Send')
    expect(current().get('[role="alert"]').text()).toContain('draft is kept')
    await chooseInMenu(wrapper, 'view', 'One at a time')
    await step(wrapper, 'Next question')
    await cardOf(wrapper, 'Second question').get('input[value="keep"]').setValue(true)
    await chooseInMenu(wrapper, 'view', 'List')
    await showRow(wrapper, 'First question')
    expect(current().get('[role="alert"]').text()).toContain('draft is kept')
    expect(checkedLabels(current())).toEqual(['Merge'])
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
    await press(wrapper, 'Check status')
    expect(checkedLabels(current())).toEqual(['Merge'])
    expect(checkedLabels(await showRow(wrapper, 'Second question'))).toEqual(['Keep'])
    await showRow(wrapper, 'First question')
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([second]))
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(first))
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(2)
    const closed = await showRow(wrapper, 'First question')
    expect(closed.get('.request-state').text()).toContain('You answered')
  })

  it('settles an answer even when another question is on screen when it lands', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValueOnce(requestList([first, second]))
    const write = heldAnswer()
    vi.mocked(answerInputRequest).mockImplementationOnce(write.reply)
    const wrapper = hub()
    await flushPromises()
    await cardOf(wrapper, 'First question').get('input[value="merge"]').setValue(true)
    await press(wrapper, 'Send')
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
    await chooseInMenu(wrapper, 'view', 'One at a time')
    expect(cardOf(wrapper, 'First question').attributes('aria-busy')).toBe('true')
    await step(wrapper, 'Next question')
    await cardOf(wrapper, 'Second question').get('input[value="keep"]').setValue(true)
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([second]))
    write.resolve(answered(first))
    await flushPromises()
    // The answer lands on a question that is not on show, and leaves the one that is where it was.
    expect(checkedLabels(cardOf(wrapper, 'Second question'))).toEqual(['Keep'])
    const closed = await showRow(wrapper, 'First question')
    expect(closed.get('.request-state').text()).toContain('You answered')
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
  })

  it('takes a read that lands while the answers are out, and loses neither', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValueOnce(requestList([first, second]))
    const writes = [heldAnswer(), heldAnswer()]
    vi.mocked(answerInputRequest)
      .mockImplementationOnce(present(writes[0], 'first write').reply)
      .mockImplementationOnce(present(writes[1], 'second write').reply)
    const wrapper = hub()
    await flushPromises()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    expect(answerInputRequest).toHaveBeenCalledTimes(2)

    // The poll reads the list while both answers are out: the server still lists both, at the
    // revision they were asked at, and a question asked meanwhile.
    vi.mocked(fetchInputRequests).mockResolvedValueOnce(requestList([asked, first, second]))
    await vi.advanceTimersByTimeAsync(POLL)
    await flushPromises()
    expect(rowTitles(wrapper)).toEqual(['Asked meanwhile', 'First question', 'Second question'])
    // What is out stays as it was filled.
    for (const title of ['First question', 'Second question'])
      expect(checkedLabels(await showRow(wrapper, title))).toEqual(['Merge'])

    // The answers land; the reads after them no longer list what they answered.
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([asked]))
    present(writes[0], 'first write').resolve(answered(first))
    present(writes[1], 'second write').resolve(answered(second))
    await flushPromises()
    for (const title of ['First question', 'Second question'])
      expect(wrapper.text()).toContain(title)
    expect(wrapper.get('.request-status').text()).toBe('Waiting for an answer: 1')
    expect(wrapper.get('.request-recommended-result').text()).toBe('Sent: 2 of 2.')
  })

  it('believes no read that began before an answer landed', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValueOnce(requestList([first, second]))
    const wrapper = hub()
    await flushPromises()
    // The poll's read hangs; it was begun before the answer and still lists the question.
    const stale = deferred<InputRequestList>()
    vi.mocked(fetchInputRequests).mockReturnValueOnce(stale.promise)
    await vi.advanceTimersByTimeAsync(POLL)
    const signal = present(vi.mocked(fetchInputRequests).mock.calls[1], 'poll')[0]?.signal

    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(first))
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([second]))
    const card = cardOf(wrapper, 'First question')
    await card.get('input[value="merge"]').setValue(true)
    await press(wrapper, 'Send')
    expect(signal?.aborted).toBe(true)
    stale.resolve(requestList([first, second]))
    await flushPromises()

    expect(rowTitles(wrapper)).toEqual(['First question', 'Second question'])
    const closed = await showRow(wrapper, 'First question')
    expect(closed.get('.request-state').text()).toContain('You answered')
    expect(wrapper.get('.request-status').text()).toBe('Waiting for an answer: 1')
  })
})
