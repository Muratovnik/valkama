import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { deferred } from '../fixtures/workItem.ts'
import { installBackend } from './backend.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { CONDITIONS as CLOSE, closingSpace, conditionsGoal } from './served/closing.ts'
import { goalSpace, placedCard, CONDITIONS as SPLIT } from './served/dividing.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

async function exercise(
  dialog: Locator,
  path: string,
  locale: string,
  checkDraft: () => Promise<void>,
) {
  const page = dialog.page()
  const sent: unknown[] = []
  const refusal = deferred<void>()
  const success = deferred<void>()
  await page.route(`**/api/planning/${path}`, async (route) => {
    sent.push(route.request().postDataJSON())
    if (sent.length === 1) {
      await refusal.promise
      await route.fulfill({
        status: 409,
        json: { error: { code: 'workflow_guard', message: '[checklist] 1 open checklist step' } },
      })
      return
    }
    await success.promise
    await route.fulfill({ json: {} })
  })
  const ru = locale === 'ru-RU'
  const cancel = dialog.getByRole('button', { name: ru ? 'Отмена' : 'Cancel', exact: true })
  const waiting = ru ? 'Ожидаем подтверждения…' : 'Waiting for confirmation…'
  const submit = dialog.locator('button[type="submit"]')
  await expect(cancel).toHaveCount(2)
  async function send(count: number) {
    await submit.click()
    await expect.poll(() => sent.length).toBe(count)
    await expect(dialog.getByRole('status')).toHaveText(waiting)
    await expect(submit).toBeDisabled()
    await expect(cancel.first()).toBeDisabled()
    await expect(cancel.last()).toBeDisabled()
    for (const action of [cancel.first(), cancel.last(), submit]) {
      await action.evaluate((button) => (button as HTMLButtonElement).click())
    }
    await page.keyboard.press('Escape')
    await page.keyboard.press('Enter')
    await dialog.locator('form').evaluate((form) => (form as HTMLFormElement).requestSubmit())
    await expect(dialog).toBeVisible()
    expect(sent).toHaveLength(count)
  }
  try {
    await send(1)
    refusal.resolve()
    await expect(dialog.getByRole('alert')).toHaveText(
      ru ? 'Есть невыполненные условия.' : 'Some conditions are still open.',
    )
    await checkDraft()
    await expect(cancel.first()).toBeEnabled()
    await expect(cancel.last()).toBeEnabled()
    await send(2)
    success.resolve()
    await expect(dialog).toBeHidden()
    expect(sent).toEqual([sent[0], sent[0]])
  } finally {
    refusal.resolve()
    success.resolve()
  }
}

for (const locale of ['en-US', 'ru-RU']) {
  test.describe(locale, () => {
    test.use({ locale, reducedMotion: 'reduce' })
    for (const width of [390, 1280]) {
      test.describe(`${width}px`, () => {
        test.use({ viewport: { width, height: 900 } })

        test('putting off keeps the date and reason through a delayed refusal', async ({
          page,
        }) => {
          await installBackend(page, { space: closingSpace })
          await page.goto(CARD)
          await page.locator('.drawer .card-facts .card-state').first().click()
          await page.getByRole('option', { name: 'Later' }).click()
          const dialog = page.getByRole('dialog', { name: /^(Put off|Отложить)$/ })
          const date = dialog.locator('input[type="date"]')
          const reason = dialog.getByLabel(/Why it waits|Почему ждёт/)
          await date.fill('2099-01-02')
          await reason.fill('Wait for review')
          await exercise(dialog, 'work-item/defer', locale, async () => {
            await expect(date).toHaveValue('2099-01-02')
            await expect(reason).toHaveValue('Wait for review')
          })
        })

        test('splitting keeps the title and choice through a delayed refusal', async ({ page }) => {
          await installBackend(page, { space: goalSpace, card: placedCard })
          await page.goto(CARD)
          await page
            .locator('.drawer-frame-bar')
            .getByRole('button', { name: /^(More|Ещё)$/ })
            .click()
          await page.getByRole('menuitem', { name: /Split off a part|Отделить часть/ }).click()
          const dialog = page.getByRole('dialog', { name: /^(Split off a part|Отделить часть)$/ })
          const title = dialog.getByRole('textbox', { name: /Title|Название/ })
          const choice = dialog.getByRole('checkbox', { name: SPLIT[1].text })
          await title.fill('Test tray')
          await choice.click()
          await exercise(dialog, 'work-items', locale, async () => {
            await expect(title).toHaveValue('Test tray')
            await expect(choice).toBeChecked()
          })
        })

        test('confirming close keeps the tick through a delayed refusal', async ({ page }) => {
          await installBackend(page, { space: closingSpace, card: conditionsGoal })
          await page.goto(CARD)
          await page.locator('[data-closing="confirm"]').click()
          const dialog = page.getByRole('dialog', {
            name: /^(Confirm close|Подтвердить закрытие)$/,
          })
          const choice = dialog.getByRole('checkbox', { name: CLOSE[1].text })
          await choice.click()
          await exercise(dialog, 'work-item/apply', locale, async () => {
            await expect(choice).toBeChecked()
          })
        })
      })
    }
  })
}
