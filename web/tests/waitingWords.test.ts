/**
 * The guard that keeps one way of waiting (`scripts/ui-system/waiting-words.mjs`): the oracle is
 * the design rule that a wait is an outline drawn by `shared/ui/wait` with the one word it says,
 * and that a wait once shown stays long enough to be seen.
 */
import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanWaitingWords } from '../scripts/ui-system/waiting-words.mjs'

const NONE = new Map<string, string>()
const found = (file: string, source: string, registered = NONE) =>
  scanWaitingWords([{ file, source }], registered)

const place = (attributes: string) =>
  found('widgets/panel/Panel.vue', `<WaitPlace\n  ${attributes}\n/>`).length

test('only the shared wait reads the waiting word', () => {
  const source = "const word = t('platform.states.loading')"
  assert.equal(found('widgets/panel/Panel.vue', source).length, 1)
  assert.deepEqual(found('shared/ui/wait/WaitBlock.vue', source), [])
  assert.deepEqual(found('widgets/panel/Panel.vue', "// 'platform.states.loading' is its\n"), [])
})

test('no message begins as a waiting sentence of its own, in either language', () => {
  for (const words of ['Загрузка истории…', 'Читаем файлы', 'Ищем задачи…', 'Loading history'])
    assert.equal(found('widgets/panel/i18n/ru.ts', `read: '${words}',`).length, 1, words)
  for (const words of ['Загружено 3 из 5', 'Ищет по названию', 'Uploading'])
    assert.deepEqual(found('widgets/panel/i18n/ru.ts', `read: '${words}',`), [], words)
})

test('a place holds its wait itself instead of being taken away with it', () => {
  assert.equal(place('v-if="reading"\n  form="rows"\n  waiting'), 1)
  assert.equal(place('waiting\n  announced'), 1)
  assert.equal(place(':waiting="reading"\n  form="rows"'), 0)
})

test('a registered file passes, and one that no longer waits by itself is refused', () => {
  const registered = new Map([['widgets/panel/Panel.vue', 'a reason']])
  const own = "t('platform.states.loading')"
  assert.deepEqual(found('widgets/panel/Panel.vue', own, registered), [])
  assert.equal(found('widgets/panel/Panel.vue', 't("other")', registered).length, 1)
})
