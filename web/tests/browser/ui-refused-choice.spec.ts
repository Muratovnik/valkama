/**
 * A choice that cannot be made now stays in the keys' reach and refuses (`ChoiceSelect`, DESIGN.md
 * «Choice controls»): Tab stops on a disabled bare button and its hint names the value it hides,
 * while its keys and a press open nothing; the arrows stop on an option the list refuses and its
 * hint says why, while Enter and a press there choose nothing and leave the list open. Disabled
 * outright, the button took no focus and the arrows passed the option by.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { pressWhereItStands } from './stuckPress.ts'
import { test } from './test.ts'

async function openSurface(page: Page) {
  await page.goto('/tests/browser/harness.html?lang=en&surface=refused-choice')
  const before = page.getByRole('button', { name: 'Before' })
  await expect(before).toBeVisible()
  return {
    before,
    bare: page.locator('[data-choice="bare"] [role="combobox"]'),
    state: page.locator('[data-choice="state"] [role="combobox"]'),
    chosen: page.locator('[data-chosen]'),
    hint: page.locator('.tooltip-hint'),
    list: page.getByRole('listbox'),
  }
}

test('Tab stops on a disabled bare choice, its hint names its value, and nothing opens it', async ({
  page,
}) => {
  const { before, bare, chosen, hint, list } = await openSurface(page)
  await before.focus()
  await page.keyboard.press('Tab')
  await expect(bare).toBeFocused()
  await expect(bare).toHaveAttribute('aria-disabled', 'true')
  await expect(hint).toHaveText('Done')
  // Drawn as disabled, as before: the one look of a control that refuses.
  expect(await bare.evaluate((node) => getComputedStyle(node).opacity)).toBe('0.55')
  for (const key of ['Enter', ' ', 'ArrowDown', 'o']) {
    await page.keyboard.press(key)
    await expect(list, `${key}: no list`).toHaveCount(0)
  }
  // Playwright's click waits for an `aria-disabled` element to be enabled; the press is the user's.
  await pressWhereItStands(page, bare)
  await expect(list, 'a press: no list').toHaveCount(0)
  await expect(chosen).toHaveText('done open')
  // The present control: the next choice, which can be made, opens on Enter.
  await before.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(list).toBeVisible()
})

test('the arrows stop on a refused option, its hint says why, and Enter there chooses nothing', async ({
  page,
}) => {
  const { state, chosen, hint, list } = await openSurface(page)
  await state.focus()
  await page.keyboard.press('Enter')
  await expect(list).toBeVisible()
  const options = list.getByRole('option')
  await expect(options).toHaveCount(3)
  await expect(options.nth(0)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const review = options.nth(1)
  await expect(review, 'the arrows reach the refused option').toBeFocused()
  await expect(review).toHaveAttribute('aria-disabled', 'true')
  await expect(hint).toHaveText('Needs a reviewer first')
  await page.keyboard.press('Enter')
  await expect(list, 'Enter there: the list stays').toBeVisible()
  await pressWhereItStands(page, review)
  await expect(list, 'a press there: the list stays').toBeVisible()
  await expect(chosen).toHaveText('done open')
  // The present control: the option after it is chosen by Enter.
  await page.keyboard.press('ArrowDown')
  await expect(options.nth(2)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list).toHaveCount(0)
  await expect(chosen).toHaveText('done done')
})
