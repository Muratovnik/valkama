/**
 * A page that scrolls shows the keyboard's ring whole at its edges (WCAG 2.4.11): the browser
 * brings a focused control only just into view, so with no room kept for the ring (`base.css`,
 * `--size-focus-margin`) the edge cut 3.8 to 4.5px of it on a switch in Settings, a sort in
 * Volumes and «Download CSV» in Analytics. Each page is walked by Tab from its start, and every
 * control that takes the ring is measured against the scroller it stands in.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'
import { pageAt, serve as serveAnalytics, WORLD } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { COMMITS, deepGoals, OUTSIDE } from './volumesLongData.ts'

/** Each page with the box that scrolls it, and a height that cuts its content somewhere new. */
const PAGES = {
  settings: {
    scroller: '.module-frame',
    open: async (page: Page) => {
      await installBackend(page)
      await page.goto(
        serializePlatformRoute({
          module_id: 'settings',
          scope: spaceScope,
          state: { section: 'general' },
        }),
      )
    },
  },
  volumes: {
    scroller: '.volumes-panel',
    open: async (page: Page) => {
      await installBackend(page)
      await page.route('**/api/planning/volumes?*', (route) =>
        route.fulfill({ json: volumesAnswer({ goals: deepGoals(), outside: OUTSIDE }) }),
      )
      await page.route('**/api/planning/commits/unattached?*', (route) =>
        route.fulfill({ json: { total: COMMITS.length, items: COMMITS } }),
      )
      await page.goto(
        serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }),
      )
    },
  },
  analytics: {
    scroller: '.analytics-panel',
    open: async (page: Page) => {
      await serveAnalytics(page, WORLD)
      await page.goto(pageAt({ by: 'work_item', open: 'section' }))
    },
  },
} as const

/** How much of the ring round what holds focus its scroller cuts, over it and under it. */
const ringCut = (page: Page, scroller: string) =>
  page.evaluate((selector) => {
    const held = document.activeElement
    const frame = held?.closest(selector)
    if (!held || !frame || held === frame) return null
    const style = getComputedStyle(held)
    // A control in a scroller of its own is cut by that one, not by the page's.
    for (let at = held.parentElement; at && at !== frame; at = at.parentElement)
      if (['auto', 'scroll'].includes(getComputedStyle(at).overflowY)) return null
    if (style.outlineStyle === 'none') return null
    const ring = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset)
    const box = held.getBoundingClientRect()
    const edge = frame.getBoundingClientRect()
    // A table that takes the keys can be taller than the page shows: no room makes its ring whole.
    if (box.height + 2 * ring > edge.height) return null
    const cut = Math.max(edge.top - (box.top - ring), box.bottom + ring - edge.bottom, 0)
    const name = held.getAttribute('aria-label') ?? held.textContent?.trim().slice(0, 40) ?? ''
    return { name, cut: Math.round(cut * 10) / 10 }
  }, scroller)

/** Every stop of `limit` presses of Tab that stands in the page, past the frame round it. */
async function walk(page: Page, scroller: string, limit: number) {
  const seen: { cut: number; name: string }[] = []
  for (let press = 0; press < limit; press += 1) {
    await page.keyboard.press('Tab')
    const stop = await ringCut(page, scroller)
    if (stop) seen.push(stop)
  }
  return seen
}

for (const [name, { open, scroller }] of Object.entries(PAGES))
  for (const [width, height] of [
    [1280, 620],
    [390, 700],
  ] as const)
    test(`${name} at ${width}px keeps the whole ring of what Tab reaches`, async ({ page }) => {
      test.setTimeout(60_000)
      await page.setViewportSize({ width, height })
      await open(page)
      await expect(page.locator(scroller).locator('button, a, [role=switch]').first()).toBeVisible()
      const stops = await walk(page, scroller, 130)
      expect(stops.length, 'controls reached in the page').toBeGreaterThan(5)
      expect(stops.filter(({ cut }) => cut > 0.5)).toEqual([])
    })
