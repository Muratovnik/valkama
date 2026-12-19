import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

export async function placeCardRight(page: Page) {
  await expect(page.locator('[data-workspace-card]:visible')).toBeVisible()
  await page
    .getByRole('button', { name: /^(Arrange the selected tab|Расположить выбранную вкладку)$/u })
    .press('Enter')
  await page
    .getByRole('menuitem', { name: /^(Place on the right|Разместить справа)$/u })
    .press('Enter')
  await expect(page.locator('[data-workspace-side="right"] [data-workspace-card]')).toBeVisible()
}

export async function pairOnWideScreen(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 732) await placeCardRight(page)
}
