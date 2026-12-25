/**
 * The conditions Valkama reads over the network, said in the reader's language from the key and
 * values the service composed: what is waited for, how the wait ended, and how its checks go.
 */
import { describe, expect, it } from 'vitest'

import { watchConditionSchema, watchOutcomeSchema } from '@/shared/api/composedTextModel.ts'
import { CHECK_UNIONS } from '@/shared/api/outsideConditionModel.ts'
import type { Checked, CheckError, Seen } from '@/shared/api/outsideConditionModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'
import { checkedWords } from '@/shared/lib/outsideConditionText.ts'
import { watchConditionText } from '@/shared/lib/watchConditionText.ts'
import { watchOutcomeText } from '@/shared/lib/watchOutcomeText.ts'

import { sayIn, state } from './support/composedQuestions.ts'
import { CONDITIONS, ENDINGS } from './support/outsideConditions.ts'
import { readServerFixture } from './support/serverFixtures.ts'

/** A moment marked, so a test sees that the reader's words for it said it. */
const said = (value: string) => `<${value}>`
const AT = '2026-12-01T09:00:00Z'
const checked = (more: Partial<Checked>): Checked => ({
  at: AT,
  next_at: AT,
  seen: null,
  seen_message: null,
  error: null,
  error_message: null,
  error_since: null,
  ...more,
})

const SEEN: [Seen, string, string][] = [
  [{ key: 'checks', values: { done: 0, total: 0 } }, 'no checks yet', 'проверок ещё нет'],
  [
    { key: 'checks', values: { done: 2, total: 5 } },
    '2 of 5 checks finished',
    'завершено проверок: 2 из 5',
  ],
  [{ key: 'open', values: {} }, 'open', 'открыто'],
  [{ key: 'none', values: {} }, 'no stable release', 'стабильной версии нет'],
  [{ key: 'version', values: { version: '26.18.0' } }, '26.18.0', '26.18.0'],
  [{ key: 'missing', values: { status: 404 } }, 'no page yet (404)', 'страницы ещё нет (404)'],
  [{ key: 'page', values: { title: 'Shop' } }, 'the page answers: Shop', 'страница отвечает: Shop'],
  [{ key: 'value', values: { value: 'x' } }, '«x»', '«x»'],
  [{ key: 'script', values: { said: '' } }, 'not yet', 'ещё нет'],
  [{ key: 'script', values: { said: 'at 80%' } }, 'not yet: at 80%', 'ещё нет: at 80%'],
]
const ERRORS: [CheckError, string, string][] = [
  [
    { key: 'script_exit', values: { code: 1, said: 'no host' } },
    'the script ended with exit code 1',
    'скрипт завершился с кодом 1',
  ],
  [
    { key: 'script_timeout', values: { seconds: 60 } },
    'the script did not end in 60 s',
    'скрипт не уложился в 60 с',
  ],
  [
    { key: 'script_start', values: { reason: 'no program' } },
    'the script did not start: no program',
    'скрипт не запустился: no program',
  ],
  [{ key: 'status', values: { status: 503 } }, 'it answered 503', 'ответ 503'],
  [{ key: 'timeout', values: {} }, 'no answer came in time', 'ответ не пришёл вовремя'],
  [{ key: 'network', values: {} }, 'it could not be reached', 'адрес недоступен'],
  [{ key: 'redirects', values: {} }, 'its redirects never end', 'перенаправления не кончаются'],
  [{ key: 'large', values: {} }, 'the answer is too large', 'ответ слишком большой'],
  [{ key: 'address', values: {} }, 'the address cannot be read', 'адрес нельзя прочитать'],
  [
    { key: 'private', values: { host: 'site.example' } },
    'site.example is no public address',
    'site.example — не публичный адрес',
  ],
  [
    { key: 'limited', values: {} },
    'GitHub’s limit on requests was reached',
    'исчерпан лимит запросов GitHub',
  ],
  [{ key: 'shape', values: {} }, 'the answer has another shape', 'ответ не того вида'],
  [{ key: 'not_json', values: {} }, 'the answer is not JSON', 'ответ — не JSON'],
  [{ key: 'no_field', values: { field: '/v' } }, 'it has no field /v', 'в ответе нет поля /v'],
  [
    { key: 'no_version', values: { value: 'soon' } },
    '«soon» is no number and no version',
    '«soon» — не число и не версия',
  ],
  [
    { key: 'robot', values: {} },
    'the site showed a page for robots instead',
    'сайт показал страницу для роботов',
  ],
  [{ key: 'broken', values: {} }, 'Valkama failed to read it', 'сбой в самой Valkama'],
]

type Union = { options: readonly { shape: { key: { value: string }; values: unknown } }[] }
const shapeOf = (union: Union) =>
  Object.fromEntries(
    union.options.map(({ shape }) => {
      const values = shape.values as { out?: { shape: object }; shape?: object }
      return [shape.key.value, Object.keys(values.out?.shape ?? values.shape ?? {}).toSorted()]
    }),
  )

describe('a condition of the world outside', () => {
  it.each(CONDITIONS)('says %j in both languages', (message, en, ru) => {
    expect(() => watchConditionSchema.parse(message)).not.toThrow()
    expect(watchConditionText(message, sayIn('en'), state, said)).toBe(en)
    expect(watchConditionText(message, sayIn('ru'), state, said)).toBe(ru)
  })

  it.each(ENDINGS)('says how it ended, %j, in both languages', (message, en, ru) => {
    expect(() => watchOutcomeSchema.parse(message)).not.toThrow()
    expect(watchOutcomeText(message, sayIn('en'), state, said)).toBe(en)
    expect(watchOutcomeText(message, sayIn('ru'), state, said)).toBe(ru)
  })
})

describe('how its checks go', () => {
  it.each(SEEN)('says what stood there, %j, and when it was read', (seen, en, ru) => {
    const read = checked({ seen: 'stored', seen_message: seen })
    expect(checkedWords(read, sayIn('en'), said)).toEqual([`now ${en}`, `checked <${AT}>`])
    expect(checkedWords(read, sayIn('ru'), said)).toEqual([`сейчас ${ru}`, `проверено <${AT}>`])
  })

  it.each(ERRORS)('says since when it cannot be read and why, %j', (error, en, ru) => {
    const failing = checked({ at: null, error: 'stored', error_message: error, error_since: AT })
    expect(checkedWords(failing, sayIn('en'), said)).toEqual([
      `cannot be read since <${AT}>: ${en}`,
    ])
    expect(checkedWords(failing, sayIn('ru'), said)).toEqual([`не читается с <${AT}>: ${ru}`])
  })

  it('says since when an overdue script has not run, and only why where they are turned off', () => {
    const read = checked({ at: null, unrun_since: AT })
    expect(checkedWords(read, sayIn('en'), said)).toEqual([
      `not run since <${AT}>, though it was due`,
    ])
    expect(checkedWords(read, sayIn('ru'), said)).toEqual([
      `не запускался с <${AT}>, хотя должен был`,
    ])
    expect(checkedWords({ ...read, off: true }, sayIn('ru'), said)).toEqual([
      'не запускается: скрипты агентов выключены в настройках',
    ])
  })

  it('reads the keys and values the service defines, no more and no fewer', () => {
    const defined = readServerFixture('composed-texts.json') as Record<
      'check_errors' | 'seen',
      Record<string, string[]>
    >
    const sorted = (keys: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(keys).map(([key, names]) => [key, names.toSorted()]))
    expect(shapeOf(CHECK_UNIONS.seen)).toEqual(sorted(defined.seen))
    expect(shapeOf(CHECK_UNIONS.errors)).toEqual(sorted(defined.check_errors))
    expect(new Set(SEEN.map(([seen]) => seen.key))).toEqual(new Set(Object.keys(defined.seen)))
    expect(new Set(ERRORS.map(([error]) => error.key))).toEqual(
      new Set(Object.keys(defined.check_errors)),
    )
  })
})

describe('the server fixture of a card that watches the world', () => {
  it('says each condition and each end in English as the service wrote it', () => {
    const card = validatePlanningWorkItemPayload(readServerFixture('card-watched-outside.json'))
    if (card.state.status !== 'ready') throw new Error('the card read is not ready')
    const { events, watches = [] } = card.state.payload.work_item
    expect(watches).toHaveLength(3)
    for (const watch of watches)
      expect(watchConditionText(watch.condition_message, sayIn('en'), state, said)).toBe(
        watch.condition,
      )
    const ended = events.filter((event) => event.action !== 'watch_set' && event.watch?.outcome)
    expect(ended).toHaveLength(6)
    for (const { detail, watch } of ended) {
      if (!watch?.outcome) throw new Error('an ended watch without its outcome')
      const recorded = detail.slice(detail.indexOf(' ') + 1)
      const words = watchOutcomeText(watch.outcome, sayIn('en'), state, said)
      // The interface calls the item a task, so an act that says «it» differs after the «;».
      expect(recorded.split('; ')[0]).toBe(words.split('; ')[0])
    }
  })
})
