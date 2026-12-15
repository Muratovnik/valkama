import { expect } from '@playwright/test'

import { openBroadField, settledCamera } from './graphFieldCamera.ts'
import { boxOf } from './hintFramesPage.ts'
import { test } from './test.ts'

test('Open and All keep the last looked-at graph target in place', async ({ page }) => {
  await openBroadField(page, 1440)
  const field = page.locator('.graph-flow')
  const id = await field.evaluate((canvas) => {
    const field = canvas.getBoundingClientRect()
    const targets = [...canvas.querySelectorAll<HTMLElement>('[data-walk-target]')]
    const shown = targets
      .map((item) => ({ box: item.getBoundingClientRect(), id: item.dataset.walkTarget }))
      .filter(
        ({ box, id }) =>
          Boolean(id) &&
          !id?.endsWith(':fold') &&
          box.width > 0 &&
          box.height > 0 &&
          box.left >= field.left &&
          box.top >= field.top &&
          box.right <= field.right &&
          box.bottom <= field.bottom,
      )
    const nearest = ({ box }: (typeof shown)[number]) =>
      Math.hypot(
        box.left + box.width / 2 - field.left - field.width / 2,
        box.top + box.height / 2 - field.top - field.height / 2,
      )
    shown.sort((a, b) => nearest(a) - nearest(b))
    return shown[0]?.id ?? ''
  })
  expect(id).not.toBe('')
  const target = field.locator(`[data-walk-target="${id}"]`)
  await target.hover()
  const before = await boxOf(target)
  const camera = await settledCamera(page)

  for (const name of ['All', 'Open']) {
    await page
      .locator('.graph-filter')
      .getByRole('radio', { name: new RegExp(`^${name}\\b`, 'u') })
      .click()
    await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy', 'true')
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    await expect
      .poll(async () => {
        const after = await boxOf(target)
        return Math.hypot(after.left - before.left, after.top - before.top)
      })
      .toBeLessThan(3)
    const settled = await settledCamera(page)
    expect(settled.zoom).toBe(camera.zoom)
  }
})
