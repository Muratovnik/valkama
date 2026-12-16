import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const viewport = (page: Page, width: number) => page.setViewportSize({ width, height: 895 })
const navigation = (page: Page) => page.locator('[data-navigation]')
const edge = (page: Page) => page.getByRole('separator', { name: 'Navigation width' })
const filter = (page: Page) => page.getByRole('combobox', { name: 'Filter work' })
const beside = (page: Page) => page.getByRole('separator', { name: /Left pane width/ })

async function open(page: Page, width: number) {
  await viewport(page, width)
  await installBackend(page)
  await page.goto(boardRoute())
  await filter(page).fill(workItem.reference)
}

async function pair(page: Page) {
  await page.locator(`[data-board-tile="${workItem.reference}"] .tile-open`).press('Enter')
  const draft = visibleCard(page).locator('.discussion-form').getByRole('textbox')
  await draft.fill('Keep this for later')
  return draft
}

async function both(page: Page, placement: 'top' | 'side') {
  await expect(navigation(page)).toHaveAttribute('data-navigation', placement)
  await expect(beside(page)).toBeVisible()
  await expect(filter(page)).toBeVisible()
  await expect(filter(page)).toHaveValue(workItem.reference)
  await expect(visibleCard(page)).toBeVisible()
  const widths = await page
    .locator('[data-workspace-side]:visible')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width))
  expect(widths).toHaveLength(2)
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(360)
}

test('widening through the top bar breakpoint never hides an open board', async ({ page }) => {
  await open(page, 760)
  const draft = await pair(page)
  await both(page, 'top')
  for (const width of [761, 780, 991]) {
    await viewport(page, width)
    await both(page, 'top')
    await expect(draft).toBeFocused()
  }
  await viewport(page, 992)
  await both(page, 'side')
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '260')
  await viewport(page, 991)
  await both(page, 'top')
  await viewport(page, 731)
  await expect(beside(page)).toHaveCount(0)
  await expect(filter(page)).toBeHidden()
  await viewport(page, 732)
  await both(page, 'top')
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('Keep this for later')
})

test('joining and splitting again gives the rail back the space the pair releases', async ({
  page,
}) => {
  await open(page, 780)
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '260')
  const draft = await pair(page)
  await both(page, 'top')
  const destinations = page.getByRole('button', { name: 'Product areas' })
  await destinations.press('Enter')
  await expect(
    page.getByRole('dialog', { name: 'Product areas' }).getByRole('button', { name: 'Analytics' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(destinations).toBeFocused()
  await page.getByRole('button', { name: 'Show one pane' }).press('Enter')
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '260')
  await expect(beside(page)).toHaveCount(0)
  await page.getByRole('button', { name: /Show .* on the right/ }).press('Enter')
  await both(page, 'top')
  await expect(draft).toHaveValue('Keep this for later')
})

test('the chosen rail width and its icon strip have independent thresholds and survive reloading', async ({
  page,
}) => {
  await open(page, 1440)
  const size = edge(page)
  await size.press('End')
  await expect(size).toHaveAttribute('aria-valuenow', '480')
  const draft = await pair(page)
  await viewport(page, 1211)
  await both(page, 'top')
  await viewport(page, 1212)
  await both(page, 'side')
  await expect(size).toHaveAttribute('aria-valuenow', '480')
  await size.press('Enter')
  await viewport(page, 795)
  await both(page, 'top')
  const destinations = page.getByRole('button', { name: 'Product areas' })
  await expect(destinations).toBeFocused()
  await viewport(page, 796)
  await both(page, 'side')
  await expect(size).toHaveAttribute('aria-valuenow', '64')
  await navigation(page)
    .getByRole('button', { name: 'Show spaces and conversations' })
    .press('Enter')
  // The open rail no longer fits beside the pair, so the spaces open on top, where their
  // heading is a word and focus takes the first control under it.
  const spaces = page
    .getByRole('dialog', { name: 'Product areas' })
    .getByRole('region', { name: 'Spaces' })
  await expect(spaces).toBeVisible()
  await expect(spaces.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(destinations).toBeFocused()
  await both(page, 'top')
  await expect(draft).toHaveValue('Keep this for later')
  await viewport(page, 1440)
  await expect(size).toHaveAttribute('aria-valuenow', '480')
  await draft.fill('')
  await page.reload()
  await expect(size).toHaveAttribute('aria-valuenow', '480')
})

test('resizing a visible rail stops at the two panes without moving its handle away', async ({
  page,
}) => {
  await open(page, 1024)
  await pair(page)
  const size = edge(page)
  await expect(size).toHaveAttribute('aria-valuemax', '292')
  await size.press('End')
  await expect(size).toHaveAttribute('aria-valuenow', '292')
  await both(page, 'side')
  await size.press('Home')
  await expect(size).toHaveAttribute('aria-valuenow', '200')
  const grip = await size.evaluate(
    (node) =>
      node.getBoundingClientRect().toJSON() as {
        height: number
        width: number
        x: number
        y: number
      },
  )
  const y = grip.y + grip.height / 2
  await page.mouse.move(grip.x + grip.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(455, y, { steps: 6 })
  await expect(size).toHaveAttribute('aria-valuenow', '292')
  await page.mouse.up()
  await both(page, 'side')
  await viewport(page, 1023)
  await both(page, 'top')
  await viewport(page, 1024)
  await both(page, 'side')
  await expect(size).toHaveAttribute('aria-valuenow', '292')
})
