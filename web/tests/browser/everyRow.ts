import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/** Draws every row of a long table, which begins with its first ones and offers the rest. */
export async function drawEveryRow(table: Locator, rows: Locator, total: number) {
  await table.locator('.show-all-rows').click()
  await expect(rows).toHaveCount(total)
}
