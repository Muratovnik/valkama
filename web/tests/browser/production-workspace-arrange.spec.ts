import { expect } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute, shot } from './boardPage.ts'
import { workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

for (const ru of [false, true]) {
  test.describe(ru ? 'Russian' : 'English', () => {
    test.use({ locale: ru ? 'ru-RU' : 'en-US', hasTouch: true })

    test('a pane closes only after confirmation and the other keeps its tabs', async ({
      page,
    }, info) => {
      await installBackend(page)
      await page.setViewportSize({ width: 1458, height: 850 })
      await page.goto(boardRoute())
      await page.locator(`[data-board-tile="${workItem.reference}"] .tile-open`).click()
      const draft = visibleCard(page).locator('.discussion-form').getByRole('textbox')
      await draft.fill('Keep this comment')
      const headers = page.locator('[data-workspace-tabs]')
      const card = headers.getByRole('tab', { name: /MAIN-264/u })
      const arrange = ru ? 'Расположить выбранную вкладку' : 'Arrange the selected tab'
      const place = ru ? 'Разместить справа' : 'Place on the right'
      await expect(headers).toHaveCount(2)
      const board = headers.first().getByRole('tab')
      await board.click()
      await expect(board.locator('[aria-current=true]')).toHaveCSS('font-weight', '700')
      await card.press('Enter')
      await expect(card.locator('[aria-current=true]')).toHaveCSS('font-weight', '700')
      await headers.last().getByRole('button', { name: arrange }).press('Enter')
      await page
        .getByRole('menuitem', { name: ru ? /^В группу 1/u : /^Move to group 1/u })
        .press('Enter')
      await expect(headers).toHaveCount(1)
      await expect(card).toBeFocused()
      await expect(draft).toHaveValue('Keep this comment')
      await headers.getByRole('button', { name: arrange }).tap()
      await page.getByRole('menuitem', { name: place }).tap()
      await expect(headers).toHaveCount(2)
      for (const [width, height] of [
        [1280, 720],
        [1920, 1080],
        [390, 844],
        [1280, 420],
      ] as const) {
        await page.emulateMedia({
          colorScheme: width === 1280 ? 'light' : 'dark',
          forcedColors: height === 720 || height === 1080 ? 'active' : 'none',
        })
        await page.setViewportSize({ width, height })
        await expect(headers).toHaveCount(width === 390 ? 1 : 2)
        await expect(card).toBeInViewport()
        if (height === 720 || height === 1080) {
          await expect(card.locator('[aria-current=true]')).toHaveCSS(
            'text-decoration-line',
            'underline',
          )
          await expect(board.locator('[data-workspace-tab]')).toHaveCSS(
            'text-decoration-line',
            'none',
          )
        }
        await expect(draft).toHaveValue('Keep this comment')
        await page.screenshot(shot(info, `arrange-${ru ? 'ru' : 'en'}-${width}-${height}.png`))
      }
      await card.press('Delete')
      await page
        .getByRole('button', { name: ru ? 'Вернуться к правке' : 'Keep editing', exact: true })
        .click()
      await expect(headers).toHaveCount(2)
      await expect(draft).toHaveValue('Keep this comment')
      await card.press('Delete')
      await page.getByRole('button', { name: ru ? 'Не сохранять' : 'Discard', exact: true }).click()
      await expect(headers).toHaveCount(1)
      await expect(board).toHaveAttribute('aria-selected', 'true')
      await expect(headers.getByRole('tab')).toHaveCount(1)
    })
  })
}
