import { expect } from '@playwright/test'

import { boardRoute } from './boardPage.ts'
import { serve } from './columnFoldFixture.ts'
import { test } from './test.ts'

for (const width of [390, 1280])
  for (const [query, count] of [
    ['MAIN-610', 1],
    ['blocker', 2],
  ] as const)
    test(`the action reveals the first of ${count} cards without pulling a swipe back at ${width}`, async ({
      page,
    }) => {
      await serve(page, 'en', width)
      await page.goto(boardRoute())
      const board = page.locator('[data-board-columns]')
      const tiles = board.locator('[data-board-tile]')
      const field = page.getByRole('combobox', { name: 'Filter work' })
      const reveal = page.getByRole('button', { name: 'Go to card', exact: true })
      await expect(board.locator('[data-board-tile="MAIN-601"]')).toBeInViewport()
      await field.fill(query)
      await field.press('Escape')
      await expect(tiles).toHaveCount(count)
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(tiles.first()).not.toBeInViewport()
      await expect(reveal).toHaveText('Go to card')
      await expect(reveal).toHaveAccessibleDescription('Go to the first card on the board')
      await reveal.click()
      await expect(tiles.first()).toBeInViewport({ ratio: 0.98 })
      const opener = tiles.first().getByRole('button', { name: /MAIN-6(09|10) /u })
      await expect(opener).toBeFocused()
      await board.evaluate((node) => {
        node.scrollLeft = 0
      })
      await field.fill('missing title')
      await expect(reveal).toHaveCount(0)
      await field.fill(query)
      await field.press('Escape')
      await expect(tiles).toHaveCount(count)
      await expect(tiles.first()).not.toBeInViewport()
      await reveal.press('Enter')
      await expect(opener).toBeFocused()
      await expect(tiles.first()).toBeInViewport({ ratio: 0.98 })
      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      await expect(field).toHaveValue('')
      await expect(board.locator('[data-board-tile="MAIN-601"]')).toBeAttached()
    })
