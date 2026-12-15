import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute, centre } from './boardPage.ts'
import { LONG_TITLE, whole } from './cutFieldPage.ts'
import { quietPoint } from './hintFramesPage.ts'
import { blockedWorkItem, planningReadModel, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const timing = { state_since: '2026-03-08T11:00:00Z', last_activity_at: '2026-04-04T10:17:00Z' }

async function openWork(page: Page, view: string) {
  await installBackend(page, {
    space: (model) => ({
      ...model,
      work_items: planningReadModel.work_items.map((item) =>
        item.reference === workItemRef.reference
          ? { ...item, title: LONG_TITLE, timing }
          : { ...item, timing: { ...timing, last_activity_at: '2026-03-08T11:00:00Z' } },
      ),
    }),
  })
  await page.goto(boardRoute({ view, sort: 'waiting' }))
  const row = page.getByRole('row').filter({
    has: page.getByRole('button', { name: workItemRef.reference, exact: true }),
  })
  const age =
    view === 'list'
      ? row.locator(`time[datetime="${timing.state_since}"]`)
      : page.locator(`time[datetime="${timing.last_activity_at}"]`)
  await expect(age).toHaveCount(1)
  await age.scrollIntoViewIfNeeded()
  return centre(age)
}

async function tabToTime(page: Page, time: Locator) {
  for (let step = 0; step < 20; step++) {
    await page.keyboard.press('Tab')
    if (await time.evaluate((element) => document.activeElement?.contains(element))) return
  }
  throw new Error('Tab did not reach the activity time')
}

const cardTime = (page: Page) =>
  visibleCard(page).locator(`time[datetime="${timing.last_activity_at}"]`)

for (const { locale, name, date } of [
  { locale: 'ru-RU', name: /Последнее событие/, date: /04 апр\. 2026.*10:17/ },
  { locale: 'en-US', name: /Last activity/, date: /Apr 04, 2026.*10:17 AM/ },
])
  test.describe(locale, () => {
    test.use({ locale, timezoneId: 'UTC' })

    test('the board opens the card where pointing or tabbing to the age shows the local date', async ({
      page,
    }) => {
      const { x, y } = await openWork(page, 'kanban')
      await page.mouse.click(x, y)
      const time = cardTime(page)
      await time.hover()
      const hint = page.getByRole('tooltip').filter({ hasText: date })
      await expect(hint).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(hint).toBeHidden()
      await page.mouse.move(0, 0)
      await tabToTime(page, time)
      await expect(hint).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(hint).toBeHidden()
      await expect(page.getByRole('button', { name })).toBeFocused()
    })

    test('one Tab stop per column and each arrow shows the date of the focused tile', async ({
      page,
    }) => {
      await openWork(page, 'kanban')
      const tile = (reference: string) =>
        page.getByRole('button', { name: new RegExp(`^${reference} `) })
      const first = tile(workItemRef.reference)
      const next = tile(blockedWorkItem.reference)
      const detail = page.locator('[data-hint-surface], [data-hint-details]')
      await first.focus()
      await page.keyboard.press('Tab')
      const tiles = page.locator('li[data-reference]')
      await expect(tiles).toHaveCount(2)
      await expect(tiles.locator('[tabindex="0"]')).toHaveCount(1)
      await page.keyboard.press('Shift+Tab')
      await expect(first).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(next).toBeFocused()
      await expect(detail.filter({ hasText: /11:00/ })).toBeVisible()
      await page.keyboard.press('ArrowUp')
      await expect(first).toBeFocused()
      await expect(detail.filter({ hasText: date })).toBeVisible()
      await expect(whole(page)).toHaveText(LONG_TITLE)
      await page.keyboard.press('Enter')
      await expect(cardTime(page)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(cardTime(page)).toBeHidden()
      await expect(first).toBeFocused()
    })

    test('the board date can be read under the pointer', async ({ page }) => {
      const { x, y } = await openWork(page, 'kanban')
      await page.getByText(LONG_TITLE, { exact: true }).hover()
      await expect(whole(page)).toHaveText(LONG_TITLE)
      await page.keyboard.press('Escape')
      await expect(whole(page)).toBeHidden()
      await page.mouse.move(x, y)
      await expect(page.getByRole('tooltip').filter({ hasText: date })).toBeVisible()
      await page.mouse.click(x, y)
      await expect(cardTime(page)).toBeVisible()
    })

    test('the list exposes the date on hover and when moving between rows', async ({ page }) => {
      const { x, y } = await openWork(page, 'list')
      const detail = page
        .locator('[data-hint-surface], [data-hint-details]')
        .filter({ hasText: date })
      await page.mouse.move(x, y)
      await expect(detail).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(detail).toBeHidden()
      await page.mouse.move(0, 0)
      await page.getByRole('button', { name: blockedWorkItem.reference, exact: true }).focus()
      await page.keyboard.press('ArrowUp')
      await expect(
        page.getByRole('button', { name: workItemRef.reference, exact: true }),
      ).toBeFocused()
      await expect(detail).toBeVisible()
    })

    test.describe('phone', () => {
      test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

      test('tapping a tile date opens the card', async ({ page }) => {
        const { x, y } = await openWork(page, 'kanban')
        await page.touchscreen.tap(x, y)
        await expect(cardTime(page)).toBeVisible()
      })

      test('a tap on the list opens the card, where the date stays until dismissed', async ({
        page,
      }) => {
        const { x, y } = await openWork(page, 'list')
        await page.touchscreen.tap(x, y)
        const age = page.getByRole('button', { name })
        await cardTime(page).tap()
        const detail = page.getByRole('tooltip').filter({ hasText: date })
        await expect(detail).toBeInViewport({ ratio: 1 })
        await expect(age).toHaveAccessibleDescription(date)
        await expect(age).toHaveAttribute('aria-expanded', 'true')
        await page.keyboard.press('Escape')
        await expect(detail).toBeHidden()
        await expect(age).toBeFocused()
        await age.tap()
        await expect(detail).toBeVisible()
        const outside = await quietPoint(visibleCard(page))
        await page.touchscreen.tap(outside.x, outside.y)
        await expect(detail).toBeHidden()
        await expect(age).toHaveAttribute('aria-expanded', 'false')
      })
    })
  })
