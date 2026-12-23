/**
 * An open task keeps its graph mounted so Back can return to the same point.
 * A non-interactive graph can still paint its nodes through the task. Compare
 * the actual card with the same pixels when the graph is clipped out of the picture.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { graphRoute, serve, smallChain } from './chainFixtures.ts'
import { frames, motionsEnded } from './frames.ts'
import { settledCamera, zoomNow, zoomOutButton } from './graphFieldCamera.ts'
import { movedSince, picture } from './graphPixels.ts'
import type { Box } from './graphPixels.ts'
import { identity, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { cardRead, itemAnswer, withoutPlace } from './servedAnswers.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const reference = 'MAIN-1006'
const description = 'Confirm the contents of the package before the next release.'
/** A task that runs past a phone's window, whatever its other sections take. */
const longDescription = [
  description,
  ...Array.from({ length: 24 }, (_, index) => `Step ${index + 1}.`),
].join('\n\n')
const key = `[data-walk-target="${identity(1006)}"]`
const panel = `[data-workspace-panel]:has(${key})`

async function openGraph(page: Page, width: number, text = description) {
  await page.setViewportSize({ width, height: 996 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  const task = items.find((item) => item.reference === reference)
  if (!task) throw new Error('Missing graph task')
  await page.route(`**${cardRead(reference)}`, (route) =>
    route.fulfill({
      json: itemAnswer(
        spaceScope,
        { ...workItemRef, reference },
        {
          ...workItem,
          ...withoutPlace(task),
          claim: null,
          description: text,
          links: [],
        },
      ),
    }),
  )
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const graph = page.locator(panel)
  await expect(graph).toHaveCount(1)
  await expect(graph.locator(key)).toBeVisible()
  return graph
}

/** Crop what the foreground and the retained surface share, clear of the tab strip. */
async function middle(page: Page): Promise<Box> {
  const graph = page.locator(panel)
  return graph.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect()
    const left = Math.round(x + Math.max(0, (width - 600) / 2))
    const top = Math.round(y + height / 3)
    return {
      left,
      top,
      right: left + Math.min(600, Math.floor(width)),
      bottom: top + Math.floor(height / 3),
    }
  })
}

async function contribution(page: Page, area: Box) {
  const normal = await picture(page, area)
  const clipped = await picture(page, area, `${panel} { clip-path: inset(100%); }`)
  const changed = await movedSince(page, area, [normal, clipped], 'surface')
  return changed.length
}

for (const width of [1919, 390]) {
  test(`opening an item at ${width}px leaves the graph's pixels in its own tab`, async ({
    page,
  }, info) => {
    const graph = await openGraph(page, width)
    const area = await middle(page)
    const camera = await settledCamera(page)
    const tabs = page.locator('[data-workspace-tabs]')
    // A positive control: the same patch changes when the graph is meant to be on screen.
    expect(await contribution(page, area)).toBeGreaterThan(0)
    await graph.locator(key).click()
    const card = visibleCard(page)
    await expect(tabs.getByRole('tab', { name: /MAIN-1006/u })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(card.getByRole('tab', { name: 'Overview' })).toBeVisible()
    await expect(card.getByText(description, { exact: true })).toBeVisible()
    await expect(graph).toHaveAttribute('inert', '')
    await expect(graph.locator(key)).toHaveCount(1)
    await page.mouse.move(1, 1)
    const body = card.locator('[data-overlay-scroller]')
    await body.evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
    await frames(card)
    await motionsEnded(card)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot(shot(info, `card-${width}.png`))
    expect(await contribution(page, area)).toBe(0)
    await tabs.getByRole('tab').first().click()
    await expect(graph).toBeVisible()
    expect(await settledCamera(page)).toEqual(camera)
    expect(await contribution(page, area)).toBeGreaterThan(0)
  })
}

test('scrolling a task hides the field throughout and returns to the chosen zoom', async ({
  page,
}, info) => {
  const graph = await openGraph(page, 390, longDescription)
  const initial = await settledCamera(page)
  await zoomOutButton(page).click()
  await expect.poll(() => zoomNow(page)).toBeLessThan(initial.zoom)
  const node = graph.locator(key)
  await node.focus()
  await expect(node).toBeInViewport()
  const chosen = await settledCamera(page)
  expect(chosen.zoom).toBeLessThan(initial.zoom)
  const area = await middle(page)
  expect(await contribution(page, area)).toBeGreaterThan(0)
  await page.keyboard.press('Enter')
  const card = visibleCard(page)
  await expect(card.getByText(description, { exact: true })).toBeVisible()
  await motionsEnded(card)
  const body = card.locator('[data-overlay-scroller]')
  const at = () => body.evaluate((element) => element.scrollTop)
  const top = await at()
  expect(await contribution(page, area)).toBe(0)
  await page.screenshot(shot(info, 'card-start.png'))
  await body.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
  await expect.poll(at).toBeGreaterThan(top)
  await frames(card)
  await motionsEnded(card)
  expect(await contribution(page, area)).toBe(0)
  await page.screenshot(shot(info, 'card-end.png'))
  await page.keyboard.press('Escape')
  await expect(node).toBeFocused()
  await expect(node).toBeInViewport()
  expect(await settledCamera(page)).toEqual(chosen)
  expect(await contribution(page, area)).toBeGreaterThan(0)
})

test('a graph beside its task still paints in its own pane', async ({ page }, info) => {
  const graph = await openGraph(page, 1919)
  await graph.locator(key).press('Enter')
  const card = visibleCard(page)
  await expect(card.getByText(description, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Arrange the selected tab' }).click()
  await page.getByRole('menuitem', { name: 'Show Work MAIN on the right', exact: true }).click()
  await expect(page.getByRole('separator', { name: /Left pane width/u })).toBeVisible()
  await expect(graph).not.toHaveAttribute('inert')
  await expect(graph.locator(key)).toBeVisible()
  await expect(card.getByText(description, { exact: true })).toBeVisible()
  await motionsEnded(card)
  await settledCamera(page)
  const area = await middle(page)
  expect(area.left).toBeGreaterThanOrEqual(
    await card.evaluate((node) => node.getBoundingClientRect().right),
  )
  expect(await contribution(page, area)).toBeGreaterThan(0)
  await page.screenshot(shot(info, 'card-beside-graph.png'))

  await page.setViewportSize({ width: 390, height: 996 })
  await expect(page.getByRole('separator', { name: /Left pane width/u })).toBeHidden()
  await expect(graph).toHaveAttribute('inert', '')
  await expect(card.getByText(description, { exact: true })).toBeVisible()
  await motionsEnded(card)
  expect(await contribution(page, await middle(page))).toBe(0)

  await page.setViewportSize({ width: 1919, height: 996 })
  await expect(page.getByRole('separator', { name: /Left pane width/u })).toBeVisible()
  await expect(graph).not.toHaveAttribute('inert')
  await settledCamera(page)
  // Back at the whole view, the camera stands at a fractional zoom, and the observer reads a
  // card wholly in sight as 0.9999997 of it. A card cut by a thousandth of its area still fails.
  await expect(graph.locator(key)).toBeInViewport({ ratio: 0.999 })
  await graph.locator(key).click({ trial: true })
  expect(await contribution(page, await middle(page))).toBeGreaterThan(0)
})
