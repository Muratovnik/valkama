import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openCard } from './editorPage.ts'
import { test } from './test.ts'

/** Reopens the loaded finder and hit-tests its field before the browser paints the first frame. */
const firstHit = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          const dialog = document.querySelector('[role="dialog"]')
          const field = dialog?.querySelector('input')
          if (!dialog || !field) return
          observer.disconnect()
          const { x, y, width, height } = field.getBoundingClientRect()
          const hit = document.elementFromPoint(x + width / 2, y + height / 2)
          resolve({
            opacity: getComputedStyle(dialog).opacity,
            guarded: hit?.hasAttribute('data-overlay-guard'),
          })
        })
        observer.observe(document.body, { childList: true, subtree: true })
        window.dispatchEvent(
          new KeyboardEvent('keydown', { code: 'KeyK', ctrlKey: true, cancelable: true }),
        )
      }),
  )

test('a press over an unseen field of a dialog reaches neither it nor the scrim or page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const { drawer } = await openCard(page)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await page.keyboard.press('Control+KeyK')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('input').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await firstHit(page)).toEqual({ opacity: '0', guarded: true })
  await expect(dialog).toHaveCSS('opacity', '1')
  await expect(dialog.locator('input').first()).toBeEnabled()
})
