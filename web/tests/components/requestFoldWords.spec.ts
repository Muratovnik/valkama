/**
 * A closed question the service composed reads, under its answer, in the words its buttons were
 * pressed in: the field «Answer» and the option «Put it off» of a goal's question are the
 * reader's «Ответ» and «Отложить», and the findings of a group keep the labels the agent listed
 * them by. Where an agent proposed the answer, the fold says whether it was approved or decided
 * otherwise, with the day it is put off until, and what had been proposed. On its form the fields
 * typed into say what to type in the reader's words, and the findings are named as under the
 * answer. What the form had chosen when the question closed some other way reads in the form's
 * words. A question an agent composed keeps every word it was written in.
 */

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import RequestFold from '@/features/input-requests/components/RequestFold.vue'
import { unsentChoices } from '@/features/input-requests/utils/answerDisplay.ts'
import { answerWords } from '@/features/input-requests/utils/answerWords.ts'
import { answeredFields, spokenRequest } from '@/features/input-requests/utils/spokenFields.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { promptShown } from '@/shared/lib/composedText.ts'

import agentAsked from '../fixtures/server/request-answered.json'
import proposed from '../fixtures/server/request-proposed-goal.json'
import triage from '../fixtures/server/request-triage-group.json'
import script from '../fixtures/server/request-watch-script.json'
import { waitField } from '../support/purposeQuestions.ts'

type Request = InputRequestEntry['request']

const entryOf = (answer: unknown): InputRequestEntry =>
  validateInputRequestDetail(structuredClone(answer))
const read = (answer: unknown): Request => entryOf(answer).request

function i18n(locale: 'en' | 'ru') {
  return createAppI18n(locale)
}

/** The words of a question's answers as the page says them, a day as it is stored. */
function wordsOf(request: Request, locale: 'en' | 'ru') {
  const words = i18n(locale).global
  return answerWords(request, {
    knows: (key) => words.te(key),
    passed: () => false,
    say: (key, values = {}) => words.t(key, values),
    state: String,
    until: String,
  })
}

function spoken(request: Request, locale: 'en' | 'ru') {
  const { t } = i18n(locale).global
  return spokenRequest(request, (key) => t(key), wordsOf(request, locale))
}

const labels = (request: Request) =>
  request.fields.map((field) => [field.label, field.options.map((option) => option.label)])

describe('spokenRequest', () => {
  it('names the fields and answers of a goal’s question in the reader’s words', () => {
    expect(labels(spoken(read(proposed), 'ru'))).toEqual([
      ['Ответ', ['Делать', 'Отложить', 'Не делать']],
      ['Отложить до', []],
      ['Ключ списка', []],
      ['Когда начать', ['Сразу', 'По моему слову']],
    ])
    expect(labels(spoken(read(proposed), 'en'))[0]).toEqual([
      'Answer',
      ['Do', 'Put off', 'Don’t do'],
    ])
  })

  it('keeps the findings a group lists by the agent’s labels', () => {
    const [answer, items] = labels(spoken(read(triage), 'ru'))
    expect(answer).toEqual(['Ответ', ['Делать', 'Отложить', 'Не делать']])
    expect(items).toEqual([
      'Находки группы',
      ['MAIN-28 · Finding in the export', 'MAIN-29 · Another finding in the export'],
    ])
  })

  it('names a session’s consent in the reader’s words', () => {
    const request = read(proposed)
    const [answer] = request.fields
    if (!answer) throw new Error('the question lost its answer field')
    const consent: Request = {
      ...request,
      purpose: 'consent',
      fields: [
        {
          ...answer,
          options: ['agree', 'object', 'moved_out', 'other'].map((id) => ({
            id,
            label: `Server ${id}`,
          })),
        },
      ],
    }
    expect(labels(spoken(consent, 'ru'))).toEqual([
      ['Ответ', ['согласна', 'возражает', 'вынесла свою работу', 'Server other']],
    ])
  })

  it('keeps every word of a question an agent composed', () => {
    const request = read(agentAsked)
    expect(spoken(request, 'ru')).toBe(request)
  })
})

function answered(request: Request, locale: 'en' | 'ru') {
  const { t } = i18n(locale).global
  return answeredFields(request, (key) => t(key), wordsOf(request, locale)).map((field) => [
    field.label,
    field.options.map((option) => option.label),
  ])
}

describe('answeredFields', () => {
  it('names the answers about a watch’s script in the reader’s language alone', () => {
    const request = read(script)
    for (const said of [answered(request, 'ru'), labels(spoken(request, 'ru'))])
      expect(said).toEqual([['Ответ', ['Одобрить', 'Отказать']]])
    expect(answered(request, 'en')).toEqual([['Answer', ['Approve', 'Refuse']]])
  })

  it('offers a goal’s answers on its form as its buttons name them, and says what to type', () => {
    const request = read(proposed)
    const typed = request.fields
      .filter((field) => field.type === 'text')
      .map((field) => [field.label, []])
    expect(typed).toHaveLength(2)
    // What is typed stays the service's to read: its own words «3 comments» and «or» stay.
    expect(answered(request, 'ru')).toEqual([
      ['Ответ', ['Делать', 'Отложить', 'Не делать']],
      [
        'До: день ГГГГ-ММ-ДД, число новых комментариев как 3 comments, то и другое как 2026-12-01 or 3 comments или номер задачи, которой ждать',
        [],
      ],
      ['Ключ списка — для цели или этапа, под которыми есть открытая работа', []],
      ['Когда начать', ['Сразу', 'По моему слову']],
    ])
    // In English the typed fields say what the service wrote.
    expect(answered(request, 'en')).toEqual([
      ['Answer', ['Do', 'Put off', 'Don’t do']],
      ...typed,
      ['When to start', ['At once', 'On my word']],
    ])
  })

  it('names a group’s findings on its form as under the answer, each by the agent’s label', () => {
    const findings = ['MAIN-28 · Finding in the export', 'MAIN-29 · Another finding in the export']
    expect(answered(read(triage), 'ru')[1]).toEqual(['Находки группы', findings])
    expect(answered(read(triage), 'en')[1]).toEqual(['Findings in this group', findings])
  })

  it('keeps a session’s consent and a question an agent composed as the server wrote them', () => {
    const request = read(proposed)
    const consent: Request = { ...request, purpose: 'consent' }
    expect(answeredFields(consent, String, wordsOf(consent, 'en'))).toBe(consent.fields)
    const agents = read(agentAsked)
    expect(answeredFields(agents, String, wordsOf(agents, 'en'))).toBe(agents.fields)
  })
})

/** The reply under a closed question, in Russian: how it was decided, and all of its words. */
function reply(request: Request, answers: Request['answers'], byPerson = true) {
  const wrapper = mount(RequestFold, {
    props: {
      outcomeId: 'outcome',
      request: {
        ...request,
        status: 'answered',
        answers,
        resolved_at: '2026-11-20T10:00:00Z',
        answered_by: 'owner',
        by_person: byPerson,
      },
      unsent: '',
      unsentChosen: [],
    },
    global: { plugins: [i18n('ru')] },
  })
  const decision = wrapper.find('[data-request-decision]')
  const said = {
    decision: decision.exists() ? decision.text().replaceAll(/\s+/gu, ' ') : null,
    text: wrapper.get('.request-reply').text(),
  }
  wrapper.unmount()
  return said
}

describe('the fold of an answered question an agent proposed the answer to', () => {
  it('says it was approved, with what it does, in place of the answer’s own field', () => {
    const { decision, text } = reply(read(proposed), { answer: 'do' })
    expect(decision).toBe('Одобрено: делать')
    expect(text).not.toMatch(/Ответ|Answer|Take it on/u)
  })

  it('says it was decided otherwise, with the day, and what the agent had proposed', () => {
    const answers = { answer: 'later', until: '2026-12-01' }
    const { decision, text } = reply(read(proposed), answers)
    expect(decision).toBe('Вы решили иначе: отложить до 1 декабря Агент предлагал: делать')
    expect(text).not.toMatch(/Answer|Put it off|Take it on|Until:/u)
    // Another session's answer is not the reader's.
    expect(reply(read(proposed), answers, false).decision).toMatch(/^Решено иначе: отложить/u)
  })

  it('counts the findings a group’s answer took, and keeps them listed', () => {
    const { decision, text } = reply(read(triage), { answer: 'do', items: ['main-28'] })
    // The server's group proposes to put it off.
    expect(decision).toBe('Вы решили иначе: делать (1) Агент предлагал: отложить до 2 января')
    expect(text).toContain('MAIN-28 · Finding in the export')
  })

  it('says that the work taken on starts on the reader’s word', () => {
    const { decision, text } = reply(read(proposed), { answer: 'do', start: 'word' })
    expect(decision).toBe('Одобрено: делать, начать по вашему слову')
    expect(text).not.toMatch(/When to start|On my word/u)
    // Started at once is what taking on means, so it is not said.
    expect(reply(read(proposed), { answer: 'do', start: 'now' }).decision).toBe('Одобрено: делать')
  })

  it('keeps the answer’s own field where nobody proposed one', () => {
    const request = read(proposed)
    const fields = request.fields.map((field) => ({
      ...field,
      options: field.options.map(({ id, label }) => ({ id, label })),
    }))
    const { decision, text } = reply({ ...request, fields }, { answer: 'do' })
    expect(decision).toBeNull()
    expect(text).toContain('Ответ')
    expect(text).toContain('Взять в работу')
  })
})

/** The wait a goal taken on so leaves, as the service keeps it. */
const wait = (): Request => ({
  ...read(agentAsked),
  purpose: null,
  prompt: 'Accepted, and waits for the owner’s word to start.',
  prompt_message: null,
  fields: [waitField],
})

describe('the wait for the reader’s word, once they started the work', () => {
  it('reads in the reader’s words, its question too', () => {
    const { t } = i18n('ru').global
    expect(promptShown(wait(), (key) => t(key), String)).toBe(
      'Работа принята, начать её нужно по вашему слову.',
    )
    const { text } = reply(wait(), { start_on_word: 'start' })
    expect(text).toContain('Начало работы')
    expect(text).toContain('Начать')
    expect(text).not.toMatch(/Start/u)
  })
})

function leftChosen(request: Request, answers: RequestDraft['answers'], locale: 'en' | 'ru') {
  const { t } = i18n(locale).global
  const fields = answeredFields(request, (key) => t(key), wordsOf(request, locale))
  return unsentChoices(request, fields, { answers }, (key) => t(key))
}

describe('what a closing left chosen in the form of a question Valkama asked', () => {
  it('reads in the words of the form it was chosen in', () => {
    expect(leftChosen(read(proposed), { answer: 'later', until: '2026-12-01' }, 'ru')).toEqual([
      'Ответ: Отложить',
    ])
    expect(leftChosen(read(triage), { answer: 'do', items: ['main-28'] }, 'ru')).toEqual([
      'Ответ: Делать',
      'Находки группы: MAIN-28 · Finding in the export',
    ])
    expect(leftChosen(read(proposed), { answer: 'later' }, 'en')).toEqual(['Answer: Put off'])
  })

  it('keeps a session’s consent in the service’s words, as its form offers them', () => {
    const request = read(proposed)
    const consent: Request = { ...request, purpose: 'consent' }
    const [answer] = request.fields
    const later = answer?.options.find((option) => option.id === 'later')?.label
    expect(later).toBeTruthy()
    expect(leftChosen(consent, { answer: 'later' }, 'ru')).toEqual([`${answer?.label}: ${later}`])
  })
})

function card(entry: InputRequestEntry, draft: RequestDraft = EMPTY_DRAFT) {
  return mount(RequestCard, {
    props: { entry, draft },
    attachTo: document.body,
    global: { plugins: [i18n('ru')] },
  })
}

describe('the card of a question Valkama asked, in Russian', () => {
  it('names a group’s findings on its form as under the answer', () => {
    const wrapper = card(entryOf(triage))
    const text = wrapper.get('.request-card').text()
    expect(text).toContain('Находки группы')
    expect(text).toContain('MAIN-28 · Finding in the export')
    expect(text).not.toContain('Items in this group')
    wrapper.unmount()
  })

  it('says what the form held when the question closed some other way in the form’s words', () => {
    const entry = entryOf(proposed)
    const closed: InputRequestEntry = {
      ...entry,
      request: {
        ...entry.request,
        status: 'expired',
        expired_reason: 'withdrawn',
        resolved_at: '2026-11-20T10:00:00Z',
      },
    }
    const wrapper = card(closed, { ...EMPTY_DRAFT, answers: { answer: 'later' } })
    const unsent = wrapper.findAll('.request-unsent-text').map((line) => line.text())
    expect(unsent).toEqual(['Ответ: Отложить'])
    wrapper.unmount()
  })
})
