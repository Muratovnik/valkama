/** Refresh always names its icon. A clipped table heading still reveals its whole label. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { NOW, openReport, serve } from './analyticsPage.ts'
import { test } from './test.ts'

interface Box {
  bottom: number
  left: number
  right: number
  top: number
}

const boxOf = (locator: Locator): Promise<Box> =>
  locator.evaluate((node) => {
    const { bottom, left, right, top } = node.getBoundingClientRect()
    return { bottom, left, right, top }
  })

/** Whether two boxes share more than the pixel a border meets on. */
const overlaps = (one: Box, other: Box) =>
  Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1 &&
  Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 1

/** Rests the pointer on `on`, from a corner of the window, until a hint would have shown. */
async function rest(page: Page, on: Locator) {
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  await page.mouse.move(viewport.width - 2, viewport.height - 2)
  await page.clock.runFor(1000)
  await on.hover()
  await page.clock.runFor(1000)
}

async function openAt(page: Page, width: number) {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'en'))
  // The hint's delay runs on this clock, so a test can say that no hint came after it.
  await page.clock.install({ time: NOW })
  await serve(page)
  await openReport(page, width)
}

for (const width of [390, 1440]) {
  test(`at ${width}px, Refresh names its icon under the button`, async ({ page }) => {
    await openAt(page, width)
    const button = page.getByRole('button', { name: 'Refresh', exact: true })
    await expect(button).toHaveText('')
    await rest(page, button)
    await expect(page.locator('.whole-text')).toHaveCount(0)
    const hint = page.getByRole('tooltip')
    await expect(hint).toHaveText('Refresh')
    const [own, shown] = await Promise.all([boxOf(button), boxOf(hint)])
    expect(overlaps(own, shown)).toBe(false)
    expect(shown.top).toBeGreaterThanOrEqual(own.bottom)
  })
}

test('a table heading that sorts its column says its whole name while it cuts it', async ({
  page,
}) => {
  await openAt(page, 1440)
  const headings = page.locator('.spending-table .table-sort')
  await expect(headings.first()).toBeVisible()
  const named = await headings.evaluateAll((all: HTMLElement[]) =>
    all.map((heading) => ({
      kind: heading.dataset.tooltipKind,
      said: heading.dataset.tooltip,
      text: heading.textContent?.trim() ?? '',
    })),
  )
  expect(named.length).toBeGreaterThan(1)
  for (const { kind, said, text } of named) {
    expect(kind, text).toBe('clipped')
    expect(said, text).toBe(text)
  }
})
