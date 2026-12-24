/**
 * An answer the server recorded but did not carry out says so where it was given. A review
 * question that no longer applies to its task, such as one an earlier merge left there, takes
 * the owner's answer and moves nothing; the answer's own record carries `warnings`, and the
 * card that sent it says the answer changed nothing, also once a later read of the list, which
 * carries no `warnings`, replaces the record.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'

import { answerInputRequest } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'

import { answerIn } from '../support/failureAnswer.ts'
import { firstAnswer, requestEntry } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
}))

const WARNING =
  'this review question no longer applies: TASK-7 is not in review, so the answer moved nothing'
const OLD_QUESTION =
  'this review question no longer applies: TASK-7 answers only the latest review question asked on it, so the answer moved nothing'
const SHOWN = {
  en: 'This question no longer applies to TASK-7: your answer is recorded and changed nothing. The task is no longer in review.',
  ru: 'Этот вопрос больше не относится к TASK-7: ответ записан, но ничего не изменил. Задача больше не на проверке.',
}

/** A review question, as the server asks it, waiting for the owner. */
function review(): InputRequestEntry {
  const entry = requestEntry()
  entry.request = {
    ...entry.request,
    kind: 'question',
    prompt: 'Read the three new cases.',
    purpose: 'review',
    fields: [
      {
        id: 'answer',
        label: 'Answer',
        type: 'choice',
        required: true,
        options: [
          { id: 'accept', label: 'Accept it' },
          { id: 'return', label: 'Return it to work' },
        ],
      },
    ],
  }
  return entry
}
/** The same question answered `accept`, with what the answer's record adds. */
function answered(change: Partial<InputRequestEntry['request']> = {}): InputRequestEntry {
  const entry = review()
  entry.request = {
    ...entry.request,
    status: 'answered',
    answers: { answer: 'accept' },
    ...firstAnswer,
    answered_by: 'user',
    by_person: true,
    resolved_at: '2026-10-24T12:00:00Z',
    revision: 2,
    ...change,
  }
  return entry
}

const wrappers: VueWrapper[] = []
function card(locale: 'en' | 'ru' = 'en') {
  const wrapper: VueWrapper = mount(RequestCard, {
    props: {
      'entry': review(),
      'draft': { ...EMPTY_DRAFT, answers: { answer: 'accept' } },
      'onUpdate:draft': (draft: unknown) => {
        void wrapper.setProps({ draft })
      },
    },
    attachTo: document.body,
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale,
          messages,
          datetimeFormats: {
            en: i18n.global.getDateTimeFormat('en'),
            ru: i18n.global.getDateTimeFormat('ru'),
          },
        }),
      ],
    },
  })
  wrappers.push(wrapper)
  return wrapper
}
async function send(wrapper: VueWrapper) {
  const sendButton = present(
    wrapper.findAll('button').find((node) => node.text() === 'Send' || node.text() === 'Отправить'),
    'Send',
  )
  await sendButton.trigger('click')
  await flushPromises()
}
/** The card's warning, found by the hook the fold documents. */
const warning = (wrapper: VueWrapper) => wrapper.find('[data-answer-warning]')

beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('an answer that carried nothing out', () => {
  it('says so under the answer, in the reader’s language, and the card is described by it', async () => {
    for (const locale of ['en', 'ru'] as const) {
      vi.mocked(answerInputRequest).mockResolvedValueOnce(answered({ warnings: [WARNING] }))
      const wrapper = card(locale)
      await send(wrapper)
      expect(warning(wrapper).text()).toBe(SHOWN[locale])
      const described = wrapper.get('article').attributes('aria-describedby') ?? ''
      expect(described.split(' ')).toContain(warning(wrapper).attributes('id'))
    }
  })

  it('says so on every read of an answer whose waiting write no longer applied', async () => {
    const wrapper = card('ru')
    const waited = {
      id: '99999999-9999-4999-8999-999999999990',
      point: 'cancel_outside',
      asked_by: 'claude (session 3c9e0000)',
      asked_at: '2026-10-24T09:00:00Z',
      reason: null,
      proposed: {},
    } as const
    // Given in another window: nothing but the question's own record says what came of it.
    await wrapper.setProps({ entry: answered({ action: { ...waited, outcome: 'carried_out' } }) })
    expect(warning(wrapper).exists()).toBe(false)
    await wrapper.setProps({
      entry: answered({ revision: 3, action: { ...waited, outcome: 'dropped' } }),
    })
    expect(warning(wrapper).text()).toBe(
      'Этот вопрос больше не относится к TASK-7: ответ записан, но ничего не изменил.',
    )
    const described = wrapper.get('article').attributes('aria-describedby') ?? ''
    expect(described.split(' ')).toContain(warning(wrapper).attributes('id'))
  })

  it('still says so after a read of the list replaces the answer’s record', async () => {
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered({ warnings: [WARNING] }))
    const wrapper = card()
    await send(wrapper)
    await wrapper.setProps({ entry: answered({ revision: 2 }) })
    await flushPromises()
    expect(warning(wrapper).text()).toBe(SHOWN.en)
  })

  it('distinguishes a superseded review and keeps an unknown server detail closed, as text', async () => {
    const other = '<em>Unexpected warning</em>'
    vi.mocked(answerInputRequest).mockResolvedValueOnce(
      answered({ warnings: [OLD_QUESTION, other] }),
    )
    const wrapper = card('ru')
    await send(wrapper)
    expect(warning(wrapper).text()).toMatch(/У задачи есть более новый вопрос о проверке\.$/u)
    expect(answerIn(wrapper)).toBe(other)
    expect(warning(wrapper).text()).not.toContain(OLD_QUESTION)
    expect(wrapper.find('em').exists()).toBe(false)
  })

  it('never attributes an earlier warning to a new answer version', async () => {
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered({ warnings: [WARNING] }))
    const wrapper = card()
    await send(wrapper)
    expect(warning(wrapper).exists()).toBe(true)
    await wrapper.setProps({
      entry: answered({
        revision: 3,
        answer_version: 2,
        answers: { answer: 'return' },
        history: [
          {
            version: 1,
            answers: { answer: 'accept' },
            own: {},
            field_notes: {},
            note: '',
            answered_by: 'user',
            by_person: true,
            answered_at: '2026-10-24T12:00:00Z',
          },
        ],
      }),
    })
    await flushPromises()
    expect(warning(wrapper).exists()).toBe(false)
  })

  it('says nothing after an answer that carried itself out', async () => {
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered({ carried_out: 'completed' }))
    const wrapper = card()
    await send(wrapper)
    // The answer folded: the line that says who answered stands where the warning would.
    expect(wrapper.find('.request-state').exists()).toBe(true)
    expect(warning(wrapper).exists()).toBe(false)
  })
})
