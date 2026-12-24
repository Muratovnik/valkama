import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { boxOf } from './filterPage.ts'
import { emptySpaceRef, workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { paneCommand, visibleCard } from './workspacePage.ts'
import { placeCardRight } from './workspacePlacement.ts'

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
  await placeCardRight(page)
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

test('the filter panel stays inside its group and leaves a neighbouring draft in place', async ({
  page,
}) => {
  await open(page, 1280)
  const draft = await pair(page)
  const before = await boxOf(visibleCard(page))
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Filters' })
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(panel).toBeVisible()
  const bounds = await boxOf(panel)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(before.x)
  await expect(draft).toHaveValue('Keep this for later')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(draft).toHaveValue('Keep this for later')
  await expect(filter(page)).toHaveValue(workItem.reference)
})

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
  const destinations = page.getByRole('button', { name: 'Sections' })
  await destinations.press('Enter')
  await expect(
    page
      .getByRole('dialog', { name: 'Sections' })
      .getByRole('button', { name: 'Analytics', exact: true }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(destinations).toBeFocused()
  await paneCommand(page, 'Show one pane', (item) => item.press('Enter'))
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '260')
  await expect(beside(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Arrange the selected tab' }).press('Enter')
  await page.getByRole('menuitem', { name: /Show .* on the right/ }).press('Enter')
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
  const destinations = page.getByRole('button', { name: 'Sections' })
  await expect(destinations).toBeFocused()
  await viewport(page, 796)
  await both(page, 'side')
  await expect(size).toHaveAttribute('aria-valuenow', '64')
  await expect(draft).toHaveValue('Keep this for later')
  await viewport(page, 1440)
  await expect(size).toHaveAttribute('aria-valuenow', '64')
  await draft.fill('')
  await page.reload()
  await expect(size).toHaveAttribute('aria-valuenow', '64')
  await size.press('Enter')
  await expect(size).toHaveAttribute('aria-valuenow', '480')
})

test('a folded rail beside a pair opens its spaces in a menu beside it and moves nothing', async ({
  page,
}) => {
  // 900px: both 360px panes, the 12px divider and the 64px strip fit (796px); the 260px open
  // rail would not (992px), so opening it would move navigation and both panes to the top.
  await viewport(page, 900)
  await installBackend(page, { includeEmptySpace: true })
  await page.goto(boardRoute())
  await filter(page).fill(workItem.reference)
  const size = edge(page)
  await size.press('Enter')
  await expect(size).toHaveAttribute('aria-valuenow', '64')
  const draft = await pair(page)
  await both(page, 'side')
  const rail = navigation(page)
  const kept = () =>
    page.evaluate(() =>
      Object.fromEntries(
        Object.keys(localStorage)
          .filter((key) => key.startsWith('valkama-navigation'))
          .map((key) => [key, localStorage.getItem(key)]),
      ),
    )
  const panes = () =>
    page
      .locator('[data-workspace-side]:visible')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON() as object))
  const stored = await kept()
  expect(stored).toEqual({
    'valkama-navigation-width': '64',
    'valkama-navigation-width-expanded': '260',
  })
  const before = await panes()
  expect(before).toHaveLength(2)
  const railBefore = await rail.boundingBox()
  expect(railBefore?.width).toBe(64)

  const show = rail.getByRole('button', { name: 'Spaces', exact: true })
  await show.press('Enter')
  const menu = page.getByRole('menu', { name: 'Spaces', exact: true })
  await expect(menu).toBeVisible()
  const entries = menu.getByRole('menuitem')
  await expect(entries).toHaveText(['Main', 'New space'])
  await expect(entries.first()).toBeFocused()
  const button = await show.boundingBox()
  const opened = await menu.boundingBox()
  expect(opened?.x).toBeGreaterThanOrEqual((button?.x ?? 0) + (button?.width ?? 0))
  await expect(rail).toHaveAttribute('data-navigation', 'side')
  expect(await rail.boundingBox()).toEqual(railBefore)
  await expect(size).toHaveAttribute('aria-valuenow', '64')
  expect(await panes()).toEqual(before)
  expect(await kept()).toEqual(stored)

  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(show).toBeFocused()
  await both(page, 'side')
  expect(await kept()).toEqual(stored)
  await expect(draft).toHaveValue('Keep this for later')

  await show.press('Enter')
  await expect(entries.first()).toBeFocused()
  await viewport(page, 780)
  await both(page, 'top')
  await expect(menu).toBeHidden()
  await expect(page.getByRole('button', { name: 'Sections' })).toBeFocused()
  await viewport(page, 900)
  await both(page, 'side')
  expect(await kept()).toEqual(stored)

  await show.press('Enter')
  await expect(menu).toBeVisible()
  await entries.filter({ hasText: 'New space' }).press('Enter')
  await expect(menu).toBeHidden()
  const newSpace = serializePlatformRoute({
    module_id: 'planning',
    scope: { kind: 'space', space_ref: emptySpaceRef },
  })
  await expect(page).toHaveURL((url) => url.pathname === newSpace)
  await expect(rail).toHaveAttribute('data-navigation', 'side')
  expect(await kept()).toEqual(stored)
})

test('a visible rail follows its handle live, stops at the two panes and goes back on Escape', async ({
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
  const center = () =>
    size.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      return rect.x + rect.width / 2
    })
  const width = () => navigation(page).evaluate((node) => node.getBoundingClientRect().width)
  expect(await center()).toBe(292)
  await expect.poll(width).toBe(292)
  await page.mouse.up()
  expect(await width()).toBe(292)
  await page.mouse.move(292, y)
  await page.mouse.down()
  await page.mouse.move(235, y, { steps: 4 })
  expect(await center()).toBe(235)
  await expect.poll(width).toBe(235)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await center()).toBe(292)
  expect(await width()).toBe(292)
  await both(page, 'side')
  await viewport(page, 1023)
  await both(page, 'top')
  await viewport(page, 1024)
  await both(page, 'side')
  await expect(size).toHaveAttribute('aria-valuenow', '292')
})
