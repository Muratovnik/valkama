/**
 * Every key of a question Valkama composes, with its values and what it says in English and
 * in Russian, and the words that say it: the examples the tests of composed texts read.
 */
import { createI18n } from 'vue-i18n'

import type { PromptMessage } from '@/shared/api/composedTextModel.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { promptShown } from '@/shared/lib/composedText.ts'
import type { Say } from '@/shared/lib/composedText.ts'

export type Locale = 'en' | 'ru'

export const sayIn = (locale: Locale): Say => {
  const { t } = createI18n({ legacy: false, locale, messages, pluralRules }).global
  return (key, values = {}, count) => (count === undefined ? t(key, values) : t(key, values, count))
}
/** A state's name, as the owner's settings would give it. */
export const state = (key: string) => ({ review: 'Review' })[key] ?? key

export const prompt = (message: PromptMessage, locale: Locale) =>
  promptShown({ prompt: 'stored', prompt_message: message }, sayIn(locale), state)

const confirmation = {
  reference: 'MAIN-3',
  kind: 'goal' as const,
  cancelled: [{ reference: 'MAIN-4', reason: 'not needed' }],
  moved_out: [{ reference: 'MAIN-5', reason: null }],
  steps: ['The export writes every field'],
  hidden: 0,
}
const under =
  'Cancelled:\n- MAIN-4: not needed\n\nMoved out:\n- MAIN-5\n\nIts conditions:\n- The export writes every field'
const underRu =
  'Отменено:\n- MAIN-4: not needed\n\nВынесено:\n- MAIN-5\n\nУсловия:\n- The export writes every field'

/** Each key of a question, its values, and what it says in English and in Russian. */
export const QUESTIONS: [PromptMessage, string, string][] = [
  [
    { key: 'task_filed', values: { reference: 'MAIN-12', goal: 'MAIN-3', title: 'Export it' } },
    'An agent proposes adding this task to MAIN-3.',
    'Агент предлагает добавить эту задачу в MAIN-3.',
  ],
  [
    { key: 'task_moved_in', values: { reference: 'MAIN-12', goal: 'MAIN-3', title: 'Export it?' } },
    'An agent proposes moving this task into MAIN-3.',
    'Агент предлагает перенести эту задачу в MAIN-3.',
  ],
  [
    {
      key: 'task_moved_to',
      values: { reference: 'MAIN-12', goal: 'MAIN-3', state: 'review', title: 'Export it' },
    },
    'An agent proposes moving this task to “Review”. It stands in MAIN-3.',
    'Агент предлагает перевести эту задачу в «Review». Она стоит в MAIN-3.',
  ],
  [
    { key: 'goal_proposed', values: { reference: 'MAIN-3', title: 'Exports' } },
    'An agent proposes this goal.',
    'Агент предлагает эту цель.',
  ],
  [
    { key: 'goal_came_back', values: { reference: 'MAIN-3', title: 'Exports' } },
    'This goal was put off, and its time has come. What next?',
    'Цель была отложена, и её срок настал. Что с ней делать?',
  ],
  [
    {
      key: 'put_off_asked',
      values: {
        reference: 'MAIN-3',
        kind: 'stage',
        title: 'Exports',
        until: '2026-12-01',
        comments: null,
        reason: 'after the release',
      },
    },
    'An agent proposes putting off this accepted stage until 2026-12-01. Its reason: after the release.',
    'Агент предлагает отложить этот принятый этап до 2026-12-01. Причина: after the release.',
  ],
  [
    {
      key: 'put_off_asked',
      values: {
        reference: 'MAIN-3',
        kind: 'goal',
        title: 'Exports',
        until: null,
        comments: 1,
        reason: 'waits for word',
        then: 'ask',
      },
    },
    'An agent proposes putting off this accepted goal until 1 new comment. Its reason: waits for word. Once that comes, you are asked again.',
    'Агент предлагает отложить эту принятую цель до 1 нового комментария. Причина: waits for word. Когда это наступит, вас спросят снова.',
  ],
  [
    {
      key: 'put_off_asked',
      values: {
        reference: 'MAIN-3',
        kind: 'stage',
        title: 'Exports',
        until: '2026-12-01',
        comments: 3,
        reason: 'waits for word',
        then: 'work',
      },
    },
    'An agent proposes putting off this accepted stage until 2026-12-01 or 3 new comments, whichever comes first. Its reason: waits for word.',
    'Агент предлагает отложить этот принятый этап до 2026-12-01 или 3 новых комментариев — что наступит раньше. Причина: waits for word.',
  ],
  [
    {
      key: 'put_off_came',
      values: { reference: 'MAIN-3', until: '1 December', item: null, comments: null },
    },
    'Put off until 1 December, and that has come. What next?',
    'Отложено до 1 December, и этот срок настал. Что делать дальше?',
  ],
  [
    {
      key: 'put_off_came',
      values: { reference: 'MAIN-3', until: null, item: 'MAIN-2', comments: null },
    },
    'Put off until MAIN-2 closed, and it has. What next?',
    'Отложено до закрытия MAIN-2, и она закрыта. Что делать дальше?',
  ],
  [
    {
      key: 'put_off_came',
      values: { reference: 'MAIN-3', until: null, item: null, comments: 2 },
    },
    'Put off until 2 new comments, and they have come. What next?',
    'Отложено до 2 новых комментариев, и они появились. Что делать дальше?',
  ],
  [
    {
      key: 'put_off_came',
      values: { reference: 'MAIN-3', until: null, item: null, comments: 21 },
    },
    'Put off until 21 new comments, and they have come. What next?',
    'Отложено до 21 нового комментария, и они появились. Что делать дальше?',
  ],
  [
    {
      key: 'put_off_when_asked',
      values: {
        reference: 'MAIN-3',
        kind: 'goal',
        title: 'Exports',
        until: '2026-12-01',
        comments: null,
        reason: 'the release',
        then: 'ask',
        when: { key: 'signal', values: { signal: 'built' } },
      },
    },
    'An agent proposes putting off this accepted goal until 2026-12-01, or on the signal built, whichever comes first. Its reason: the release. Once that comes, you are asked again.',
    'Агент предлагает отложить эту принятую цель до 2026-12-01 или по сигналу built — что наступит раньше. Причина: the release. Когда это наступит, вас спросят снова.',
  ],
  [
    {
      key: 'put_off_when_came',
      values: {
        reference: 'MAIN-3',
        outcome: { key: 'signal', values: { signal: 'built', did: null } },
        note: null,
      },
    },
    'This was put off, and its wait is over: the signal built came. What next?',
    'Работа была отложена, и ожидание окончено: пришёл сигнал built. Что делать дальше?',
  ],
  [
    { key: 'put_off_taken_up', values: { reference: 'MAIN-3', title: 'Exports' } },
    'This was put off, and an agent wants to take it up now, before its wait is over. What next?',
    'Работа отложена, а агент хочет взяться за неё сейчас, не дожидаясь срока. Что делать дальше?',
  ],
  // A process wrote the note: it is quoted as code, which draws neither its link nor its marks.
  [
    {
      key: 'put_off_when_came',
      values: {
        reference: 'MAIN-3',
        outcome: { key: 'signal', values: { signal: 'built', did: null } },
        note: '**done** `x`\n[here](https://site.example)',
      },
    },
    "This was put off, and its wait is over: the signal built came. What next?\n\nWhat came with it (untrusted text): `**done** 'x' [here](https://site.example)`",
    "Работа была отложена, и ожидание окончено: пришёл сигнал built. Что делать дальше?\n\nЧто пришло вместе с этим (непроверенный текст): `**done** 'x' [here](https://site.example)`",
  ],
  [
    {
      key: 'watch_ended',
      values: {
        reference: 'MAIN-12',
        condition: { key: 'signal', values: { signal: 'built' } },
        outcome: { key: 'ran_out', values: {} },
      },
    },
    'A watch on this ended without it, on the signal built: the time ran out; the condition did not come. What should happen next?',
    'Наблюдатель этой задачи не дождался, по сигналу built: срок вышел, а условие не наступило. Что делать дальше?',
  ],
  [
    {
      key: 'cancel_asked',
      values: {
        reference: 'MAIN-12',
        point: 'cancel_shared',
        title: 'Export it',
        reason: 'done elsewhere',
        sessions_asked: false,
        objections: [{ session: 'BETA session', reason: 'still in use' }],
        unanswered: ['ALPHA session'],
      },
    },
    'An agent asks to cancel this work, which other sessions work on. Its reason: done elsewhere. BETA session objects: still in use. Not every session answered within a day: ALPHA session did not.',
    'Агент просит отменить эту работу, а над ней работают и другие сессии. Причина: done elsewhere. BETA session возражает: still in use. Не все сессии ответили за сутки; не ответили: ALPHA session.',
  ],
  [
    {
      key: 'cancel_asked',
      values: {
        reference: 'MAIN-12',
        point: 'cancel_outside',
        title: 'Export it',
        reason: null,
        sessions_asked: true,
        objections: [],
        unanswered: [],
      },
    },
    'An agent asks to cancel this work, filed outside its own. The sessions are asked as well, and their answers show here.',
    'Агент просит отменить эту работу, заведённую вне его собственной. Сессии тоже спрошены, их ответы появятся здесь.',
  ],
  [
    { key: 'cancel_consent', values: { reference: 'MAIN-12', title: 'Export it', reason: null } },
    "Another session's agent asks to cancel this, work you take part in. Answer agree, object with a reason, or move your work out of it with move_out and answer moved_out.",
    'Агент другой сессии просит отменить эту работу, в которой вы участвуете. Ответьте agree, возразите с причиной или вынесите свою работу через move_out и ответьте moved_out.',
  ],
  [
    { key: 'confirm_asked', values: confirmation },
    `All work under it is closed. Can it be closed too?\n\n${under}`,
    `Всё внутри закрыто. Можно закрывать?\n\n${underRu}`,
  ],
  [
    { key: 'confirm_agent', values: { ...confirmation, summary: 'All exported' } },
    `An agent proposes closing it: all work under it is closed, and its summary says: All exported.\n\n${under}`,
    `Агент предлагает закрыть: вся работа внутри закрыта, итог агента: All exported.\n\n${underRu}`,
  ],
  [
    {
      key: 'confirm_agent_empty',
      values: {
        reference: 'MAIN-3',
        kind: 'goal',
        cancelled: [],
        moved_out: [],
        steps: [],
        hidden: 0,
        summary: null,
      },
    },
    'An agent proposes closing it, though it has nothing under it.\n\nIt has no conditions: check what was done against its description.',
    'Агент предлагает закрыть, хотя внутри нет работы.\n\nУсловий нет: сверьте сделанное с описанием.',
  ],
  [
    { key: 'confirm_asked', values: { ...confirmation, moved_out: [], steps: [], hidden: 3 } },
    'All work under it is closed. Can it be closed too?\n\nCancelled:\n- MAIN-4: not needed\n(3 more lines not shown: see the card)',
    'Всё внутри закрыто. Можно закрывать?\n\nОтменено:\n- MAIN-4: not needed\n(не показаны ещё 3 строки: см. карточку)',
  ],
  [
    {
      key: 'steps_asked',
      values: {
        reference: 'MAIN-3',
        kind: 'goal',
        title: 'Exports',
        removed: ['Old step'],
        rewritten: [{ from: 'Write it', to: 'Write every field' }],
        reason: 'the export changed',
      },
    },
    'An agent proposes changing the conditions of this goal.\n- remove «Old step»\n- «Write it» → «Write every field»\n\nIts reason: the export changed.',
    'Агент предлагает изменить условия этой цели.\n- снять «Old step»\n- «Write it» → «Write every field»\n\nПричина: the export changed.',
  ],
  [
    { key: 'group_asked', values: { count: 2, title: 'Export findings' } },
    'Group of 2 items',
    'Группа находок (2)',
  ],
  [
    { key: 'group_asked', values: { count: 1, title: 'Export findings' } },
    'Group of 1 item',
    'Группа находок (1)',
  ],
  [
    {
      key: 'watch_fired',
      values: { reference: 'MAIN-12', condition: { key: 'signal', values: { signal: 'built' } } },
    },
    'A watch on this fired: on the signal built. What should happen next?',
    'Сработал наблюдатель этой задачи: по сигналу built. Что делать дальше?',
  ],
]
