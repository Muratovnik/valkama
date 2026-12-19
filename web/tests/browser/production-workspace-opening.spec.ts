import { expect } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'
import { placeCardRight } from './workspacePlacement.ts'

for (const [view, width, height, locale, colorScheme] of [
  ['kanban', 390, 844, 'ru-RU', 'dark'],
  ['list', 1280, 720, 'en-US', 'light'],
  ['kanban', 1458, 460, 'en-US', 'dark'],
  ['list', 1920, 1080, 'ru-RU', 'light'],
] as const) {
  const namePattern = view === 'kanban' ? /^MAIN-264 /u : /^MAIN-264$/u

  test.describe(`${view} at ${width}`, () => {
    test.use({ hasTouch: true, locale, colorScheme, viewport: { width, height } })

    test('opens here, moves only on command and returns to the same draft', async ({ page }) => {
      const title = (
        locale === 'ru-RU'
          ? 'Проверить возвращение к длинному названию задачи '
          : 'Check the return to a task with a long title '
      ).repeat(4)
      await installBackend(page, { card: (read) => ({ ...read, title }) })
      await page.goto(boardRoute({ view }))
      const button = page.getByRole('button', { name: namePattern })
      await button.tap()
      const card = visibleCard(page)
      await expect(card.locator('.head-reference')).toHaveText(workItem.reference)
      await expect(button).toBeHidden()
      const tabs = page
        .getByRole('tablist')
        .filter({ has: page.getByRole('tab', { name: /MAIN-264/u }) })
      await expect(tabs.getByRole('tab')).toHaveCount(2)
      const draft = card.locator('.discussion-form').getByRole('textbox')
      await draft.fill(title)
      await page.setViewportSize({ width: Math.max(width, 732), height })
      await placeCardRight(page)
      await expect(button).toBeVisible()
      await draft.focus()
      await button.press('Enter')
      await expect(draft).toBeFocused()
      await expect(page.locator('[data-workspace-card]')).toHaveCount(1)
      await expect(
        page.locator('[data-workspace-active="true"] [data-workspace-card]'),
      ).toBeVisible()
      await page.setViewportSize({ width: 731, height })
      await expect(button).toBeHidden()
      await expect(draft).toHaveValue(title)
      await page.setViewportSize({ width: 1280, height: 720 })
      await expect(button).toBeVisible()
      await expect(draft).toHaveValue(title)
    })
  })
}
