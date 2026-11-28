/**
 * A card zoomed out past reading, as the built app draws it: its reference stands whole
 * inside the block whatever its length, and no unexplained sign stands beside it. What an
 * agent is doing on it stays in its name and its tooltip.
 *
 * Served the broad synthetic space, with the longest reference a space can give on one
 * working card and one held card.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { overviewSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

/** Eight letters of the widest kind and nine digits: the most a reference can be. */
const LONGEST = ['WWWWWWWW-888888888', 'ABCDEFGH-123456789']

async function serve(page: Page) {
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, overviewSpace(LONGEST))),
  )
}

/** Open the field and take the camera out to its farthest. */
async function zoomedOut(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 })
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await page.mouse.move(750, 500)
  await page.keyboard.down('Control')
  for (let step = 0; step < 8; step += 1) await page.mouse.wheel(0, 240)
  await page.keyboard.up('Control')
  await expect(page.locator('.flow-node-overview').first()).toBeAttached()
}

/** How far each reference's text stands past its block, in the field's own units. */
const overruns = (page: Page) =>
  page.locator('.flow-node-overview-reference').evaluateAll((references) =>
    references.map((reference) => {
      const range = document.createRange()
      range.selectNodeContents(reference)
      const text = range.getBoundingClientRect()
      const card = reference.closest('.flow-node-card')?.getBoundingClientRect()
      if (!card) throw new Error('a reference stands on its card')
      const scale = card.width / 264
      return {
        reference: reference.textContent.trim(),
        left: (card.left - text.left) / scale,
        right: (text.right - card.right) / scale,
      }
    }),
  )

test('a reference of any length stands whole inside its block when zoomed out', async ({
  page,
}) => {
  await serve(page)
  await zoomedOut(page)
  const seen = await overruns(page)
  expect(seen.map((one) => one.reference)).toEqual(expect.arrayContaining(LONGEST))
  expect(seen.filter((one) => one.left > 0.5 || one.right > 0.5)).toEqual([])
})

test('a short reference keeps the size it has always been drawn at', async ({ page }) => {
  await serve(page)
  await zoomedOut(page)
  const sizes = await page.locator('.flow-node-overview-reference').evaluateAll((references) =>
    references.map((reference) => ({
      length: reference.textContent.trim().length,
      scale: new DOMMatrix(getComputedStyle(reference).transform).a,
    })),
  )
  // Grown to read at this zoom (`GraphNodeBlock`): a short one at the one size every short one
  // is drawn at, and nothing drawn larger; only a long one gives some of it up.
  const short = sizes.filter((size) => size.length <= 8)
  expect(short.length).toBeGreaterThan(0)
  const grown = new Set(short.map((size) => size.scale))
  expect(grown.size).toBe(1)
  const [largest = 0] = grown
  expect(largest).toBeGreaterThan(1)
  expect(Math.max(...sizes.map((size) => size.scale))).toBe(largest)
})

test('a block carries no sign of its own, and its name and tooltip say the state', async ({
  page,
}) => {
  await serve(page)
  await zoomedOut(page)
  // The blocks are drawn, and draw no sign: the sign a card draws is shown present in
  // ui-graph-live.spec.ts, and its key in production-session-signs.spec.ts.
  await expect(page.locator('.flow-node-overview').first()).toBeVisible()
  await expect(page.locator('.flow-node-overview .session-sign')).toHaveCount(0)
  // The key names no sign, and keeps the places of the two the cards draw close up unseen,
  // so zooming past reading moves no row of the strip and the field stays under the pointer.
  const keyed = page.locator('.graph-legend-on-field [data-sign]')
  await expect(keyed).toHaveCount(2)
  await expect(keyed.filter({ visible: true })).toHaveCount(0)
  const working = page.locator('.flow-node-card').filter({ hasText: LONGEST[0] })
  await expect(working).toHaveAccessibleName(/ · working$/u)
  await expect(working).toHaveAttribute('data-tooltip', /working/u)
  const held = page.locator('.flow-node-card').filter({ hasText: LONGEST[1] })
  await expect(held).toHaveAttribute('data-tooltip', /held/u)
})

test('zoomed out, a block keeps the state in its name and the frame its count', async ({
  page,
}) => {
  await serve(page)
  await zoomedOut(page)
  await expect(page.locator('.graph-frame-working').first()).toContainText('1')
  await expect(page.locator('.flow-node-card').filter({ hasText: LONGEST[0] })).toHaveAttribute(
    'data-tooltip',
    /working/u,
  )
})
