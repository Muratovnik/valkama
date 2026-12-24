import assert from 'node:assert/strict'

import { test } from 'vitest'

import { writeRefusal } from '@/features/input-requests/utils/writeRefusal.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

const { t } = createAppI18n('ru').global
const said = (error: Parameters<typeof writeRefusal>[0], answer: string | null) =>
  writeRefusal(error, { answer, kept: false }, (key) => t(key))

test('a refused answer to a question is said in the reader’s language', () => {
  const unconfirmed = 'Ответ не подтверждён. Проверьте статус запроса.'
  // The service's own words stand beside the sentence, never in it.
  assert.deepEqual(said('mutationError', 'the field names no option'), {
    text: unconfirmed,
    answer: 'the field names no option',
  })
  // A reason the catalogue words needs no English under it.
  assert.equal(
    said('mutationError', '[checklist] open checklist step(s) remain'),
    `${unconfirmed} Есть невыполненные условия.`,
  )
  assert.equal(
    said('taskClosed', '[item_closed] the work item is closed'),
    'Задача закрыта, ответ остаётся прежним.',
  )
  assert.equal(said('mutationError', null), unconfirmed)
  assert.equal(said('', 'the field names no option'), '')
})
