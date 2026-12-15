import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'

import {
  answerInputRequest,
  changeInputRequestAnswer,
  declineInputRequest,
  fetchInputRequest,
  fetchInputRequests,
  InputRequestError,
} from '@/shared/api/inputRequestApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { deferred } from '../fixtures/workItem.ts'
import { answered, requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { answer, checkedLabels, radios } from '../support/radioAnswers.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
  changeInputRequestAnswer: vi.fn(),
  declineInputRequest: vi.fn(),
  fetchInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))
type Wrapper = ReturnType<typeof mount>
const wrappers: Wrapper[] = []
const global = { plugins: [createAppI18n('en')] }
const button = (wrapper: Wrapper, name: string) =>
  present(
    wrapper
      .findAll('button')
      .find((control) => (control.attributes('aria-label') ?? control.text()) === name),
    name,
  )
function mounted(wrapper: Wrapper) {
  wrappers.push(wrapper)
  return wrapper
}
const hub = () =>
  mounted(
    mount(InputRequestsHub, {
      props: { open: true },
      attachTo: document.body,
      global: { ...global, stubs: { teleport: true } },
    }),
  )
const card = () =>
  mounted(
    mount(RequestCard, {
      props: { entry: requestEntry(), draft: EMPTY_DRAFT },
      attachTo: document.body,
      global,
    }),
  )
residentView(requestListView)

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList())
})
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
})

async function withAnswer(slow?: Promise<ReturnType<typeof requestList>>) {
  const wrapper = hub()
  await flushPromises()
  await answer(wrapper, 'Yes')
  if (slow) vi.mocked(fetchInputRequests).mockReturnValueOnce(slow)
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
  vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(requestEntry()))
  await button(wrapper, 'Send').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('You answered')
  return wrapper
}

function otherAnswer() {
  const newer = answered(requestEntry())
  newer.request = {
    ...newer.request,
    note: 'New answer',
    answer_version: 2,
    revision: 3,
    answers: { proceed: false },
    history: [
      {
        version: 1,
        answers: { proceed: true },
        own: {},
        field_notes: {},
        note: null,
        answered_by: 'user',
        by_person: true,
        answered_at: '2026-10-24T12:00:00Z',
      },
    ],
  }
  vi.mocked(fetchInputRequest).mockResolvedValue(newer)
  window.dispatchEvent(new StorageEvent('storage', { key: 'valkama:question-write' }))
}

// A failed read or write used to disable the control that held focus, which
// dropped focus to the page under the dialog, where Escape no longer reached it,
// and its sentence promised a kept draft whether or not anything was typed.
describe('a question that could not be read or sent', () => {
  it('checks the visible draft on return to Questions when a new answer was announced on Findings', async () => {
    const wrapper = await withAnswer()
    const section = (label: string) =>
      present(
        wrapper.findAll('[role="tab"]').find((tab) => tab.text() === label),
        label,
      )
    await button(wrapper, 'Change answer').trigger('click')
    await answer(wrapper, 'No')
    await section('Findings').trigger('click')
    await flushPromises()
    expect(section('Findings').attributes('aria-selected')).toBe('true')
    otherAnswer()
    await flushPromises()
    await section('Questions').trigger('click')
    await flushPromises()
    expect(section('Questions').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-current-answer]').text()).toContain('New answer')
    expect(button(wrapper, 'Save change').attributes('disabled')).toBeDefined()
  })

  it('refreshes after storage even if initial post-write polling was still running', async () => {
    const list = deferred<ReturnType<typeof requestList>>()
    const wrapper = await withAnswer(list.promise)
    otherAnswer()
    await flushPromises()
    list.resolve(requestList([]))
    await flushPromises()
    expect(wrapper.text()).toContain('New answer')
  })

  it('does not post from the obsolete revision after storage announced a different answer', async () => {
    const wrapper = await withAnswer()
    await button(wrapper, 'Change answer').trigger('click')
    await answer(wrapper, 'No')
    const list = deferred<ReturnType<typeof requestList>>()
    vi.mocked(fetchInputRequests).mockReturnValueOnce(list.promise)
    otherAnswer()
    await flushPromises()
    await button(wrapper, 'Save change').trigger('click')
    await flushPromises()
    list.resolve(requestList([]))
    await flushPromises()
    expect(wrapper.text()).toContain('New answer')
    expect(changeInputRequestAnswer).not.toHaveBeenCalled()
  })

  it('holds a listed question from the other window’s signal through a failed list read', async () => {
    const wrapper = hub()
    await flushPromises()
    await answer(wrapper, 'No')
    const read = deferred<ReturnType<typeof requestList>>()
    vi.mocked(fetchInputRequests).mockReturnValueOnce(read.promise)
    window.dispatchEvent(new StorageEvent('storage', { key: 'valkama:question-write' }))
    await flushPromises()
    const blocked = button(wrapper, 'Send').attributes('disabled') !== undefined
    read.reject(new Error('offline'))
    await flushPromises()
    expect(blocked).toBe(true)
    expect(button(wrapper, 'Send').attributes('disabled')).toBeDefined()
    expect(button(wrapper, "Don't answer").attributes('disabled')).toBeDefined()
    await button(wrapper, 'Refresh').trigger('click')
    await flushPromises()
    expect(checkedLabels(wrapper)).toEqual(['No'])
    expect(button(wrapper, 'Send').attributes('disabled')).toBeUndefined()
    expect(answerInputRequest).not.toHaveBeenCalled()
  })

  it('recovers a held draft after a transient failure while reading the answer from another window', async () => {
    const wrapper = hub()
    await flushPromises()
    await answer(wrapper, 'No')
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
    vi.mocked(fetchInputRequest)
      .mockRejectedValueOnce(new Error('connection dropped'))
      .mockResolvedValue(answered(requestEntry()))
    window.dispatchEvent(new StorageEvent('storage', { key: 'valkama:question-write' }))
    await flushPromises()
    expect(fetchInputRequest).toHaveBeenCalledOnce()
    expect(checkedLabels(wrapper)).toEqual(['No'])
    expect(button(wrapper, 'Send').attributes('disabled')).toBeDefined()
    expect(button(wrapper, "Don't answer").attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Could not check the latest answer')
    await button(wrapper, 'Refresh').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('You answered')
    expect(fetchInputRequest).toHaveBeenCalledTimes(2)
  })

  it('does not offer to change an old answer while another window has announced an update and the queue list is slow', async () => {
    const wrapper = await withAnswer()
    const list = deferred<ReturnType<typeof requestList>>()
    vi.mocked(fetchInputRequests).mockReturnValueOnce(list.promise)
    otherAnswer()
    await flushPromises()
    const wasBlocked = button(wrapper, 'Change answer').attributes('disabled') !== undefined
    list.resolve(requestList([]))
    await flushPromises()
    expect(wrapper.text()).toContain('New answer')
    expect(wasBlocked).toBe(true)
  })
  it('still counts the pending question after Check status and the next poll', async () => {
    const entry = requestEntry()
    vi.mocked(answerInputRequest)
      .mockRejectedValueOnce(new InputRequestError('unknown', 503))
      .mockResolvedValueOnce(answered(entry))
    vi.mocked(fetchInputRequest).mockResolvedValue(entry)
    const inbox = hub()
    await flushPromises()
    const count = () => inbox.emitted('count')?.at(-1)
    expect(count()).toEqual([{ value: 1, incomplete: false }])
    await answer(inbox, 'Yes')
    await button(inbox, 'Send').trigger('click')
    await flushPromises()
    await button(inbox, 'Check status').trigger('click')
    await flushPromises()
    expect(count()).toEqual([{ value: 1, incomplete: false }])
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(inbox.text()).toContain('Waiting for an answer: 1')
    expect(checkedLabels(inbox)).toEqual(['Yes'])
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
    await button(inbox, 'Send').trigger('click')
    await flushPromises()
    expect(count()).toEqual([{ value: 0, incomplete: false }])
    expect(inbox.text()).toContain('You answered')
  })

  it('counts a retained draft again once the pending question returns to the list', async () => {
    vi.mocked(fetchInputRequest).mockResolvedValue(requestEntry())
    const inbox = hub()
    await flushPromises()
    await answer(inbox, 'Yes')
    vi.mocked(fetchInputRequests).mockResolvedValueOnce(requestList([]))
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(inbox.emitted('count')?.at(-1)).toEqual([{ value: 0, incomplete: false }])
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(inbox.emitted('count')?.at(-1)).toEqual([{ value: 1, incomplete: false }])
    expect(checkedLabels(inbox)).toEqual(['Yes'])
  })

  it('keeps the answer received from a poll while Check status was still reading', async () => {
    const stale = deferred<ReturnType<typeof requestEntry>>()
    vi.mocked(declineInputRequest).mockRejectedValueOnce(new InputRequestError('unknown', 503))
    vi.mocked(fetchInputRequest).mockReturnValueOnce(stale.promise)
    const wrapper = card()
    await button(wrapper, "Don't answer").trigger('click')
    await button(wrapper, "Don't answer").trigger('click')
    await flushPromises()
    await button(wrapper, 'Check status').trigger('click')
    expect(fetchInputRequest).toHaveBeenCalledOnce()
    await wrapper.setProps({ entry: answered(requestEntry()) })
    expect(wrapper.text()).toContain('You answered')
    stale.resolve(requestEntry())
    await flushPromises()
    expect(wrapper.text()).toContain('You answered')
  })

  it('says drafts are kept only when one exists, and takes focus to the failure it reports', async () => {
    const wrapper = hub()
    await flushPromises()
    vi.mocked(fetchInputRequests).mockRejectedValue(new Error('offline'))
    const refresh = button(wrapper, 'Refresh')
    ;(refresh.element as HTMLElement).focus()
    await refresh.trigger('click')
    expect(refresh.attributes('disabled')).toBeUndefined()
    await flushPromises()
    const failure = wrapper.get('.request-toolbar [role="alert"]')
    expect(failure.text()).toBe('Questions could not be refreshed.')
    expect(document.activeElement).toBe(failure.element)
    await answer(wrapper, 'No')
    expect(wrapper.get('.request-toolbar [role="alert"]').text()).toBe(
      'Questions could not be refreshed. Your drafts are kept.',
    )
    // A poll that fails says so without taking focus from the field being answered.
    const field = radios(wrapper)[0]?.element as HTMLElement
    field.focus()
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(document.activeElement).toBe(field)
  })

  it('does not promise a kept draft after a refused decline with nothing typed', async () => {
    vi.mocked(declineInputRequest).mockRejectedValue(new InputRequestError('rejected', 409))
    const wrapper = card()
    await button(wrapper, "Don't answer").trigger('click')
    await button(wrapper, "Don't answer").trigger('click')
    await flushPromises()
    const reason = wrapper.get('[role="alert"]')
    expect(reason.text()).toBe('This request changed or closed. Check its status.')
    expect(document.activeElement).toBe(reason.element)
  })
})
