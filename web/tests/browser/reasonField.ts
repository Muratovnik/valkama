import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/**
 * A write pressed without its reason: the words stand under the empty field, the caret is back in
 * it, and the field is described by them, so a reader hears what is asked as focus lands.
 */
export async function expectMissedReason(strip: Locator, words: string) {
  const field = strip.getByRole('textbox')
  await expect(field).toBeFocused()
  await expect(field).toHaveAccessibleDescription(words)
  await expect(strip.locator('.field-error')).toBeVisible()
  await expect(strip.locator('.field-error')).toHaveText(words)
}
