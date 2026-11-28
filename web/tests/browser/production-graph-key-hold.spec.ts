/**
 * A new layout keeps the field where it stood until it lands (`useHeldHeight`). A switch from
 * the open work to all of it lays the field out anew and clears it meanwhile, and with it
 * every word of the key that names what the field drew: the strip above the field lost a row,
 * the field rose under the pointer and fell back once the layout landed.
 *
 * Served the broad synthetic space with live work on it, so the key wraps into two rows.
 */
import { expect } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { liveSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

interface Seen {
  busy: boolean
  /** The key's entries in sight: its groups and its signs, by the hooks the key documents. */
  shown: number
  top: number
}

test('the field stays where it stood while a new layout is laid', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, liveSpace())),
  )
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await page.evaluate(() => {
    const seen: Seen[] = []
    const look = () => {
      const shown = [
        ...document.querySelectorAll('.graph-legend-place :is([data-state], [data-sign])'),
      ].filter((entry) => getComputedStyle(entry).visibility === 'visible').length
      seen.push({
        busy: document.querySelector('.graph')?.getAttribute('aria-busy') === 'true',
        shown,
        top: (document.querySelector('.graph-flow') as Element).getBoundingClientRect().top,
      })
      requestAnimationFrame(look)
    }
    look()
    Object.assign(window, { seen })
  })
  await page.getByRole('radio', { name: /^All · /u }).click()
  const seen = () => page.evaluate(() => (window as unknown as { seen: Seen[] }).seen)
  const ran = () =>
    page.evaluate(() => (window as unknown as { seen: Seen[] }).seen.some((frame) => frame.busy))
  // The layout ran, and has landed.
  await expect.poll(ran).toBe(true)
  await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy')
  const frames = await seen()
  const [before] = frames
  const laying = frames.filter((frame) => frame.busy)
  // While it ran, the key named less than it had: its strip would have lost a row.
  expect(before?.shown).toBeGreaterThan(0)
  expect(laying.length).toBeGreaterThan(0)
  expect(Math.max(...laying.map((frame) => frame.shown))).toBeLessThan(before?.shown ?? 0)
  // The field did not move while it ran.
  expect(laying.map((frame) => frame.top)).toEqual(laying.map(() => before?.top))
})
