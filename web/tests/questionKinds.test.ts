/**
 * Which kind a question is shown as, by the server's purpose, and the answers its buttons write:
 * the one the agent proposes first, as «Approve: …» with its count and its day, and the others
 * beside it, each named by what it does. The words of each question are the table of DESIGN.md
 * («the kinds of question»), written here and not read from the catalogue.
 */
import { describe, expect, it } from 'vitest'

import { untilCame } from '@/features/input-requests/utils/agentProposal.ts'
import { answerWords } from '@/features/input-requests/utils/answerWords.ts'
import { kindOf, kindRecord, ticksOf } from '@/features/input-requests/utils/questionKinds.ts'
import type { KindAnswer } from '@/features/input-requests/utils/questionRecord.ts'
import { answerKey, kindAnswerDraft } from '@/features/input-requests/utils/questionRecord.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { untilText } from '@/shared/lib/composedText.ts'

import {
  answerField,
  asked,
  EVERY,
  findings,
  groupAsked,
  putOffAsked,
} from './support/purposeQuestions.ts'

type Locale = 'en' | 'ru'

/** The moment the page is read at: the day after it has not come yet. */
const TODAY = '2026-12-22'
const DAYS = {
  en: { '2027-02-01': 'February 1' },
  ru: { '2027-02-01': '1 февраля' },
} as const

function answersOf(entry: InputRequestEntry, locale: Locale = 'en', draft = EMPTY_DRAFT) {
  const i18n = createAppI18n(locale).global
  const days: Record<string, string> = DAYS[locale]
  const say = (key: string, values: Record<string, unknown> = {}, count?: number) =>
    count === undefined ? i18n.t(key, values) : i18n.t(key, values, count)
  const words = answerWords(entry.request, {
    knows: (key) => i18n.te(key),
    passed: (day) => untilCame(day, Date.parse(TODAY)),
    say,
    state: (key) => ({ ready: locale === 'ru' ? 'Готово к работе' : 'Ready' })[key] ?? key,
    until: (value) => untilText(value, say, (day) => days[day] ?? day),
  })
  return kindRecord(entry, words, draft).answers
}
/** The answers that ask before they write, by their labels. */
const asks = (entry: InputRequestEntry) =>
  answersOf(entry).flatMap(({ label, twoStep }) => (twoStep ? [label] : []))
/** What the box that confirms each of them says, in Russian. */
const confirmed = (entry: InputRequestEntry) =>
  answersOf(entry, 'ru').flatMap(({ twoStep, word }) => (twoStep ? [word] : []))
const labels = (...given: Parameters<typeof answersOf>) =>
  answersOf(...given).map(({ label }) => label)
const mainOf = (answers: readonly KindAnswer[]) => answers.filter(({ approves }) => approves)

describe('the kind of a question', () => {
  it('is its purpose', () => {
    expect(
      Object.fromEntries(Object.entries(EVERY).map(([about, ask]) => [about, kindOf(ask())])),
    ).toMatchObject({
      'a review': 'review',
      'a group to do': 'triage',
      'a goal to put off': 'goal',
      'a task moved into a goal': 'task',
      'a change of conditions': 'condition',
      'a cancel of one task': 'cancel',
      'a goal an agent closes': 'confirm',
      'work whose time has come': 'return',
    })
  })

  it('is a choice of options without a purpose, and for the consent asked of sessions', () => {
    expect(kindOf(asked(null, [answerField(null, 'a', 'b')]))).toBe('choice')
    expect(kindOf(asked('consent', [answerField(null, 'agree', 'object', 'moved_out')]))).toBe(
      'choice',
    )
  })
})

/** What each question's buttons say, the agent's proposal first where it has one. */
const TABLE: Record<keyof typeof EVERY, Record<Locale, string[]>> = {
  'a review': {
    en: ['Accept the result', 'Return to work'],
    ru: ['Принять результат', 'Вернуть в работу'],
  },
  'a group to do': {
    en: ['Approve: do (2)', 'Put off…', 'Don’t do…'],
    ru: ['Одобрить: делать (2)', 'Отложить…', 'Не делать…'],
  },
  'a group to put off': {
    en: ['Approve: put off until February 1', 'Do', 'Another date…', 'Don’t do…'],
    ru: ['Одобрить: отложить до 1 февраля', 'Делать', 'Другой срок…', 'Не делать…'],
  },
  'a group not to do': {
    en: ['Approve: don’t do (2)…', 'Do', 'Put off…'],
    ru: ['Одобрить: не делать (2)…', 'Делать', 'Отложить…'],
  },
  'a new goal': {
    en: ['Approve: do', 'Put off…', 'Don’t do…'],
    ru: ['Одобрить: делать', 'Отложить…', 'Не делать…'],
  },
  'a goal to put off': {
    en: ['Approve: put off until February 1', 'Don’t put off', 'Another date…', 'Cancel the goal…'],
    ru: ['Одобрить: отложить до 1 февраля', 'Не откладывать', 'Другой срок…', 'Отменить цель…'],
  },
  'a stage to put off': {
    en: [
      'Approve: put off until 3 new comments',
      'Don’t put off',
      'Another date…',
      'Cancel the stage…',
    ],
    ru: [
      'Одобрить: отложить до 3 новых комментариев',
      'Не откладывать',
      'Другой срок…',
      'Отменить этап…',
    ],
  },
  'a goal whose time has come': {
    en: ['Take it on', 'Put off again…', 'Don’t do…'],
    ru: ['Взять в работу', 'Отложить снова…', 'Не делать…'],
  },
  'a task filed in a goal': {
    en: ['Approve: add to the goal', 'Put off…', 'Don’t add', 'Cancel the task…'],
    ru: ['Одобрить: добавить в цель', 'Отложить…', 'Не добавлять', 'Отменить задачу…'],
  },
  'a task moved into a goal': {
    en: ['Approve: move into the goal', 'Put off…', 'Don’t move', 'Cancel the task…'],
    ru: ['Одобрить: перенести в цель', 'Отложить…', 'Не переносить', 'Отменить задачу…'],
  },
  'a task moved to a state': {
    en: ['Approve: move to “Ready”', 'Put off…', 'Take out of the goal', 'Cancel the task…'],
    ru: [
      'Одобрить: перевести в «Готово к работе»',
      'Отложить…',
      'Вынести из цели',
      'Отменить задачу…',
    ],
  },
  'a change of conditions': {
    en: ['Approve the change', 'Don’t change the conditions'],
    ru: ['Одобрить изменение', 'Не менять условия'],
  },
  'a cancel of one task': {
    en: ['Approve: cancel…', 'Don’t cancel'],
    ru: ['Одобрить: отменить…', 'Не отменять'],
  },
  'a cancel of a goal with work under it': {
    en: ['Approve: cancel (4)…', 'Don’t cancel'],
    ru: ['Одобрить: отменить (4)…', 'Не отменять'],
  },
  'a goal an agent closes': {
    en: ['Approve: close the goal', 'Leave open'],
    ru: ['Одобрить: закрыть цель', 'Оставить открытой'],
  },
  'a stage Valkama asks to close': {
    en: ['Close the stage', 'Leave open'],
    ru: ['Закрыть этап', 'Оставить открытым'],
  },
  'work whose time has come': {
    en: ['Take it on', 'Put off again…', 'Don’t do…'],
    ru: ['Взять в работу', 'Отложить снова…', 'Не делать…'],
  },
}

describe('the answers of a question', () => {
  it.each(Object.entries(TABLE))('about %s say what each does', (about, words) => {
    const ask = EVERY[about as keyof typeof EVERY]
    expect(labels(ask(), 'en')).toEqual(words.en)
    expect(labels(ask(), 'ru')).toEqual(words.ru)
  })

  it.each(Object.entries(TABLE))(
    'about %s mark as main the agent’s proposal, first, and nothing where nobody proposes',
    (about, words) => {
      const answers = answersOf(EVERY[about as keyof typeof EVERY]())
      const proposes = words.en[0]?.startsWith('Approve') ?? false
      expect(mainOf(answers)).toEqual(proposes ? [answers[0]] : [])
    },
  )

  it.each(Object.keys(TABLE))('about %s are each named apart from the others', (about) => {
    const keys = answersOf(EVERY[about as keyof typeof EVERY]()).map((answer) => answerKey(answer))
    expect(keys.length).toBeGreaterThan(1)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('ask first before every cancel of work, the approved one too, and before nothing else', () => {
    expect(asks(groupAsked('drop'))).toEqual(['Approve: don’t do (2)…'])
    expect(asks(groupAsked('later', '2027-02-01'))).toEqual(['Don’t do…'])
    expect(asks(putOffAsked('goal', '2027-02-01'))).toEqual(['Cancel the goal…'])
    expect(asks(EVERY['a cancel of one task']())).toEqual(['Approve: cancel…'])
    expect(asks(EVERY['a review']())).toEqual([])
  })

  it('confirm in their deed’s own words, without «Approve» and without «…»', () => {
    expect(confirmed(groupAsked('drop'))).toEqual(['Не делать (2)'])
    expect(confirmed(putOffAsked('stage', '2027-02-01'))).toEqual(['Отменить этап'])
  })

  it('keep an option the server adds under its own label, after the known ones', () => {
    const review = asked('review', [answerField(null, 'hold', 'accept', 'return')])
    expect(labels(review)).toEqual(['Accept the result', 'Return to work', 'Hold it'])
  })

  it('are none where the question has no field to answer them in: it stays a choice', () => {
    const odd = asked('review', [{ ...answerField(null), type: 'text' }])
    expect(answersOf(odd)).toEqual([])
    expect(answersOf(asked(null, [answerField('a', 'a', 'b')]))).toEqual([])
  })
})

/** What a press on the answer of this label sends. */
function sent(entry: InputRequestEntry, label: string, draft: RequestDraft = EMPTY_DRAFT) {
  const answers = answersOf(entry, 'en', draft)
  const at = answers.findIndex((answer) => answer.label === label)
  expect(at, label).toBeGreaterThanOrEqual(0)
  return kindAnswerDraft(answers, at, draft).answers
}

describe('what an answer sends', () => {
  const items = ['main-41', 'main-42']

  it('is its option with the findings ticked, whatever the agent proposed', () => {
    const later = groupAsked('later', '2027-02-01')
    expect(sent(groupAsked('drop'), 'Approve: don’t do (2)…')).toEqual({ answer: 'drop', items })
    expect(sent(later, 'Do')).toEqual({ answer: 'do', items })
    expect(sent(groupAsked('do'), 'Don’t do…')).toEqual({ answer: 'drop', items })
  })

  it('leaves the day to the agent where its proposal is approved, over one being chosen', () => {
    // The service takes the agent's own day where the answer names none (`triage_fields`).
    const choosing: RequestDraft = { ...EMPTY_DRAFT, answers: { until: '2027-05-01' } }
    const entry = groupAsked('later', '2027-02-01')
    expect(sent(entry, 'Approve: put off until February 1', choosing)).toEqual({
      answer: 'later',
      items,
    })
    expect(sent(entry, 'Another date…', choosing)).toEqual({
      answer: 'later',
      items,
      until: '2027-05-01',
    })
  })
})

describe('when the work an answer takes on starts', () => {
  const marked: RequestDraft = { ...EMPTY_DRAFT, answers: { start: 'word' } }
  const about = (name: keyof typeof EVERY, draft = EMPTY_DRAFT) =>
    answersOf(EVERY[name](), 'ru', draft)

  it('is asked under «do» alone, and only by a question that takes on a goal', () => {
    const asking = Object.keys(EVERY).filter((name) =>
      about(name as keyof typeof EVERY).some(({ start }) => start),
    )
    expect(asking.toSorted()).toEqual(
      [
        'a group to do',
        'a group to put off',
        'a group not to do',
        'a new goal',
        'a goal whose time has come',
      ].toSorted(),
    )
    for (const name of asking as (keyof typeof EVERY)[])
      expect(about(name).flatMap(({ answer, start }) => (start ? [answer.answer] : []))).toEqual([
        'do',
      ])
  })

  it.each([
    [
      'a group to do',
      'Цель будет принята, и агенты смогут сразу взять отмеченные находки.',
      'Цель будет принята, но агенты не возьмут находки, пока вы не нажмёте «Начать» в её карточке.',
    ],
    [
      'a new goal',
      'Цель будет принята, и агенты смогут сразу взять её задачи.',
      'Цель будет принята, но агенты не возьмут её задачи, пока вы не нажмёте «Начать» в её карточке.',
    ],
  ] as const)('%s warns that agents can take it at once, or says they wait', (name, now, word) => {
    expect(about(name)[0]).toMatchObject({ effect: now, start: { onWord: false } })
    expect(about(name, marked)[0]).toMatchObject({ effect: word, start: { onWord: true } })
    // The other answers take nothing on, so the mark changes nothing they say.
    expect(about(name, marked).slice(1)).toEqual(about(name).slice(1))
  })

  // The work is the question's own item, which a goal over it holds back.
  it.each([
    [
      'a task filed in a goal',
      'Задача войдёт в MAIN-3, и агенты смогут сразу её взять.',
      'Задача войдёт в MAIN-3, но агенты не возьмут её, пока вы не скажете начать.',
    ],
    [
      'work whose time has come',
      'Агенты смогут сразу взять эту работу.',
      'Работа будет принята, но агенты не возьмут её, пока вы не скажете начать.',
    ],
    [
      'a stage to put off',
      'Всё останется как есть: работа принята, и агенты могут её брать.',
      'Всё останется как есть: работа принята и ждёт вашего слова.',
    ],
    [
      'a review',
      'Задача вернётся в работу.',
      'Задача вернётся, но агенты не возьмут её, пока вы не скажете начать.',
    ],
  ] as const)('%s under a goal that waits already waits with it', (name, now, waits) => {
    const entry = EVERY[name]()
    const effects = () => answersOf(entry, 'ru').map(({ effect }) => effect)
    expect(effects()).toContain(now)
    entry.request.waits_on = 'MAIN-3'
    expect(effects()).toContain(waits)
  })
})

describe('the findings of a group', () => {
  const one: RequestDraft = { ...EMPTY_DRAFT, answers: { items: ['main-41'] } }
  const none: RequestDraft = { ...EMPTY_DRAFT, answers: { items: [] } }

  it('stand ticked at first, and only a group has them', () => {
    expect(ticksOf(groupAsked('do'))).toEqual({
      field: 'items',
      initial: ['main-41', 'main-42'],
      total: 2,
    })
    expect(ticksOf(asked('goal', [answerField('do', 'do', 'later', 'drop'), findings]))).toBeNull()
  })

  it('are counted on every answer that takes them once one is unticked', () => {
    expect(labels(groupAsked('do'), 'en', one)).toEqual([
      'Approve: do (1)',
      'Put off…',
      'Don’t do (1)…',
    ])
    expect(labels(groupAsked('later', '2027-02-01'), 'en', one)).toEqual([
      'Approve: put off until February 1 (1)',
      'Do (1)',
      'Another date…',
      'Don’t do (1)…',
    ])
  })

  it('block every answer but the drop while none is ticked, for a reason that names it', () => {
    const reason = 'Tick a finding first, or answer «Don’t do».'
    for (const proposed of ['do', 'drop'] as const) {
      const answers = answersOf(groupAsked(proposed), 'en', none)
      expect(answers).toHaveLength(3)
      const blocked = answers.map(({ answer, blocked: why }) => [answer.answer, why])
      expect(Object.fromEntries(blocked)).toEqual({ do: reason, later: reason, drop: undefined })
      // The room of the reason stands while the question waits, ticked or not.
      for (const { answer, blockable } of answersOf(groupAsked(proposed)))
        expect(blockable).toBe(answer.answer === 'drop' ? undefined : reason)
    }
  })
})

describe('a day the agent proposed that has come', () => {
  it('cannot be approved, and says why; the other answers can be given', () => {
    const answers = answersOf(groupAsked('later', '2026-12-01'), 'ru')
    expect(answers.map(({ blocked }) => blocked)).toEqual([
      'Срок, который предложил агент, уже наступил. Выберите другой.',
      undefined,
      undefined,
      undefined,
    ])
  })
})

describe('when a put-off has come', () => {
  const NOW = Date.parse('2027-02-01T09:00:00Z')
  it.each([
    ['2027-02-02', false],
    // The service reads a day as its midnight in UTC, so the day itself has come.
    ['2027-02-01', true],
    ['2027-01-31', true],
    ['2027-02-01T10:00:00Z', false],
    ['2027-02-01T08:00:00Z', true],
    ['2027-02-01 or 3 comments', true],
    ['3 comments or 2027-02-01', true],
    ['3 comments or 2027-02-02', false],
    ['3 comments', false],
    ['MAIN-12', false],
  ])('%s: %s', (until, came) => {
    expect(untilCame(until, NOW)).toBe(came)
  })
})

const effects = (entry: InputRequestEntry, locale: Locale) =>
  answersOf(entry, locale).map(({ effect }) => effect)

/** What comes of a close, by who asks for it and the message the service composed. */
const closed = (point: 'goal_close' | null, key: 'confirm_agent_empty' | 'confirm_asked') => {
  const entry = EVERY[point ? 'a goal an agent closes' : 'a stage Valkama asks to close']()
  const { prompt_message: message } = entry.request
  if (message) entry.request.prompt_message = { ...message, key } as typeof message
  return effects(entry, 'ru')
}

describe('what comes of an answer', () => {
  it('of a goal an agent asks to put off never promises to take it on', () => {
    expect(effects(putOffAsked('goal', '2027-02-01'), 'ru')).toEqual([
      'Работа будет ждать до 1 февраля, и агенты её не возьмут.',
      'Всё останется как есть: работа принята, и агенты могут её брать.',
      'Работа будет ждать выбранного срока.',
      'Цель и открытая работа под ней будут отменены.',
    ])
  })

  it('of a close follows who asks for it and what stands under it', () => {
    const CLOSES = 'Карточка закроется как выполненная.'
    const NEXT = 'Карточка останется открытой, её сможет закрыть следующая сессия.'
    // Valkama's own question ticks what stands open; an agent's close ticks nothing.
    expect(closed(null, 'confirm_asked')).toEqual([
      'Карточка закроется как выполненная, оставшиеся условия будут отмечены.',
      NEXT,
    ])
    expect(closed('goal_close', 'confirm_asked')).toEqual([CLOSES, NEXT])
    expect(closed('goal_close', 'confirm_agent_empty')).toEqual([
      CLOSES,
      'Карточка останется открытой.',
    ])
  })

  it('of a task whose question does not say what is asked promises nothing but its cancel', () => {
    const entry = EVERY['a task filed in a goal']()
    entry.request.prompt_message = null
    expect(answersOf(entry, 'ru').map(({ effect, label }) => [label, effect])).toEqual([
      ['Одобрить: делать', ''],
      ['Отложить…', ''],
      ['Не оставлять в цели', ''],
      ['Отменить задачу…', 'Задача будет отменена.'],
    ])
  })

  it.each(Object.keys(EVERY))('about %s is said for every answer, in both languages', (about) => {
    for (const locale of ['en', 'ru'] as const) {
      const said = effects(EVERY[about as keyof typeof EVERY](), locale)
      expect(said.length).toBeGreaterThan(1)
      expect(said.filter((effect) => !/^\p{Lu}.*\.$/u.test(effect))).toEqual([])
    }
  })
})
