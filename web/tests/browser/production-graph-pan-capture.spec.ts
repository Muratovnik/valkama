/**
 * A pan holds the pointer on the field's pane until the button is let go, so the browser
 * does not look for a card, frame or line under a pointer that is only panning
 * (`useGraphPanCapture`). A press that does not move is not a pan: the pane takes nothing,
 * and the press stays the card's.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute, serve, smallChain } from './chainFixtures.ts'
import { camera, settledCamera } from './graphFieldCamera.ts'
import { test } from './test.ts'

const ROOT = 'MAIN-264'

const card = (page: Page, reference: string) =>
  page.locator('.graph-flow .flow-node-card').filter({
    has: page.locator('.flow-node-id').getByText(reference, { exact: true }),
  })

async function openChain(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({ chain: ROOT, chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  // Counts every time the pane takes a pointer and lets it go.
  await page.locator('.vue-flow__pane').evaluate((pane) => {
    const held = { released: 0, taken: 0 }
    Object.assign(window, { held })
    pane.addEventListener('gotpointercapture', () => (held.taken += 1))
    pane.addEventListener('lostpointercapture', () => (held.released += 1))
  })
}

const held = (page: Page) =>
  page.evaluate(() => (window as unknown as { held: { released: number; taken: number } }).held)

async function rootCentre(page: Page) {
  const box = await card(page, ROOT).boundingBox()
  if (!box) throw new Error(`${ROOT} is not drawn`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('a pan started on a card holds the pointer on the pane until it is let go', async ({
  page,
}) => {
  await openChain(page)
  const before = await settledCamera(page)
  const start = await rootCentre(page)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 80, start.y + 40, { steps: 8 })
  // While the button is down the pane holds the pointer, and the camera follows it.
  expect(await held(page)).toEqual({ released: 0, taken: 1 })
  await page.mouse.up()
  expect(await held(page)).toEqual({ released: 1, taken: 1 })
  const after = await camera(page)
  expect(after.x - before.x).toBeCloseTo(80, 0)
  expect(after.y - before.y).toBeCloseTo(40, 0)
})

test('a press that does not move is no pan: the pane takes nothing', async ({ page }) => {
  await openChain(page)
  const start = await rootCentre(page)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.up()
  expect(await held(page)).toEqual({ released: 0, taken: 0 })
})
