import { expect } from '@playwright/test'

import { aCardAsking, LINK, linkTo } from './documentBackend.ts'
import { WINDOW } from './documentBeside.ts'
import { test } from './test.ts'
import { paneCommand } from './workspacePage.ts'

const WORDS = {
  'en-US': {
    name: 'Document: The migration plan',
    purpose: 'Left pane width, 50%',
    join: 'Show one pane',
    left: 'Left pane',
  },
  'ru-RU': {
    name: 'Документ: The migration plan',
    purpose: 'Ширина левой панели, 50%',
    join: 'Показать одну панель',
    left: 'Левая панель',
  },
} as const

for (const [locale, words] of Object.entries(WORDS))
  test.describe(`in ${locale}`, () => {
    test.use({ locale })

    test('the tab identifies the left pane and stays available after joining', async ({ page }) => {
      await page.setViewportSize(WINDOW)
      const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
      await linkTo(drawer, LINK).click()
      const reader = page.getByRole('region', { name: words.name })
      await expect(reader).toBeVisible()
      const tab = page.getByRole('tab', { name: /docs\/plan\.md/u })
      await expect(tab).toHaveAccessibleName(`${words.left} docs/plan.md`)
      const edge = page.getByRole('separator', { name: words.purpose })
      await expect(edge).toBeVisible()
      const width = Number(await edge.getAttribute('aria-valuenow'))
      expect(width).toBeGreaterThan(360)
      await edge.press('ArrowRight')
      const grip = page.locator('.workspace-grip')
      await expect(grip).toHaveAttribute('aria-valuenow', String(width + 16))
      await grip.press('ArrowLeft')
      await expect(edge).toHaveAttribute('aria-valuenow', String(width))

      await paneCommand(page, words.join, (item) => item.press('Enter'))
      await expect(grip).toHaveCount(0)
      await expect(drawer).toBeVisible()
      await expect(reader).toBeHidden()
      await expect(tab).toHaveAccessibleName('docs/plan.md')
      await tab.press('Enter')
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(reader).toBeVisible()
      await expect(drawer).toBeHidden()
    })
  })
