/**
 * How a watch ended, said in the reader's language from the key and values the service stored
 * with it: every key of an outcome and of what a fired watch's action did, in English and in
 * Russian. The English says what the service's own outcome says, in the interface's words: an
 * item is a card. A refusal is the service's text and stands as written.
 */
import { describe, expect, it } from 'vitest'

import { outcomeActSchema } from '@/shared/api/composedMessage.ts'
import { sessionWaitSchema, watchOutcomeSchema } from '@/shared/api/composedTextModel.ts'
import type { WatchOutcome } from '@/shared/api/composedTextModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'
import { watchOutcomeText } from '@/shared/lib/watchOutcomeText.ts'

import { sayIn, state } from './support/composedQuestions.ts'
import type { Locale } from './support/composedQuestions.ts'
import { ENDINGS } from './support/outsideConditions.ts'
import { readServerFixture } from './support/serverFixtures.ts'

/** A moment marked, so a test sees that the reader's words for it said it. */
const said = (value: string) => `<${value}>`
const outcome = (message: WatchOutcome, locale: Locale) =>
  watchOutcomeText(message, sayIn(locale), state, said)
const AT = '2026-12-01T09:00:00Z'
const QUESTION = '6f1c2a8e-0000-4000-8000-0000000000b1'
const REFUSAL = '[guard] MAIN-12 is held by another session'

/** Each key of an outcome, its values, and what it says in English and in Russian. */
const OUTCOMES: [WatchOutcome, string, string][] = [
  [
    {
      key: 'script_changed',
      values: {
        files: ['C:\\work\\check.py', '/work/helper.py'],
        did: { key: 'asked', values: {} },
      },
    },
    'the files of its script changed (check.py, helper.py), so it runs no more; the owner was asked',
    'файлы скрипта изменились (check.py, helper.py), поэтому он больше не запускается; владельцу задан вопрос',
  ],
  [
    { key: 'script_never', values: {} },
    'the script answered that it will not come',
    'скрипт ответил, что условие не наступит',
  ],
  [
    { key: 'script_gone', values: {} },
    'its script is registered no more',
    'скрипт больше не зарегистрирован',
  ],
  [
    { key: 'script_idle', values: { since: AT, off: false } },
    `its script has not run since <${AT}>, so nobody checked whether it came`,
    `скрипт не запускался с <${AT}>, поэтому никто не проверил, наступило ли условие`,
  ],
  [
    { key: 'script_idle', values: { since: AT, off: true } },
    `its script has not run since <${AT}>, because scripts of agents are turned off in Settings`,
    `скрипт не запускался с <${AT}>: скрипты агентов выключены в настройках`,
  ],
  [
    { key: 'came', values: { reference: 'MAIN-12', state: 'review', did: null } },
    'MAIN-12 came to Review',
    'MAIN-12 перешла в «Review»',
  ],
  [
    { key: 'answered', values: { did: { key: 'asked', values: {} } } },
    'the question was answered; the owner was asked',
    'на вопрос ответили; владельцу задан вопрос',
  ],
  [
    { key: 'silent', values: { question: null, days: 2, did: null } },
    'the task stood 2 days with nothing new',
    'в задаче 2 дня не было ничего нового',
  ],
  [
    { key: 'silent', values: { question: QUESTION, days: 5, did: null } },
    'the question stood 5 days with nothing new',
    'вопрос 5 дней оставался без ответа',
  ],
  [
    { key: 'moment', values: { at: AT, quota: false, did: { key: 'to_triage', values: {} } } },
    `the moment came: <${AT}>; the task went back to triage`,
    `пришло время, <${AT}>; задача вернулась в разбор`,
  ],
  [
    { key: 'moment', values: { at: AT, quota: true, did: { key: 'in_triage', values: {} } } },
    `the quota window reset: <${AT}>; the task stood in triage already`,
    `окно квоты сбросилось: <${AT}>; задача уже была в разборе`,
  ],
  [
    { key: 'signal', values: { signal: 'built', did: { key: 'closed', values: {} } } },
    'the signal built came; the task is closed and stays so',
    'пришёл сигнал built; задача закрыта и остаётся закрытой',
  ],
  [
    { key: 'signal', values: { signal: 'built', did: { key: 'no_triage', values: {} } } },
    'the signal built came; its workflow leads to no triage from where the task stands; it stays',
    'пришёл сигнал built; из её состояния процесс не ведёт в разбор; задача осталась на месте',
  ],
  [
    {
      key: 'signal',
      values: { signal: 'built', did: { key: 'refused', values: { refusal: REFUSAL } } },
    },
    `the signal built came; the task stays where it stood: ${REFUSAL}`,
    `пришёл сигнал built; задача осталась на месте: ${REFUSAL}`,
  ],
  [
    {
      key: 'sessions',
      values: {
        count: 2,
        finished: ['0a000000-0000-4000-8000-00000000000a', '0b000000-0000-4000-8000-00000000000b'],
        waiting: 1,
        asking: ['0c000000-0000-4000-8000-00000000000c'],
        expecting: 2,
        expected: [
          {
            session: '0d000000-0000-4000-8000-00000000000d',
            on: [
              {
                key: 'condition',
                values: {
                  condition: { key: 'state', values: { reference: 'MAIN-1', state: 'done' } },
                },
              },
              { key: 'owner', values: { reference: 'MAIN-2' } },
            ],
            more: 1,
          },
          {
            session: '0e000000-0000-4000-8000-00000000000e',
            on: [
              { key: 'session', values: { reference: 'MAIN-3' } },
              { key: 'reply', values: { reference: 'MAIN-4' } },
            ],
            more: 0,
          },
        ],
        did: null,
      },
    },
    '2 other sessions finished (0a000000, 0b000000); 1 waits for your answer (0c000000); 2 more ended their turns and wait (0d000000: when MAIN-1 comes to done, your answer on MAIN-2 and 1 more; 0e000000: another session’s answer on MAIN-3, a reply on MAIN-4); agents in a cloud are not seen',
    'закончили 2 другие сессии (0a000000, 0b000000); 1 ждёт вашего ответа (0c000000); ещё 2 закончили ход и ждут (0d000000: когда MAIN-1 перейдёт в «done», ваш ответ в MAIN-2 и ещё 1; 0e000000: ответ другой сессии в MAIN-3, ответ на комментарий в MAIN-4); агентов в облаке не видно',
  ],
  [
    {
      key: 'sessions',
      values: {
        count: 5,
        finished: ['0a000000-0000-4000-8000-00000000000a'],
        waiting: 0,
        asking: [],
        expecting: 0,
        expected: [],
        did: { key: 'asked', values: {} },
      },
    },
    '5 other sessions finished (0a000000 and 4 more); agents in a cloud are not seen; the owner was asked',
    'закончили 5 других сессий (0a000000 и ещё 4); агентов в облаке не видно; владельцу задан вопрос',
  ],
  [
    { key: 'ran_out', values: {} },
    'the time ran out; the condition did not come',
    'срок вышел, а условие не наступило',
  ],
  [
    { key: 'ran_out', values: { did: { key: 'asked', values: {} } } },
    'the time ran out; the condition did not come; the owner was asked',
    'срок вышел, а условие не наступило; владельцу задан вопрос',
  ],
  [
    { key: 'item_closed', values: {} },
    'the task it stood on closed',
    'задача, на которой он стоял, закрыта',
  ],
  [
    { key: 'item_deleted', values: { reference: 'MAIN-12' } },
    'the task it stood on, MAIN-12, was deleted',
    'задача MAIN-12, на которой он стоял, удалена',
  ],
  [
    { key: 'deleted', values: {} },
    'the task it waited on was deleted',
    'задачу, которую он ждал, удалили',
  ],
  [
    { key: 'closed', values: { reference: 'MAIN-12', closed: 'cancelled', state: 'review' } },
    'MAIN-12 closed as cancelled; Review will not come',
    'MAIN-12 закрыта в состоянии «cancelled»; «Review» уже не наступит',
  ],
  [
    { key: 'cannot_come', values: { reference: 'MAIN-12', state: 'review', goal: true } },
    'MAIN-12 is a goal now; Review will not come',
    'MAIN-12 теперь цель; «Review» уже не наступит',
  ],
  [
    { key: 'cannot_come', values: { reference: 'MAIN-12', state: 'review', goal: false } },
    'MAIN-12 is a task now; Review will not come',
    'MAIN-12 теперь задача; «Review» уже не наступит',
  ],
  [
    { key: 'unanswerable', values: { status: 'declined' } },
    'the question was declined; no answer comes',
    'вопрос отклонили; ответа не будет',
  ],
  [
    { key: 'unanswerable', values: { status: 'expired' } },
    'the question expired; no answer comes',
    'срок вопроса истёк; ответа не будет',
  ],
  [
    { key: 'unanswerable', values: { status: 'deleted' } },
    'the question was deleted; no answer comes',
    'вопрос удалили; ответа не будет',
  ],
  [
    { key: 'not_waiting', values: {} },
    'the question no longer waits for an answer; no silence comes',
    'вопрос больше не ждёт ответа; тишины не будет',
  ],
  [{ key: 'script', values: { did: null } }, 'the script exited 0', 'скрипт завершился с кодом 0'],
  [
    { key: 'script_broken', values: { failure: 'exit', code: 2, errors: 3 } },
    'the script broke 3 times in a row: it exited 2',
    'скрипт сломан: 3 ошибки подряд, последняя — код выхода 2',
  ],
  [
    { key: 'script_broken', values: { failure: 'timeout', code: null, errors: 3 } },
    'the script broke 3 times in a row: it ran past its time',
    'скрипт сломан: 3 ошибки подряд, последняя — не уложился в своё время',
  ],
  [
    { key: 'script_broken', values: { failure: 'start', code: null, errors: 1 } },
    'the script broke: it could not start',
    'скрипт сломан: не удалось запустить',
  ],
  [{ key: 'cancelled', values: { by: 'owner' } }, 'cancelled by the owner', 'снят владельцем'],
  [
    { key: 'cancelled', values: { by: 'session' } },
    'cancelled by the session that set it',
    'снят сессией, которая его поставила',
  ],
  [
    { key: 'signal', values: { signal: 'built', did: { key: 'held', values: {} } } },
    'the signal built came; the task stays with whoever holds it',
    'пришёл сигнал built; задача осталась у того, кто её держит',
  ],
  [
    { key: 'signal', values: { signal: 'built', did: { key: 'overtaken', values: {} } } },
    'the signal built came; the task stays where it stood: it was taken or moved after the watch was set',
    'пришёл сигнал built; задача осталась на месте: её взяли или перевели уже после постановки наблюдателя',
  ],
  [
    { key: 'owner_answered', values: { question: QUESTION, status: 'answered' } },
    'the owner answered the question',
    'владелец ответил на вопрос',
  ],
  [
    { key: 'owner_answered', values: { question: QUESTION, status: 'declined' } },
    'the owner declined the question',
    'владелец отклонил вопрос',
  ],
  [
    { key: 'block_forgotten', values: { days: 30 } },
    'nothing new for 30 days, check the reason',
    '30 дней ничего нового, проверьте причину',
  ],
  [
    { key: 'put_off_date', values: { until: '2026-12-01' } },
    'the day <2026-12-01> came',
    'пришёл срок, <2026-12-01>',
  ],
  [
    { key: 'put_off_comments', values: { comments: 2 } },
    '2 new comments came',
    'появились 2 новых комментария',
  ],
  [
    { key: 'put_off_item', values: { reference: 'MAIN-12', how: 'completed' } },
    'MAIN-12 is done',
    'MAIN-12 выполнена',
  ],
  [
    { key: 'put_off_item', values: { reference: 'MAIN-12', how: 'cancelled' } },
    'MAIN-12 is cancelled',
    'MAIN-12 отменена',
  ],
  [
    { key: 'put_off_item', values: { reference: 'MAIN-12', how: 'deleted' } },
    'MAIN-12 is deleted',
    'MAIN-12 удалена',
  ],
  [
    { key: 'circle', values: { circle: ['MAIN-12', 'MAIN-14'] } },
    'the tasks waited for each other: MAIN-12 → MAIN-14 → MAIN-12',
    'задачи ждали друг друга: MAIN-12 → MAIN-14 → MAIN-12',
  ],
]

type Union = { options: readonly { shape: { key: { value: string }; values: unknown } }[] }
const shapeOf = (union: Union) =>
  Object.fromEntries(
    union.options.map((option) => {
      const values = option.shape.values as { out?: { shape: object }; shape?: object }
      return [
        option.shape.key.value,
        Object.keys(values.out?.shape ?? values.shape ?? {}).toSorted(),
      ]
    }),
  )
const sorted = (keys: Record<string, string[]>) =>
  Object.fromEntries(Object.entries(keys).map(([key, names]) => [key, names.toSorted()]))

describe('a watch’s outcome', () => {
  it.each(OUTCOMES)('says %j in both languages', (message, en, ru) => {
    expect(() => watchOutcomeSchema.parse(message)).not.toThrow()
    expect(outcome(message, 'en')).toBe(en)
    expect(outcome(message, 'ru')).toBe(ru)
  })

  it('has an example of every key of an outcome and of what an action did', () => {
    expect(new Set([...OUTCOMES, ...ENDINGS].map(([message]) => message.key))).toEqual(
      new Set(Object.keys(shapeOf(watchOutcomeSchema))),
    )
    const did = OUTCOMES.flatMap(([message]) =>
      'did' in message.values && message.values.did ? [message.values.did.key] : [],
    )
    expect(new Set(did)).toEqual(new Set(Object.keys(shapeOf(outcomeActSchema))))
  })

  it('reads the keys and values the service defines, no more and no fewer', () => {
    const defined = readServerFixture('composed-texts.json') as Record<
      'outcomes' | 'outcome_acts' | 'waits',
      Record<string, string[]>
    >
    // A wait that ended without its condition says what its action did only when it did something.
    const ended = shapeOf(watchOutcomeSchema)
    for (const [key, names] of Object.entries(defined.outcomes))
      if (!names.includes('did')) ended[key] = ended[key].filter((name) => name !== 'did')
    expect(ended).toEqual(sorted(defined.outcomes))
    expect(shapeOf(outcomeActSchema)).toEqual(sorted(defined.outcome_acts))
    expect(shapeOf(sessionWaitSchema)).toEqual(sorted(defined.waits))
  })

  it('is refused with a key or a value the service does not define', () => {
    expect(() => watchOutcomeSchema.parse({ key: 'unknown', values: {} })).toThrow()
    expect(() => watchOutcomeSchema.parse({ key: 'cancelled', values: { by: 'agent' } })).toThrow()
    expect(() => watchOutcomeSchema.parse({ key: 'signal', values: { signal: 'built' } })).toThrow()
    expect(() =>
      watchOutcomeSchema.parse({
        key: 'came',
        values: { reference: 'MAIN-12', state: 'review', did: { key: 'woke', values: {} } },
      }),
    ).toThrow()
  })
})

describe('the server fixture of a watched card', () => {
  // The line of a watch's end names the watch first, then says its outcome as the service did.
  it('says each ended watch in English as the service wrote it, and in Russian otherwise', () => {
    const card = validatePlanningWorkItemPayload(readServerFixture('card-watched.json'))
    if (card.state.status !== 'ready') throw new Error('the card read is not ready')
    const ended = card.state.payload.work_item.events.filter(
      (event) => event.action !== 'watch_set' && event.watch?.outcome,
    )
    expect(ended.map((event) => event.action)).toEqual(['watch_cancelled', 'watch_fired'])
    for (const event of ended) {
      const { outcome: message } = event.watch ?? {}
      if (!message) throw new Error('an ended watch without its outcome')
      const recorded = event.detail.slice(event.detail.indexOf(' ') + 1)
      expect(recorded.startsWith(outcome(message, 'en'))).toBe(true)
      expect(recorded.startsWith(outcome(message, 'ru'))).toBe(false)
    }
  })
})
