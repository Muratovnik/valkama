/**
 * The texts the service composes, said in the reader's language from their key and values:
 * every key in English and Russian, and a text with no key shown as it was stored. The English
 * says what the service's own text says, in the interface's words: a step is a condition, a
 * question names its answers as its buttons do and calls its own card «this», whose number and
 * title the head over it shows (`composedTextMessages.ts`). The line under an option that
 * carries a Valkama write names its card by number and title, since it may act on another.
 */
import { describe, expect, it } from 'vitest'

import {
  promptMessageSchema,
  watchConditionSchema,
  whatMessageSchema,
} from '@/shared/api/composedTextModel.ts'
import type { WatchCondition, WhatMessage } from '@/shared/api/composedTextModel.ts'
import { validateDecisionsPage } from '@/shared/api/decisionsApi.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import { optionActionLineSchema } from '@/shared/api/optionActionModel.ts'
import type { OptionActionLine } from '@/shared/api/optionActionModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'
import { promptShown, whatShown } from '@/shared/lib/composedText.ts'
import { actionLine } from '@/shared/lib/optionActionText.ts'
import { watchConditionText } from '@/shared/lib/watchConditionText.ts'

import { prompt, QUESTIONS, sayIn, state } from './support/composedQuestions.ts'
import type { Locale } from './support/composedQuestions.ts'
import { CONDITIONS } from './support/outsideConditions.ts'
import { readServerFixture } from './support/serverFixtures.ts'

const what = (message: WhatMessage, locale: Locale) =>
  whatShown({ what: 'stored', what_message: message }, sayIn(locale))

/** Each key of a decision, its values, and what it says in English and in Russian. */
const DECISIONS: [WhatMessage, string, string][] = [
  [
    { key: 'accepted', values: { reference: 'MAIN-12', under: null, label: null } },
    'accepted MAIN-12',
    'принято: MAIN-12',
  ],
  [
    { key: 'accepted', values: { reference: 'MAIN-12', under: 'MAIN-3', label: null } },
    'accepted MAIN-12 under MAIN-3',
    'принято: MAIN-12 в MAIN-3',
  ],
  [
    { key: 'accepted', values: { reference: 'MAIN-12', under: null, label: 'docs' } },
    'accepted MAIN-12 by the label docs',
    'принято: MAIN-12 по метке «docs»',
  ],
  [
    { key: 'moved', values: { reference: 'MAIN-12', under: 'MAIN-3' } },
    'moved MAIN-12 under MAIN-3',
    'перенесено: MAIN-12 в MAIN-3',
  ],
  [
    { key: 'cancelled', values: { reference: 'MAIN-12', question: null } },
    'cancel MAIN-12',
    'отмена MAIN-12',
  ],
  [
    {
      key: 'cancelled',
      values: { reference: 'MAIN-12', question: '6f1c2a8e-0000-4000-8000-0000000000b1' },
    },
    'cancel MAIN-12 following question 6f1c2a8e-0000-4000-8000-0000000000b1',
    'отмена MAIN-12 после ответа на вопрос 6f1c2a8e-0000-4000-8000-0000000000b1',
  ],
  [{ key: 'closed', values: { reference: 'MAIN-3' } }, 'close MAIN-3', 'закрытие MAIN-3'],
  [
    {
      key: 'put_off',
      values: { reference: 'MAIN-3', until: '2026-12-01', comments: null, reason: 'later' },
    },
    'put off MAIN-3 until 2026-12-01: later',
    'отложено: MAIN-3 до 2026-12-01: later',
  ],
  [
    {
      key: 'put_off',
      values: { reference: 'MAIN-3', until: '2026-12-01', comments: 5, reason: 'later' },
    },
    'put off MAIN-3 until 2026-12-01 or 5 new comments, whichever comes first: later',
    'отложено: MAIN-3 до 2026-12-01 или 5 новых комментариев — что наступит раньше: later',
  ],
  [
    {
      key: 'steps',
      values: {
        changes: [
          { change: 'removed', before: 'Old', after: null },
          { change: 'rewrote', before: 'Write it', after: 'Write all' },
          { change: 'clarified', before: 'Test', after: 'Test it' },
        ],
        reason: 'the export changed',
      },
    },
    'removed condition «Old»; rewrote condition «Write it» → «Write all»: the export changed; clarified condition «Test» → «Test it»',
    'снято условие «Old»; переписано условие «Write it» → «Write all»: the export changed; уточнено условие «Test» → «Test it»',
  ],
  [
    {
      key: 'put_off_when',
      values: {
        reference: 'MAIN-12',
        until: '2026-12-01',
        comments: null,
        reason: 'the release',
        when: { key: 'signal', values: { signal: 'built' } },
      },
    },
    'put off MAIN-12 until 2026-12-01, or on the signal built, whichever comes first: the release',
    'отложено: MAIN-12 до 2026-12-01 или по сигналу built — что наступит раньше: the release',
  ],
  [
    { key: 'chose', values: { labels: ['One table', 'Docs'] } },
    'chose «One table», «Docs»',
    'выбрано: «One table», «Docs»',
  ],
  [
    { key: 'group', values: { title: 'Export findings', answer: 'later', count: 2 } },
    'group «Export findings»: later 2 items',
    'группа «Export findings»: позже, 2 находки',
  ],
]

/** A moment as stored: the reader's own words for it are the composable's, not the text's. */
const asStored = (value: string) => value
/** A moment marked, so a test sees which words said it. */
const said = (value: string) => `<${value}>`
const condition = (message: WatchCondition, locale: Locale) =>
  watchConditionText(message, sayIn(locale), state, asStored)
const QUESTION_ID = '6f1c2a8e-0000-4000-8000-0000000000b1'

/** Each key of a watch's condition, its values, and what it says in English and in Russian. */
const WATCHES: [WatchCondition, string, string][] = [
  [
    { key: 'script', values: { command: 'python.exe check.py', every: 10 } },
    'when `python.exe check.py` exits 0, run every 10\u{A0}min',
    'когда `python.exe check.py` завершится с кодом 0, запуск раз в 10\u{A0}мин',
  ],
  [
    { key: 'state', values: { reference: 'MAIN-12', state: 'review' } },
    'when MAIN-12 comes to Review',
    'когда MAIN-12 перейдёт в «Review»',
  ],
  [
    { key: 'state', values: { reference: null, state: 'done' } },
    'when a deleted task comes to done',
    'когда удалённая задача перейдёт в «done»',
  ],
  [
    { key: 'answer', values: { question: QUESTION_ID } },
    `when the question ${QUESTION_ID} is answered`,
    `когда на вопрос ${QUESTION_ID} ответят`,
  ],
  [
    { key: 'silence', values: { reference: 'MAIN-12', question: null, days: 1 } },
    'when MAIN-12 stands 1 day with nothing new',
    'когда в MAIN-12 1 день не будет ничего нового',
  ],
  [
    { key: 'silence', values: { reference: 'MAIN-12', question: null, days: 2 } },
    'when MAIN-12 stands 2 days with nothing new',
    'когда в MAIN-12 2 дня не будет ничего нового',
  ],
  [
    { key: 'silence', values: { reference: null, question: QUESTION_ID, days: 5 } },
    `when the question ${QUESTION_ID} stands 5 days with nothing new`,
    `когда вопрос ${QUESTION_ID} 5 дней останется без ответа`,
  ],
  [
    { key: 'silence', values: { reference: null, question: null, days: 2 } },
    'when a deleted task stands 2 days with nothing new',
    'когда в удалённой задаче 2 дня не будет ничего нового',
  ],
  [
    { key: 'moment', values: { at: '2026-12-01T09:00:00Z', quota: false } },
    'at 2026-12-01T09:00:00Z',
    'когда наступит 2026-12-01T09:00:00Z',
  ],
  [
    { key: 'moment', values: { at: '2026-12-01T09:00:00Z', quota: true } },
    'at 2026-12-01T09:00:00Z (the quota window’s reset)',
    'при сбросе окна квоты, 2026-12-01T09:00:00Z',
  ],
  [{ key: 'signal', values: { signal: 'built' } }, 'on the signal built', 'по сигналу built'],
  // The rest of what Valkama reads over the network is in `outsideConditionText.test.ts`.
  [
    { key: 'sessions', values: {} },
    'when every other session on this computer has finished',
    'когда закончат все остальные сессии на этом компьютере',
  ],
  [
    { key: 'unknown', values: { kind: 'tide' } },
    'on a condition this version of Valkama does not know: tide',
    'по условию, которого эта версия Valkama не знает: tide',
  ],
]

const card = { reference: 'MAIN-4', title: 'Old route' }
/** Each key of an option's action, its values, and what it says in English and in Russian. */
const ACTIONS: [OptionActionLine, string, string][] = [
  [
    { key: 'transition', values: { ...card, state: 'review', reason: null } },
    'Move MAIN-4 «Old route» to Review',
    'Перевести MAIN-4 «Old route» в состояние «Review»',
  ],
  [
    { key: 'transition', values: { ...card, state: 'blocked', reason: 'waits for the vendor' } },
    'Move MAIN-4 «Old route» to blocked: waits for the vendor',
    'Перевести MAIN-4 «Old route» в состояние «blocked»: waits for the vendor',
  ],
  [
    {
      key: 'close',
      values: { ...card, state: 'cancelled', summary: { done: 'Gone.', next: '-' } },
    },
    'Close MAIN-4 «Old route» as cancelled, with the summary: Gone.',
    'Закрыть MAIN-4 «Old route» в состоянии «cancelled» с итогом: Gone.',
  ],
  [
    { key: 'tick', values: { ...card, step: 'The route answers 410' } },
    'Tick «The route answers 410» on MAIN-4 «Old route»',
    'Отметить «The route answers 410» в MAIN-4 «Old route»',
  ],
  [
    { key: 'defer', values: { ...card, until: '2026-12-01', reason: 'after the release' } },
    'Put MAIN-4 «Old route» off until <2026-12-01>: after the release',
    'Отложить MAIN-4 «Old route» до <2026-12-01>: after the release',
  ],
  [
    {
      key: 'defer',
      values: { ...card, until: '2026-12-01', reason: 'after the release', then: 'ask' },
    },
    'Put MAIN-4 «Old route» off until <2026-12-01>, then ask you: after the release',
    'Отложить MAIN-4 «Old route» до <2026-12-01>, затем спросить вас: after the release',
  ],
  [
    {
      key: 'defer_when',
      values: {
        ...card,
        until: '2026-12-01',
        reason: 'the release',
        then: 'ask',
        when: { key: 'signal', values: { signal: 'built' } },
      },
    },
    'Put MAIN-4 «Old route» off until <2026-12-01>, or on the signal built, whichever comes first, then ask you: the release',
    'Отложить MAIN-4 «Old route» до <2026-12-01> или по сигналу built — что наступит раньше, затем спросить вас: the release',
  ],
  [
    { key: 'link', values: { ...card, kind: 'relates-to', other: 'MAIN-5' } },
    'Link MAIN-4 «Old route»: relates to MAIN-5',
    'Связать MAIN-4 «Old route»: связано с MAIN-5',
  ],
  [
    { key: 'unlink', values: { ...card, kind: 'blocks', other: 'MAIN-5' } },
    'Unlink MAIN-4 «Old route»: blocks MAIN-5',
    'Убрать связь MAIN-4 «Old route»: блокирует MAIN-5',
  ],
]

const keysOf = (union: { options: readonly { shape: { key: { value: string } } }[] }) =>
  union.options.map((option) => option.shape.key.value)
const valuesOf = (option: { shape: { values: unknown } }) => {
  const values = option.shape.values as { out?: { shape: object }; shape?: object }
  return Object.keys(values.out?.shape ?? values.shape ?? {}).toSorted()
}

describe('a text the service composed', () => {
  it.each(QUESTIONS)('says the question %j in both languages', (message, en, ru) => {
    expect(() => promptMessageSchema.parse(message)).not.toThrow()
    expect(prompt(message, 'en')).toBe(en)
    expect(prompt(message, 'ru')).toBe(ru)
  })

  it.each(DECISIONS)('says the decision %j in both languages', (message, en, ru) => {
    expect(() => whatMessageSchema.parse(message)).not.toThrow()
    expect(what(message, 'en')).toBe(en)
    expect(what(message, 'ru')).toBe(ru)
  })

  it.each(WATCHES)('says the watch condition %j in both languages', (message, en, ru) => {
    expect(() => watchConditionSchema.parse(message)).not.toThrow()
    expect(condition(message, 'en')).toBe(en)
    expect(condition(message, 'ru')).toBe(ru)
  })

  it('says a moment of a condition in the reader’s words, in a question too', () => {
    const at = '2026-12-01T09:00:00Z'
    const moment: WatchCondition = { key: 'moment', values: { at, quota: false } }
    expect(watchConditionText(moment, sayIn('ru'), state, said)).toBe(`когда наступит <${at}>`)
    const fired = {
      key: 'watch_fired' as const,
      values: { reference: 'MAIN-12', condition: moment },
    }
    expect(promptShown({ prompt: 'stored', prompt_message: fired }, sayIn('en'), state, said)).toBe(
      `A watch on this fired: at <${at}>. What should happen next?`,
    )
  })

  it('has an example of every key the web reads', () => {
    expect(new Set(QUESTIONS.map(([message]) => message.key))).toEqual(
      new Set(keysOf(promptMessageSchema)),
    )
    expect(new Set(DECISIONS.map(([message]) => message.key))).toEqual(
      new Set(keysOf(whatMessageSchema)),
    )
    expect(new Set([...WATCHES, ...CONDITIONS].map(([message]) => message.key))).toEqual(
      new Set(keysOf(watchConditionSchema)),
    )
  })

  it('reads the keys and values the service defines, no more and no fewer', () => {
    const defined = readServerFixture('composed-texts.json') as Record<
      'questions' | 'decisions' | 'watches',
      Record<string, string[]>
    >
    const read = (
      union: typeof promptMessageSchema | typeof whatMessageSchema | typeof watchConditionSchema,
    ) =>
      Object.fromEntries(union.options.map((option) => [option.shape.key.value, valuesOf(option)]))
    const sorted = (keys: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(keys).map(([key, names]) => [key, names.toSorted()]))
    expect(read(promptMessageSchema)).toEqual(sorted(defined.questions))
    expect(read(whatMessageSchema)).toEqual(sorted(defined.decisions))
    expect(read(watchConditionSchema)).toEqual(sorted(defined.watches))
  })

  it('is refused with a key or a value the service does not define', () => {
    expect(() => promptMessageSchema.parse({ key: 'unknown', values: {} })).toThrow()
    expect(() =>
      promptMessageSchema.parse({ key: 'group_asked', values: { count: 2, title: 'T', more: 1 } }),
    ).toThrow()
    expect(() => whatMessageSchema.parse({ key: 'closed', values: {} })).toThrow()
    expect(() =>
      watchConditionSchema.parse({ key: 'signal', values: { signal: 'built', days: 2 } }),
    ).toThrow()
  })
})

describe('the server fixtures of composed texts', () => {
  // The service's English names the answers an agent sends and the card's title, which the
  // interface says in its own words under the head that already names that card.
  it.each([
    ['request-proposed-goal.json', 'An agent proposes this goal.'],
    ['request-triage-group.json', 'Group of 2 items'],
  ])('%s says the question the service asked, in the interface’s words', (name, en) => {
    const request = validateInputRequestDetail(readServerFixture(name)).request
    expect(request.prompt_message).not.toBeNull()
    expect(request.prompt).toContain(request.title)
    expect(promptShown(request, sayIn('en'), state)).toBe(en)
    expect(promptShown(request, sayIn('ru'), state)).not.toBe(en)
  })

  it('say a waiting watch’s condition in English as the service wrote it', () => {
    const card = validatePlanningWorkItemPayload(readServerFixture('card-watched.json'))
    if (card.state.status !== 'ready') throw new Error('the card read is not ready')
    const watches = card.state.payload.work_item.watches ?? []
    expect(watches).toHaveLength(1)
    for (const watch of watches) {
      expect(condition(watch.condition_message, 'en')).toBe(watch.condition)
      expect(condition(watch.condition_message, 'ru')).not.toBe(watch.condition)
    }
  })

  it('say each decision in English as the service wrote it, and one without a key as stored', () => {
    const { items } = validateDecisionsPage(readServerFixture('decisions.json'))
    const keyed = items.filter((item) => item.what_message)
    expect(keyed.length).toBeGreaterThan(0)
    for (const decision of keyed) {
      expect(whatShown(decision, sayIn('en'))).toBe(decision.what)
      expect(whatShown(decision, sayIn('ru'))).not.toBe(decision.what)
    }
  })
})

describe('the line under an option that carries a write', () => {
  it.each(ACTIONS)('says the action %j in both languages', (line, en, ru) => {
    expect(() => optionActionLineSchema.parse(line)).not.toThrow()
    expect(actionLine(line, sayIn('en'), state, said)).toBe(en)
    expect(actionLine(line, sayIn('ru'), state, said)).toBe(ru)
  })

  it('reads the keys and values the service defines, no more and no fewer', () => {
    const defined = readServerFixture('composed-texts.json') as Record<
      'actions',
      Record<string, string[]>
    >
    const read = Object.fromEntries(
      optionActionLineSchema.options.map((option) => [option.shape.key.value, valuesOf(option)]),
    )
    const sorted = Object.fromEntries(
      Object.entries(defined.actions).map(([key, names]) => [key, names.toSorted()]),
    )
    expect(new Set(ACTIONS.map(([line]) => line.key))).toEqual(new Set(Object.keys(sorted)))
    expect(read).toEqual(sorted)
  })

  it('says each line the server stored under the card it acts on, in both languages', () => {
    const { request } = validateInputRequestDetail(readServerFixture('request-option-actions.json'))
    const actions = request.fields.flatMap((field) =>
      field.options.flatMap((option) => option.actions ?? []),
    )
    expect(actions).toHaveLength(5)
    for (const action of actions) {
      expect(action.line.values.reference).toBe(action.item)
      for (const locale of ['en', 'ru'] as const)
        expect(actionLine(action.line, sayIn(locale), state, said)).toContain(action.item)
    }
  })
})

describe('a text with no key', () => {
  it.each<Locale>(['en', 'ru'])('is shown as it was stored, in %s', (locale) => {
    const say = sayIn(locale)
    expect(promptShown({ prompt: 'As **an agent** wrote it' }, say, state)).toBe(
      'As **an agent** wrote it',
    )
    expect(promptShown({ prompt: 'Stored before keys', prompt_message: null }, say, state)).toBe(
      'Stored before keys',
    )
    expect(whatShown({ what: 'accepted MAIN-12', what_message: null }, say)).toBe(
      'accepted MAIN-12',
    )
  })
})
