/**
 * Live work as it changes and as it is filtered, on the whole space's graph.
 *
 * A read that makes a line live, or stops it being live, is a background
 * update: the line takes its new look at once, as every background change on
 * the page does. And the key's «work going on» speaks only of work on the
 * field: a working item the filter leaves out draws nothing there.
 *
 * Served the broad synthetic space, with the live work each test names.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'

import { broadSpace, liveWorkFor } from '../fixtures/graphSpaces.ts'
import { liveFrame } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { keyedLines } from './graphKey.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { broadRead, twoItems } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { installManualRefresh } from './streamDouble.ts'
import { test } from './test.ts'

/** The suite's space, whose n-th read (from 0) carries `liveOn(n)` as its live work. */
async function serveSpace(page: Page, liveOn: (read: number) => Record<string, LiveWork>) {
  let reads = 0
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(
      spaceAnswer(new URL(route.request().url()).searchParams, () => broadRead(liveOn(reads++))),
    ),
  )
}

/** How long a live line's stroke takes to change: 0 when it changes at once. */
const strokeTransition = (page: Page) =>
  page
    .locator('.vue-flow__edge.graph-edge.live .vue-flow__edge-path')
    .first()
    .evaluate((path) => {
      const style = getComputedStyle(path)
      const names = style.transitionProperty.split(',').map((name) => name.trim())
      const durations = style.transitionDuration.split(',').map((value) => Number.parseFloat(value))
      let longest = 0
      for (const [index, name] of names.entries()) {
        if (['all', 'stroke'].includes(name))
          longest = Math.max(longest, durations[index % durations.length])
      }
      return longest
    })

test('a read that makes a line live changes it at once', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 })
  const { model } = broadSpace()
  await serveSpace(page, (read) => (read === 0 ? {} : liveWorkFor(model)))
  const refresh = await installManualRefresh(page)
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await expect(page.locator('.vue-flow__edge.graph-edge.live')).toHaveCount(0)
  await refresh()
  await expect(page.locator('.vue-flow__edge.graph-edge.live').first()).toBeAttached()
  expect(await strokeTransition(page)).toBe(0)
})

test('a stream lost past an ordinary break takes the live marks off and says why, and its return brings them back', async ({
  page,
}) => {
  const { model } = broadSpace()
  await page.clock.install()
  await page.setViewportSize({ width: 1500, height: 900 })
  await serveSpace(page, () => liveWorkFor(model))
  const streams = await installLiveStreams(page)
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  const liveLines = page.locator('.vue-flow__edge.graph-edge.live')
  const signs = page.locator('.graph-flow .graph-live')
  const said = page.locator('.graph').getByRole('status').getByText('Activity unavailable')
  await expect(liveLines.first()).toBeAttached()
  const fieldBox = () => page.locator('.graph-flow').boundingBox()
  const place = await fieldBox()
  const [lines, drawn] = [await liveLines.count(), await signs.count()]
  expect(drawn).toBeGreaterThan(0)

  await streams.drop()
  // A browser opens a dropped stream again after three seconds.
  await page.clock.runFor(4000)
  await expect(signs).toHaveCount(drawn)
  await expect(said).toHaveCount(0)
  await page.clock.runFor(1500)
  await expect(said).toBeVisible()
  await expect(signs).toHaveCount(0)
  await expect(liveLines).toHaveCount(0)
  // The words stand whole on the strip, and the field over them has not moved.
  expect(await said.evaluate((words) => words.scrollWidth - words.clientWidth)).toBeLessThanOrEqual(
    0,
  )
  expect(await fieldBox()).toEqual(place)

  await streams.live(liveFrame([]))
  await expect(signs).toHaveCount(drawn)
  await expect(liveLines).toHaveCount(lines)
  await expect(said).toHaveCount(0)
})

test('the board takes the live marks off its tiles with the stream too', async ({ page }) => {
  const { model } = broadSpace()
  await page.clock.install()
  await page.setViewportSize({ width: 1500, height: 900 })
  await serveSpace(page, () => liveWorkFor(model))
  const streams = await installLiveStreams(page)
  await page.goto(graphRoute({ view: 'kanban' }))
  const working = page.locator('[data-facet="holder"]').filter({ hasText: 'work detected' })
  await expect(working.first()).toBeAttached()

  await streams.drop()
  await page.clock.runFor(5500)
  await expect(working).toHaveCount(0)
  await streams.live(liveFrame([]))
  await expect(working.first()).toBeAttached()
})

/** The field narrowed by a search to the lone item, with one item working. */
async function searchWith(page: Page, working: string, reference: string) {
  await page.setViewportSize({ width: 1500, height: 900 })
  await serveSpace(page, () => ({ [working]: { state: 'working' } }))
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await page.getByPlaceholder('Search by reference or title').fill(reference)
  await expect(
    page.locator('.flow-node-card .flow-node-id').getByText(reference, { exact: true }),
  ).toBeVisible()
}

test('work moving where the filter leaves it out offers no key to its line', async ({ page }) => {
  const { lone, elsewhere } = twoItems()
  await searchWith(page, elsewhere.work_item_id, lone.reference)
  await expect(page.locator('.graph-flow .graph-live')).toHaveCount(0)
  // A frame's count of its moving work, shown present in production-graph-frame-working.spec.ts.
  await expect(page.locator('.graph-frame-working')).toHaveCount(0)
  expect(await keyedLines(page)).not.toContain('live')
})

test('the same work moving on the field brings the key to its line', async ({ page }) => {
  const { lone } = twoItems()
  await searchWith(page, lone.work_item_id, lone.reference)
  await expect(page.locator('.graph-flow .graph-live[data-live="working"]')).toHaveCount(1)
  expect(await keyedLines(page)).toContain('live')
})
