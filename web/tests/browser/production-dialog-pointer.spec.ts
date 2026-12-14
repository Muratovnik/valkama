import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { asked } from './questionBackend.ts'
import { openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

/** Reopen the loaded list and hit-test before the browser paints the first frame. */
async function firstHit(rail: Locator) {
  return rail.evaluate(
    (button: HTMLElement) =>
      new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          const dialog = document.querySelector('[role="dialog"]')
          const choice = dialog?.querySelector<HTMLInputElement>('input[type="radio"]')
          const label = choice?.labels?.[0]
          if (!dialog || !label) return
          observer.disconnect()
          const { x, y, width, height } = label.getBoundingClientRect()
          const hit = document.elementFromPoint(x + width / 2, y + height / 2)
          resolve({
            opacity: getComputedStyle(dialog).opacity,
            guarded: hit?.hasAttribute('data-overlay-guard'),
          })
        })
        observer.observe(document.body, { childList: true, subtree: true })
        button.click()
      }),
  )
}

test('a press over an unseen choice reaches neither the choice nor the scrim or page', async ({
  page,
}) => {
  const { dialog } = await openKinds(page, [asked()], 1280, { nativeClock: true })
  const choice = dialog.getByRole('radio', { name: 'Keep the comments', exact: true })
  await expect(choice).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const rail = page.getByRole('button', { name: /^Needs my answer/u })
  expect(await firstHit(rail)).toEqual({ opacity: '0', guarded: true })
  await expect(dialog).toHaveCSS('opacity', '1')
  await expect(choice).not.toBeChecked()
  await dialog.getByText('Keep the comments', { exact: true }).click()
  await expect(choice).toBeChecked()
})
