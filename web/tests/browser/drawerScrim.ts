import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { NARROW_FRAME, pageAt, serve as serveAnalytics } from './analyticsPage.ts'
import { WORLD } from './analyticsPanelUsage.ts'
import { drawLined } from './drawnViews.ts'

export const scrim = (page: Page) => page.locator('[data-overlay-scrim]')
export const xOf = (target: Locator) => target.evaluate((node) => node.getBoundingClientRect().x)

/** The Analytics drawer leaves a strip of scrim between it and the navigation rail. */
export async function clickDrawerScrim(page: Page) {
  const backdrop = scrim(page)
  const position = await backdrop.evaluate((node) => {
    const rail = document.querySelector('[data-navigation]')
    const drawer = document.querySelector('[role="dialog"]')
    if (!rail || !drawer) throw new Error('Expected the navigation rail and drawer')
    const bounds = node.getBoundingClientRect()
    const left = Math.max(bounds.left, rail.getBoundingClientRect().right)
    const right = Math.min(bounds.right, drawer.getBoundingClientRect().left)
    const x = (left + right) / 2
    const y = (bounds.top + bounds.bottom) / 2
    if (left >= right || document.elementFromPoint(x, y) !== node)
      throw new Error('Expected a clickable scrim between the rail and drawer')
    return { x: x - bounds.left, y: y - bounds.top }
  })
  await backdrop.click({ position })
}

// The shared drawer still animates over an Analytics report. A workspace card has no scrim.
export async function openDetail(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await serveAnalytics(page, WORLD)
  await page.goto(pageAt({ by: 'model', ...(width < NARROW_FRAME ? { open: 'section' } : {}) }))
  const bars = page.locator('.spending-bars')
  await drawLined(bars)
  await bars.getByRole('button', { name: 'Details of model-b' }).evaluate((node) => {
    node.dataset.detailOpener = ''
  })
  const opener = page.locator('[data-detail-opener]')
  await opener.click()
  await page.getByRole('dialog', { name: 'Details: model-b' }).evaluate((node) => {
    node.dataset.detailSurface = ''
  })
  const drawer = page.locator('[data-detail-surface]')
  await expect(drawer).toHaveAccessibleName('Details: model-b')
  await expect(drawer.locator('[data-detail="value"]')).toBeVisible()
  await expect(scrim(page)).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--duration-surface', '0.6s')
  })
  return { drawer, opener, openX: await xOf(drawer) }
}

/** Where the surface stood and how far the scrim had faded, on each frame `act` took. */
export async function framesOfLeaving(page: Page, drawer: Locator, act: () => Promise<unknown>) {
  const sampler = await page.evaluateHandle(() => {
    const frames: { held: boolean; scrim: number; x: number }[] = []
    let running = true
    const sample = () => {
      if (!running) return
      const surface = document.querySelector('[data-detail-surface]')
      const scrim = document.querySelector('[data-overlay-scrim]')
      if (surface && scrim)
        frames.push({
          held: surface.querySelector('[data-detail="value"]') !== null,
          x: surface.getBoundingClientRect().x,
          scrim: Number(getComputedStyle(scrim).opacity),
        })
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    return {
      stop: () => {
        running = false
        return frames
      },
    }
  })
  await act()
  await expect(drawer).toHaveCount(0)
  return sampler.evaluate((running) => running.stop())
}
