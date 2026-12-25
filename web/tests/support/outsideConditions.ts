/**
 * Every key of the conditions Valkama reads over the network and of how a wait on one ends, with
 * its values and what it says in English and in Russian. The English says what the service's own
 * text says (`server/planning/*_condition.py`).
 */
import type { OutsideCondition, OutsideOutcome } from '@/shared/api/outsideConditionModel.ts'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const SITE = 'https://site.example/item'
const PULL = 'https://github.com/octo/hello/pull/7'
const page = { url: SITE, field: null, value: null }

export const CONDITIONS: [OutsideCondition, string, string][] = [
  [
    { key: 'github_commit', values: { repository: 'octo/hello', commit: COMMIT } },
    'when the checks of octo/hello@0123456 finish',
    'когда завершатся проверки octo/hello@0123456',
  ],
  [
    { key: 'github_release', values: { repository: 'octo/hello', tag: 'v1.0' } },
    'when octo/hello releases something newer than v1.0',
    'когда в octo/hello выйдет версия новее v1.0',
  ],
  [
    { key: 'github_thread', values: { target: 'octo/hello#7', what: 'pr', awaits: 'merged' } },
    'when the pull request octo/hello#7 is merged',
    'когда пулреквест octo/hello#7 вольют',
  ],
  [
    { key: 'github_thread', values: { target: 'octo/hello#7', what: 'pr', awaits: 'closed' } },
    'when the pull request octo/hello#7 is closed',
    'когда пулреквест octo/hello#7 закроют',
  ],
  [
    { key: 'github_thread', values: { target: 'octo/hello#8', what: 'issue', awaits: 'closed' } },
    'when the issue octo/hello#8 is closed',
    'когда обсуждение octo/hello#8 закроют',
  ],
  [
    { key: 'github_thread', values: { target: 'octo/hello#8', what: 'issue', awaits: 'answered' } },
    'when the issue octo/hello#8 gets an answer',
    'когда на обсуждение octo/hello#8 ответят',
  ],
  [
    {
      key: 'package',
      values: { registry: 'npm', name: '@octo/hello', version: '27.0.0', newer: false },
    },
    'when npm has @octo/hello 27.0.0 or newer',
    'когда в npm появится @octo/hello не ниже 27.0.0',
  ],
  [
    { key: 'package', values: { registry: 'pypi', name: 'hello', version: '1.0', newer: true } },
    'when PyPI has hello newer than 1.0',
    'когда в PyPI появится hello новее 1.0',
  ],
  [
    { key: 'page', values: { ...page, test: 'exists' } },
    `when ${SITE} is there`,
    `когда появится ${SITE}`,
  ],
  [
    { key: 'page', values: { ...page, test: 'contains', value: 'In stock' } },
    `when ${SITE} contains «In stock»`,
    `когда в ${SITE} будет «In stock»`,
  ],
  [
    { key: 'page', values: { ...page, test: 'equals', field: '/state', value: 'ready' } },
    `when /state of ${SITE} is «ready»`,
    `когда /state в ${SITE} станет «ready»`,
  ],
  [
    { key: 'page', values: { ...page, test: 'at_least', field: '/v', value: '2' } },
    `when /v of ${SITE} is 2 or more`,
    `когда /v в ${SITE} станет не меньше 2`,
  ],
  [
    { key: 'page', values: { ...page, test: 'changed', field: '/v', value: '' } },
    `when /v of ${SITE} is no longer «»`,
    `когда /v в ${SITE} перестанет быть «»`,
  ],
]

const checks = {
  repository: 'octo/hello',
  commit: COMMIT,
  total: 3,
  url: `https://github.com/octo/hello/commit/${COMMIT}`,
  did: null,
}
const gone = { key: 'status', values: { status: 410 } } as const
/** A moment is marked by the reader's words in the tests: `<…>`. */
const SINCE = '2026-12-01T09:00:00Z'

export const ENDINGS: [OutsideOutcome, string, string][] = [
  [
    { key: 'checks', values: { ...checks, result: 'passed', failed: [], failures: 0 } },
    `the checks of octo/hello@0123456 finished, all passed: ${checks.url}`,
    `проверки octo/hello@0123456 завершились, все прошли: ${checks.url}`,
  ],
  [
    { key: 'checks', values: { ...checks, result: 'failed', failed: ['build'], failures: 1 } },
    `the checks of octo/hello@0123456 finished, 1 of 3 failed: ${checks.url}`,
    `проверки octo/hello@0123456 завершились, не прошло 1 из 3: ${checks.url}`,
  ],
  [
    {
      key: 'github_ended',
      values: {
        target: 'octo/hello#7',
        how: 'merged',
        url: PULL,
        did: { key: 'asked', values: {} },
      },
    },
    `octo/hello#7 was merged: ${PULL}; the owner was asked`,
    `octo/hello#7 влит: ${PULL}; владельцу задан вопрос`,
  ],
  [
    {
      key: 'github_ended',
      values: { target: 'octo/hello#7', how: 'closed', url: PULL, did: null },
    },
    `octo/hello#7 was closed: ${PULL}`,
    `octo/hello#7: закрыто, ${PULL}`,
  ],
  [
    { key: 'github_answered', values: { target: 'octo/hello#7', by: 'ann', url: PULL, did: null } },
    `octo/hello#7 got an answer: ${PULL}`,
    `на octo/hello#7 ответили: ${PULL}`,
  ],
  [
    {
      key: 'github_missed',
      values: { target: 'octo/hello#7', how: 'closed', awaits: 'merged', url: PULL },
    },
    `octo/hello#7 was closed without being merged: ${PULL}`,
    `octo/hello#7 закрыт без слияния: ${PULL}`,
  ],
  [
    {
      key: 'github_missed',
      values: {
        target: 'octo/hello#7',
        how: 'merged',
        awaits: 'answered',
        url: PULL,
        did: { key: 'to_triage', values: {} },
      },
    },
    `octo/hello#7 was merged without an answer: ${PULL}; the task went back to triage`,
    `octo/hello#7 влит без ответа: ${PULL}; задача вернулась в разбор`,
  ],
  [
    {
      key: 'github_missed',
      values: { target: 'octo/hello#7', how: 'closed', awaits: 'answered', url: PULL },
    },
    `octo/hello#7 was closed without an answer: ${PULL}`,
    `octo/hello#7: закрыто без ответа, ${PULL}`,
  ],
  [
    { key: 'released', values: { repository: 'octo/hello', tag: 'v1.1', url: SITE, did: null } },
    `octo/hello released v1.1: ${SITE}`,
    `в octo/hello вышла версия v1.1: ${SITE}`,
  ],
  [
    {
      key: 'published',
      values: { registry: 'pypi', name: 'hello', version: '2.0', url: SITE, did: null },
    },
    `hello 2.0 is on PyPI: ${SITE}`,
    `в PyPI вышла версия hello 2.0: ${SITE}`,
  ],
  ...(
    [
      ['exists', 'the page is there', 'страница появилась'],
      ['contains', 'the page has the text waited for', 'на странице есть нужный текст'],
      ['equals', 'the page has the value waited for', 'на странице нужное значение'],
      [
        'at_least',
        'the page has reached the value waited for',
        'значение на странице достигло нужного',
      ],
      ['changed', 'the field of the page changed', 'поле страницы изменилось'],
    ] as const
  ).map(([test, en, ru]): [OutsideOutcome, string, string] => [
    { key: 'page', values: { ...page, test, did: null } },
    `${en}: ${SITE}`,
    `${ru}: ${SITE}`,
  ]),
  [
    { key: 'unreadable', values: { error: gone, since: SINCE, gone: true } },
    'it can no longer be read: it answered 410',
    'условие больше нельзя проверить: ответ 410',
  ],
  [
    {
      key: 'unreadable',
      values: { error: { key: 'timeout', values: {} }, since: SINCE, gone: false },
    },
    `it could not be read for a day, since <${SINCE}>: no answer came in time`,
    `условие не удавалось проверить сутки, с <${SINCE}>: ответ не пришёл вовремя`,
  ],
]
