/**
 * Accepting what is recommended in several blocks at once, in the list of everything waiting:
 * nothing is chosen until the person presses, nothing is sent until they press again, and each
 * block is written by its own record, so one that did not go keeps what was filled, says why and
 * stays in the list to be sent again. What changed after the list opened does not go.
 */

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RequestList from '@/features/input-requests/components/RequestList.vue'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import {
  answerInputRequest,
  fetchInputRequest,
  InputRequestError,
} from '@/shared/api/inputRequestApi.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import actionFixture from '../fixtures/server/request-option-actions.json'
import { deferred } from '../fixtures/workItem.ts'
import { answerIn } from '../support/failureAnswer.ts'
import { firstAnswer, requestEntry, requestList } from '../support/inputRequests.ts'
import { pendingAnswer } from '../support/pendingAnswer.ts'
import { present } from '../support/present.ts'
import { checkedLabels } from '../support/radioAnswers.ts'
import { keepsChoice, showRow } from '../support/requestsHost.ts'
import { reviewRecommendations } from '../support/reviewRecommendations.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
  fetchInputRequest: vi.fn(),
}))

type Wrapper = VueWrapper
/** What the server says of a write it refuses, which no sentence of the list repeats. */
const ANSWER = 'the question was answered in another window'
const wrappers: Wrapper[] = []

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
const recommendsNothing: InputRequestField = {
  ...recommends,
  options: [
    { id: 'keep', label: 'Keep' },
    { id: 'merge', label: 'Merge' },
  ],
}
function question(id: string, title: string, field: InputRequestField): InputRequestEntry {
  const entry = requestEntry()
  entry.request = {
    ...entry.request,
    request_id: `22222222-2222-4222-8222-00000000000${id}`,
    title,
    fields: [field],
  }
  return entry
}
const first = question('1', 'First question', recommends)
const second = question('2', 'Second question', recommends)
const third = question('3', 'Third question', recommendsNothing)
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
    revision: 2,
  },
})

/** The list as its host holds it: the drafts, and a question replaced by what its write said. */
function list(recommendAll = true) {
  const entries = [first, second, third]
  const wrapper: Wrapper = mount(RequestList, {
    props: {
      answered: [],
      drafts: {},
      entries,
      failed: false,
      loading: false,
      partial: false,
      recommendAll,
      result: requestList(entries),
      waiting: new Set(entries.map((entry) => requestIdentity(entry))),
      ...keepsChoice(() => wrapper),
      onDraft: (key: string, draft: RequestDraft) => {
        const { drafts } = wrapper.props() as { drafts: Record<string, RequestDraft> }
        void wrapper.setProps({ drafts: { ...drafts, [key]: draft } })
      },
    },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')] },
  })
  wrappers.push(wrapper)
  return wrapper
}
const button = (wrapper: Wrapper, name: string) =>
  present(
    wrapper.findAll('button').find((control) => control.text() === name),
    `button ${name}`,
  )
async function press(wrapper: Wrapper, name: string) {
  await button(wrapper, name).trigger('click')
  await flushPromises()
}

const sentTitles = () =>
  vi.mocked(answerInputRequest).mock.calls.map(([entry]) => entry.request.title)

beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('accepting what is recommended in all the blocks', () => {
  it('lists every selected write and only the text that will go with each answer', async () => {
    const wrapper = list()
    const written = JSON.stringify(actionFixture).replaceAll('route answers', '`route` answers')
    const { request } = validateInputRequestDetail(JSON.parse(written))
    const edit = structuredClone(first)
    edit.request.fields = [
      ...request.fields,
      { ...recommendsNothing, id: 'manual', label: 'Manual' },
      { ...recommendsNothing, id: 'alternate', label: 'Alternative' },
      { id: 'text', label: 'Explanation', required: false, type: 'text', options: [] },
      {
        id: 'hidden',
        label: 'Unused',
        required: false,
        type: 'text',
        options: [],
        under: { field: 'route', option: 'keep' },
      },
    ]
    const draft: RequestDraft = {
      answers: {
        manual: 'keep',
        text: 'Keep the [old](https://example.test/) notes',
        hidden: 'not sent',
      },
      comments: { manual: 'review by Sunday', alternate: 'my other option' },
      note: 'For this question only',
      changing: null,
    }
    await wrapper.setProps({ entries: [edit, second], drafts: { [requestIdentity(edit)]: draft } })
    await reviewRecommendations(wrapper)
    const preview = wrapper.get('.request-recommended-list')
    const rows = preview.findAll('.request-recommended-item')
    const details = present(rows[0], 'first answer')
    expect(details.findAll('[data-option-action]')).toHaveLength(3)
    expect(details.text()).toContain('MAIN-42')
    // A step written with code in it reads as its words.
    expect(details.text()).toContain('The route answers 410')
    expect(details.text()).not.toContain('`')
    expect(details.text()).toContain('Nothing.')
    expect(details.text()).not.toContain('Waits for the vendor.')
    expect(details.text()).toContain('Manual: Keep')
    expect(details.text()).toContain('review by Sunday')
    expect(details.text()).toContain('my other option')
    // Drawn as it will be read: words, never the marks of a link.
    expect(details.text()).toContain('Explanation: Keep the old notes')
    expect(details.text()).toContain('For this question only')
    expect(details.text()).not.toContain('not sent')
    expect(rows[1]?.text()).not.toContain('For this question only')
    expect(answerInputRequest).not.toHaveBeenCalled()
    vi.mocked(answerInputRequest).mockImplementation(async (entry) => answered(entry))
    await press(wrapper, 'Send answers: 2')
    expect(vi.mocked(answerInputRequest).mock.calls[0]?.slice(1)).toEqual([
      { route: 'drop', manual: 'keep', text: 'Keep the [old](https://example.test/) notes' },
      'For this question only',
      { field_notes: { manual: 'review by Sunday' }, own: { alternate: 'my other option' } },
    ])
    expect(vi.mocked(answerInputRequest).mock.calls[1]?.[2]).toBe('')
  })

  it('does not send an answer whose action details changed after the list opened', async () => {
    const wrapper = list()
    const { request } = validateInputRequestDetail(structuredClone(actionFixture))
    const edit = structuredClone(first)
    edit.request.fields = request.fields
    await wrapper.setProps({ entries: [edit, second] })
    await reviewRecommendations(wrapper)
    const newer = structuredClone(edit)
    const option = present(newer.request.fields[0]?.options[0], 'chosen option')
    option.actions = option.actions?.slice(1)
    await wrapper.setProps({ entries: [newer, second] })
    const row = wrapper.get('.request-recommended-item')
    expect(row.get('[data-row-why]').text()).toContain('changed or closed')
    expect(row.get('input').attributes('disabled')).toBeDefined()
    vi.mocked(answerInputRequest).mockImplementation(async (entry) => answered(entry))
    await press(wrapper, 'Send answers: 1')
    expect(sentTitles()).toEqual(['Second question'])
  })

  it('is not offered where the list is not told to offer it', () => {
    expect(list(false).find('.request-toolbar [aria-haspopup="menu"]').exists()).toBe(false)
  })

  it('lists what would go and how many are left out, choosing and sending nothing', async () => {
    const wrapper = list()
    expect(wrapper.text()).not.toContain('Review recommendations')
    await reviewRecommendations(wrapper)
    expect(wrapper.get('.request-recommended-list').attributes('role')).toBe('region')
    const items = wrapper.findAll('.request-recommended-item').map((item) => item.text())
    expect(items).toEqual([
      'TASK-7 · First questionTo operatorRoute: Merge · suggested',
      'TASK-7 · Second questionTo operatorRoute: Merge · suggested',
    ])
    expect(wrapper.get('.request-recommended-left').text()).toBe(
      'No matching recommendation for 1\u{A0}more.',
    )
    expect(button(wrapper, 'Send answers: 2').exists()).toBe(true)
    expect((wrapper.props() as { drafts: unknown }).drafts).toEqual({})
    expect(answerInputRequest).not.toHaveBeenCalled()
  })

  it('sends each listed block through its own record; what did not go stays filled with its reason', async () => {
    vi.mocked(answerInputRequest).mockImplementation(async (entry) => {
      if (entry.request.request_id === second.request.request_id)
        throw new InputRequestError('changed', 409, { detail: ANSWER })
      return answered(entry)
    })
    const wrapper = list()
    await reviewRecommendations(wrapper)
    const accept = button(wrapper, 'Send answers: 2')
    ;(accept.element as HTMLElement).focus()
    await press(wrapper, 'Send answers: 2')
    expect(
      vi
        .mocked(answerInputRequest)
        .mock.calls.map(([entry, values]) => [entry.request.title, values]),
    ).toEqual([
      ['First question', { route: 'merge' }],
      ['Second question', { route: 'merge' }],
    ])
    const result = wrapper.get('.request-recommended-result')
    expect(result.text()).toBe(
      'The server confirmed 1 of 2 on submission. Not confirmed — 1. Check each question for the latest status.',
    )
    expect(document.activeElement).toBe(result.element)
    // What went left the list; what did not stays there with its reason.
    expect(wrapper.findAll('.request-recommended-item')).toHaveLength(1)
    const row = wrapper.get('.request-recommended-item')
    expect(row.text()).toContain('Second question')
    expect(row.get('[data-row-why]').text()).toBe(
      'This request changed or closed. Check its status.',
    )
    expect(answerIn(row)).toBe(ANSWER)
    const sent = await showRow(wrapper, 'First question')
    expect(sent.get('.request-state').text()).toContain('You answered')
    // What went folds: no form is left in it.
    expect(sent.findAll('input[type="radio"]')).toHaveLength(0)
    const failed = await showRow(wrapper, 'Second question')
    expect(failed.get('.request-foot [role="alert"]').text()).toBe(
      'This request changed or closed. Check its status; your draft is kept.',
    )
    expect(answerIn(failed.get('.request-foot'))).toBe(ANSWER)
    expect(checkedLabels(failed)).toEqual(['Merge'])
    expect(checkedLabels(await showRow(wrapper, 'Third question'))).toEqual([])
  })

  it('checks a lost response after a successful write without sending that answer again', async () => {
    const saved = new Map<string, InputRequestEntry>()
    vi.mocked(answerInputRequest).mockImplementation(async (entry) => {
      const result = answered(entry)
      saved.set(entry.request.request_id, result)
      if (entry.request.request_id === second.request.request_id)
        throw new TypeError('Connection lost after the server saved the answer')
      return result
    })
    vi.mocked(fetchInputRequest).mockImplementation(async (_, id) =>
      present(saved.get(id), 'saved answer'),
    )
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    const uncertain = await showRow(wrapper, 'Second question')
    expect(uncertain.get('.request-foot [role="alert"]').text()).toContain('could not be confirmed')
    expect(checkedLabels(uncertain)).toEqual(['Merge'])
    expect(wrapper.get('.request-recommended-result').text()).toContain('Not confirmed — 1')
    await press(wrapper, 'Check status')
    expect(fetchInputRequest).toHaveBeenCalledExactlyOnceWith(
      second.target,
      second.request.request_id,
    )
    expect(uncertain.get('.request-state').text()).toContain('You answered')
    expect(uncertain.find('.request-unsent').exists()).toBe(false)
    expect(answerInputRequest).toHaveBeenCalledTimes(2)
  })

  it('sends again only what did not go, once its question is read and is still as shown', async () => {
    vi.mocked(answerInputRequest)
      .mockResolvedValueOnce(answered(first))
      .mockRejectedValueOnce(new InputRequestError('unavailable', 503))
      .mockResolvedValueOnce(answered(second))
    vi.mocked(fetchInputRequest).mockResolvedValue(structuredClone(second))
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    await press(wrapper, 'Send answers: 1')
    expect(sentTitles()).toEqual(['First question', 'Second question', 'Second question'])
    expect(wrapper.get('.request-recommended-result').text()).toBe('Sent: 1 of 1.')
    expect(wrapper.find('.request-recommended-list').exists()).toBe(false)
  })

  it('counts an answer already recorded as sent and does not write it a second time', async () => {
    vi.mocked(answerInputRequest)
      .mockResolvedValueOnce(answered(first))
      .mockRejectedValueOnce(new TypeError('Connection lost after the server saved the answer'))
    vi.mocked(fetchInputRequest).mockResolvedValue(answered(second))
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    await press(wrapper, 'Send answers: 1')
    expect(answerInputRequest).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.request-recommended-result').text()).toBe('Sent: 1 of 1.')
  })

  it('counts it so once the question waits no more, with no second press', async () => {
    vi.mocked(answerInputRequest)
      .mockResolvedValueOnce(answered(first))
      .mockRejectedValueOnce(new TypeError('Connection lost after the server saved the answer'))
    const read = deferred<InputRequestEntry>()
    vi.mocked(fetchInputRequest).mockReturnValue(read.promise)
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    await wrapper.setProps({ entries: [third], waiting: new Set([requestIdentity(third)]) })
    // Until it is read, nothing is said of a change nobody has seen.
    expect(wrapper.get('[data-row-why]').text()).not.toContain('changed or closed')
    read.resolve(answered(second))
    await flushPromises()
    expect(wrapper.get('.request-recommended-result').text()).toBe('Sent: 2 of 2.')
    expect(wrapper.find('.request-recommended-list').exists()).toBe(false)
    expect(answerInputRequest).toHaveBeenCalledTimes(2)
  })

  it('does not send again a question that came back changed', async () => {
    vi.mocked(answerInputRequest)
      .mockResolvedValueOnce(answered(first))
      .mockRejectedValueOnce(new InputRequestError('changed', 409))
    const newer = structuredClone(second)
    newer.request.revision = 2
    vi.mocked(fetchInputRequest).mockResolvedValue(newer)
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    await press(wrapper, 'Send answers: 1')
    expect(sentTitles()).toEqual(['First question', 'Second question'])
    expect(wrapper.get('.request-recommended-result').text()).toContain('Not confirmed — 1')
    expect(wrapper.get('.request-recommended-item').text()).toContain('Second question')
  })

  it('says all went when they did', async () => {
    vi.mocked(answerInputRequest).mockImplementation(async (entry) => answered(entry))
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await press(wrapper, 'Send answers: 2')
    expect(wrapper.get('.request-recommended-result').text()).toBe('Sent: 2 of 2.')
  })

  it('takes no second press while its writes are out', async () => {
    vi.mocked(answerInputRequest).mockImplementation(pendingAnswer)
    const wrapper = list()
    await reviewRecommendations(wrapper)
    const accept = button(wrapper, 'Send answers: 2')
    ;(accept.element as HTMLElement).focus()
    await press(wrapper, 'Send answers: 2')
    // Filled, the questions recommend nothing more; what was sent stays listed under the press.
    expect(accept.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(accept.element)
    expect(wrapper.findAll('.request-recommended-item')).toHaveLength(2)
    await press(wrapper, 'Send answers: 2')
    expect(answerInputRequest).toHaveBeenCalledTimes(2)
  })

  it('takes no question asked after it opened until it is opened again', async () => {
    const wrapper = list()
    await reviewRecommendations(wrapper)
    await wrapper.setProps({ entries: structuredClone([first, second, third]) })
    expect(button(wrapper, 'Send answers: 2').exists()).toBe(true)
    const added = structuredClone(second)
    added.request.title = 'New arrival'
    added.request.request_id = '77777777-7777-4777-8777-777777777777'
    const entries = [first, second, third, added]
    await wrapper.setProps({
      entries,
      waiting: new Set(entries.map((entry) => requestIdentity(entry))),
    })
    expect(wrapper.get('.request-recommended-list').text()).not.toContain('New arrival')
    expect(button(wrapper, 'Send answers: 2').exists()).toBe(true)
    await reviewRecommendations(wrapper)
    expect(button(wrapper, 'Send answers: 3').exists()).toBe(true)
    await wrapper.get('button[aria-label="Close preview"]').trigger('click')
    expect(wrapper.find('.request-recommended-list').exists()).toBe(false)
    expect(answerInputRequest).not.toHaveBeenCalled()
  })
})
