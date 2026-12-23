/**
 * What agents propose, approved with one list (`RequestRecommendedAll`): split by what comes of
 * it, each row as its question's button says it, and nothing in it that cancels work under way,
 * accepts a result or closes a goal.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RequestList from '@/features/input-requests/components/RequestList.vue'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import { answerInputRequest, InputRequestError } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { firstAnswer, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import {
  answerField,
  asked,
  groupAsked,
  putOffAsked,
  waitingWrite,
} from '../support/purposeQuestions.ts'
import { keepsChoice } from '../support/requestsHost.ts'
import { reviewRecommendations } from '../support/reviewRecommendations.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
}))

type Cancels = CancelList['cancels']

const work = (category: string, holder: string[] = []): Cancels[number] => ({
  reference: 'MAIN-41',
  title: 'A finding',
  kind: 'task',
  state: { key: category, name: category, category },
  container_state: null,
  holder,
})
let serial = 0
/** The question under a title and an id of its own. */
function named(title: string, entry: InputRequestEntry): InputRequestEntry {
  serial += 1
  const requestId = `22222222-2222-4222-8222-${String(serial).padStart(12, '0')}`
  return { ...entry, request: { ...entry.request, title, request_id: requestId } }
}
/** A group of findings with the work its goal's cancel would close, as the server lists it. */
function group(
  title: string,
  answer: 'do' | 'drop' | 'later',
  { cancels = [work('triage')], day }: { cancels?: Cancels; day?: string } = {},
) {
  const entry = named(title, groupAsked(answer, day))
  const action = present(entry.request.action, 'the write that waits')
  entry.request.action = {
    ...action,
    cancel_list: { cancels, dependents: [], list_token: 'token' },
  }
  return entry
}
const choice = () =>
  named('A choice', asked(null, [{ ...answerField('hold', 'go', 'hold'), id: 'route' }]))

const result = () => asked('review', [answerField(null, 'accept', 'return')])

const wrappers: VueWrapper[] = []
function list(entries: InputRequestEntry[], drafts: Record<string, RequestDraft> = {}) {
  const wrapper: VueWrapper = mount(RequestList, {
    props: {
      answered: [],
      drafts,
      entries,
      failed: false,
      loading: false,
      partial: false,
      recommendAll: true,
      result: requestList(entries),
      waiting: new Set(entries.map((entry) => requestIdentity(entry))),
      ...keepsChoice(() => wrapper),
    },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')] },
  })
  wrappers.push(wrapper)
  return wrapper
}
/** The sections of the list: each heading with the titles of its rows. */
const sections = (wrapper: VueWrapper) =>
  wrapper
    .findAll('[data-section]')
    .map((section) => [
      section.get('h4').text(),
      ...section.findAll('label').map((label) => label.text().split(' · ')[1]),
    ])
const headings = (wrapper: VueWrapper) => sections(wrapper).map(([heading]) => heading)
const row = (wrapper: VueWrapper, title: string) =>
  present(
    wrapper
      .findAll('.request-recommended-item')
      .find((one) => one.get('label').text().endsWith(` · ${title}`)),
    title,
  )
async function accept(wrapper: VueWrapper) {
  await wrapper.get('.request-recommended-confirm').trigger('click')
  await flushPromises()
}
const answers = () =>
  vi.mocked(answerInputRequest).mock.calls.map(([entry, given]) => [entry.request.title, given])

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(answerInputRequest).mockImplementation(async (entry, given) => ({
    ...entry,
    request: {
      ...entry.request,
      status: 'answered',
      answers: given,
      ...firstAnswer,
      answered_by: 'user',
      by_person: true,
      resolved_at: '2026-10-24T12:00:00Z',
      revision: 2,
    },
  }))
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('approving what agents propose with one list', () => {
  it('puts what is not to be done and what is put off first, and sends each as its button would', async () => {
    const wrapper = list([
      choice(),
      group('Taken on', 'do'),
      group('Later', 'later', { day: '2099-02-01' }),
      group('Dropped', 'drop'),
      named('A goal put off', putOffAsked('goal', '2099-03-01')),
    ])
    await reviewRecommendations(wrapper)
    expect(sections(wrapper)).toEqual([
      ['Don’t do: 1', 'Dropped'],
      ['Put off: 2', 'Later', 'A goal put off'],
      ['Take it on: 1', 'Taken on'],
      ['Choice: 1', 'A choice'],
    ])
    expect(row(wrapper, 'Dropped').text()).toContain('Don’t do (2)')
    expect(row(wrapper, 'Later').text()).toContain('Put off until February 1, 2099')
    expect(answerInputRequest).not.toHaveBeenCalled()
    await accept(wrapper)
    const items = ['main-41', 'main-42']
    expect(answers()).toEqual([
      ['A choice', { route: 'hold' }],
      ['Taken on', { answer: 'do', items }],
      ['Later', { answer: 'later', items }],
      ['Dropped', { answer: 'drop', items }],
      ['A goal put off', { answer: 'later' }],
    ])
  })

  it('leaves a row taken off unanswered, and keeps it off when opened again', async () => {
    const wrapper = list([group('Kept', 'do'), group('Taken off', 'drop')])
    await reviewRecommendations(wrapper)
    await row(wrapper, 'Taken off').get('input').setValue(false)
    expect(headings(wrapper)).toEqual(['Don’t do: 0', 'Take it on: 1'])
    await reviewRecommendations(wrapper)
    await accept(wrapper)
    expect(answers().map(([title]) => title)).toEqual(['Kept'])
    expect(wrapper.find('.request-recommended-list').exists()).toBe(false)
  })

  it('never lists a result, a close, a cancel, or a drop of work somebody took on', async () => {
    const wrapper = list([
      group('Fits one', 'do'),
      group('Fits two', 'drop'),
      group('Held', 'drop', { cancels: [work('triage', ['codex'])] }),
      group('Started', 'drop', { cancels: [work('triage'), work('active')] }),
      named(
        'Close',
        asked('confirm', [answerField(null, 'confirm', 'leave')], {
          action: waitingWrite('goal_close', { summary: { done: 'Done.', next: '' } }),
        }),
      ),
      named(
        'Cancel',
        asked('cancel', [answerField('cancel', 'cancel', 'keep')], {
          action: waitingWrite('cancel_outside'),
        }),
      ),
    ])
    await reviewRecommendations(wrapper)
    expect(sections(wrapper)).toEqual([
      ['Don’t do: 1', 'Fits two'],
      ['Take it on: 1', 'Fits one'],
    ])
    expect(wrapper.get('.request-recommended-list').text()).toContain('Decide on their own: 4.')
  })

  it('offers nothing over the results to accept', async () => {
    const wrapper = list([
      group('Fits', 'do'),
      group('Fits too', 'do'),
      named('A result', result()),
      named('Another result', result()),
    ])
    await reviewRecommendations(wrapper)
    expect(wrapper.findAll('.request-recommended-item')).toHaveLength(2)
    await wrapper.setProps({ waitingTab: 'accept' })
    await expect(reviewRecommendations(wrapper)).rejects.toThrow('unavailable')
  })

  it('leaves out a day of the agent’s that has come, and a question given a day of one’s own', async () => {
    const own = group('Own day', 'later', { day: '2099-02-01' })
    const drafts = {
      [requestIdentity(own)]: {
        answers: { until: '2099-05-01' },
        comments: {},
        note: '',
        changing: null,
      },
    }
    const past = group('Past day', 'later', { day: '2020-01-01' })
    const wrapper = list([group('Fits', 'do'), past, own], drafts)
    await reviewRecommendations(wrapper)
    expect(sections(wrapper)).toEqual([['Take it on: 1', 'Fits']])
  })

  it('does not send a proposal that became another one while the list stood open', async () => {
    const entry = group('Changed', 'do')
    const other = group('Fits', 'do')
    const wrapper = list([entry, other])
    await reviewRecommendations(wrapper)
    const dropped = group('Changed', 'drop')
    const next = {
      ...entry,
      request: { ...dropped.request, request_id: entry.request.request_id, revision: 2 },
    }
    await wrapper.setProps({ entries: [next, other] })
    expect(row(wrapper, 'Changed').get('[data-row-why]').text()).toContain('changed or closed')
    await accept(wrapper)
    expect(answers().map(([title]) => title)).toEqual(['Fits'])
  })

  it('shows what a change of conditions changes, beside the approval', async () => {
    const condition = asked('condition', [answerField('allow', 'allow', 'keep')], {
      action: waitingWrite('condition', { removed: [{ id: 's1', text: 'Sound is checked' }] }),
    })
    const wrapper = list([named('Conditions', condition), group('Fits', 'do')])
    await reviewRecommendations(wrapper)
    expect(headings(wrapper)).toEqual(['Take it on: 1', 'Change the conditions: 1'])
    expect(row(wrapper, 'Conditions').text()).toContain('Sound is checked')
  })

  it('leaves a drop that would cancel more work to its own question', async () => {
    vi.mocked(answerInputRequest).mockRejectedValue(
      new InputRequestError('cancel_list', 409, {
        cancelList: { cancels: [work('active')], dependents: [], list_token: 'other' },
      }),
    )
    const wrapper = list([group('Dropped', 'drop'), group('Taken on', 'do')])
    await reviewRecommendations(wrapper)
    await row(wrapper, 'Taken on').get('input').setValue(false)
    await accept(wrapper)
    const dropped = row(wrapper, 'Dropped')
    expect(dropped.get('[data-row-why]').text()).toContain('would also cancel other open work')
    expect(dropped.get('input').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.request-recommended-confirm').attributes('disabled')).toBeDefined()
  })
})
