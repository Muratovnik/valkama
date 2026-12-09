/**
 * Options that carry Valkama writes: each option says under its words what choosing it does,
 * as the server composed it from the action, and once answered the chosen option says how
 * each write ended and why one was not made. Such a question is answered once: the server
 * refuses to decline it or change the answer, so neither is offered.
 */
import { expect } from '@playwright/test'

import type { InputRequestField } from '@/shared/api/inputRequestModel.ts'
import type { OptionAction } from '@/shared/api/optionActionModel.ts'

import { answerMark, asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'

const docs = { reference: 'MAIN-7', title: 'Docs of the old route' }
const route = { reference: 'MAIN-8', title: 'Export of the old route' }
const summary = { done: 'The route is gone.', next: 'Nothing.' }

const close: OptionAction = {
  do: 'close',
  item: docs.reference,
  state: 'cancelled',
  summary,
  seen: { state: 'ready' },
  line: { key: 'close', values: { ...docs, state: 'cancelled', summary } },
  text: 'Close MAIN-7 «Docs of the old route» in cancelled, with the summary: The route is gone.',
}
const tick: OptionAction = {
  do: 'tick',
  item: route.reference,
  step: '11111111-1111-4111-8111-111111111111',
  seen: { state: 'ready', step_text: 'The route answers 410' },
  line: { key: 'tick', values: { ...route, step: 'The route answers 410' } },
  text: 'Tick «The route answers 410» on MAIN-8 «Export of the old route»',
}
const block: OptionAction = {
  do: 'transition',
  item: route.reference,
  state: 'blocked',
  reason: 'Waits for the vendor.',
  seen: { state: 'ready' },
  line: {
    key: 'transition',
    values: { ...route, state: 'blocked', reason: 'Waits for the vendor.' },
  },
  text: 'Move MAIN-8 «Export of the old route» to blocked: Waits for the vendor.',
}
const carrying: InputRequestField = {
  id: 'route',
  label: 'Route',
  type: 'choice',
  required: true,
  options: [
    { id: 'drop', label: 'Drop it', actions: [close, tick] },
    { id: 'keep', label: 'Keep it', actions: [block] },
  ],
}
const CLOSE_LINE =
  'Close MAIN-7 «Docs of the old route» as Cancelled, with the summary: The route is gone.'
const TICK_LINE = 'Tick «The route answers 410» on MAIN-8 «Export of the old route»'
const BLOCK_LINE = 'Move MAIN-8 «Export of the old route» to Blocked: Waits for the vendor.'
const TICKED = 'the step of MAIN-8 was ticked since'

test('each option says what choosing it does, and the question offers no way to decline it', async ({
  page,
}) => {
  const { drawer, card } = await openQuestion(page, [asked({ fields: [carrying] })])
  await answerMark(drawer).click()
  const drop = card.locator('.request-option').filter({ hasText: 'Drop it' })
  const keep = card.locator('.request-option').filter({ hasText: 'Keep it' })
  await expect(drop.locator('[data-option-action]')).toHaveText([CLOSE_LINE, TICK_LINE])
  await expect(keep.locator('[data-option-action]')).toHaveText([BLOCK_LINE])
  await expect(drop).toContainText('What choosing it does')
  // Nothing is carried out yet, so no line says how it ended.
  await expect(card.locator('[data-option-action][data-outcome]')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: "Don't answer", exact: true })).toHaveCount(0)
})

test('a question without writes on its options still offers Don’t answer', async ({ page }) => {
  const { drawer, card } = await openQuestion(page, [asked()])
  await answerMark(drawer).click()
  await expect(card.locator('[data-option-action]')).toHaveCount(0)
  await expect(card.getByRole('button', { name: "Don't answer", exact: true })).toHaveCount(1)
})

test('the chosen option says how each write ended and why one was not made', async ({ page }) => {
  const { card } = await openQuestion(page, [
    asked({
      fields: [carrying],
      status: 'answered',
      answers: { route: 'drop' },
      answered_by: 'user',
      by_person: true,
      resolved_at: '2026-10-24T12:00:00Z',
      option_results: {
        route: [
          { outcome: 'carried_out', why: null },
          { outcome: 'inapplicable', why: TICKED },
        ],
      },
    }),
  ])
  const chosen = card.locator('.request-option.is-chosen')
  await expect(chosen).toHaveCount(1)
  const lines = chosen.locator('[data-option-action]')
  await expect(lines).toHaveCount(2)
  await expect(lines.nth(0)).toHaveAttribute('data-outcome', 'carried_out')
  await expect(lines.nth(0)).toContainText(CLOSE_LINE)
  await expect(lines.nth(0).locator('[data-option-ended]')).toHaveText('Done')
  await expect(lines.nth(1)).toHaveAttribute('data-outcome', 'inapplicable')
  await expect(lines.nth(1)).toContainText(TICK_LINE)
  await expect(lines.nth(1).locator('[data-option-ended]')).toHaveText(
    `Not done: no longer applies — ${TICKED}`,
  )
  // The option passed over still says what it would have done, and how it ended it does not.
  const other = card.locator('.request-option').filter({ hasText: 'Keep it' })
  await expect(other.locator('[data-option-action]')).toHaveText([BLOCK_LINE])
  await expect(other.locator('[data-option-action][data-outcome]')).toHaveCount(0)
  // An answer to an ordinary question offers it (`production-question-answer.spec.ts`).
  await expect(card.getByRole('button', { name: 'Change answer', exact: true })).toHaveCount(0)
})
