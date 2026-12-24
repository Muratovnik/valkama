/**
 * A new layout keeps the field where it stood until it lands (`GraphLayoutStatus`). A switch from
 * the open work to all of it lays the field out anew and clears it meanwhile: words that came
 * and went with the drawing above the field had moved it under the pointer and back.
 *
 * Served the broad synthetic space with live work on it.
 */
import { expect } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { liveSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

interface Seen {
  busy: boolean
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
      seen.push({
        busy: document.querySelector('.graph')?.getAttribute('aria-busy') === 'true',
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
  expect(before).toBeDefined()
  expect(laying.length).toBeGreaterThan(0)
  // The field did not move while it ran.
  expect(laying.map((frame) => frame.top)).toEqual(laying.map(() => before?.top))
})
