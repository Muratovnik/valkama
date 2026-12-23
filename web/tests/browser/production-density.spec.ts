/**
 * What a screen shows first, in the built application: one thing leads a tile, a
 * short title leaves no hole around it, a goal's row is one calm line with its
 * actions a pointer or a key away, a finished cell is a line of text, the view's
 * menu is the control its neighbours are, and a chain's section reaches its list without
 * a chart in the way.
 *
 * These are read off the drawn page because every one of them failed there with
 * nothing wrong in any declaration: the base rule gave a title's button a control's
 * height, and one type role put most of a board's characters at a heading's weight.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { lane, openBoard, openList, serve } from './boardPage.ts'
import { largeChainHere, serve as serveChain, showChain } from './chainFixtures.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

/** The old button selected a specific grouping directly. */
const GROUPING = 'Group the board by goal'
const VIEW = 'View: Kanban'

/** What a part of the page is drawn at. */
const drawn = (part: Locator) =>
  part.evaluate((node) => {
    const style = getComputedStyle(node)
    return { color: style.color, weight: Number(style.fontWeight) }
  })

const fill = (part: Locator) => part.evaluate((node) => getComputedStyle(node).backgroundColor)

const opacity = (part: Locator) => part.evaluate((node) => Number(getComputedStyle(node).opacity))

const topOf = async (part: Locator) => {
  const box = await part.boundingBox()
  return box?.y ?? Number.NaN
}

test('one thing leads a tile: its title, and at less than a heading’s weight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
  const sheet = page.locator('[data-reference="MAIN-430"] .work-item-tile')
  const title = await drawn(sheet.locator('.tile-title'))
  const reference = await drawn(sheet.locator('.tile-reference'))
  const label = await drawn(sheet.locator('.label-chip').first())
  // A board is hundreds of titles; at 600 they stood level with a section's heading.
  expect(title.weight).toBeLessThan(600)
  expect(title.weight).toBeGreaterThan(reference.weight)
  expect(title.weight).toBeGreaterThan(label.weight)
  // The identity and the labels recede in ink as well.
  expect(reference.color).not.toBe(title.color)
  expect(label.color).not.toBe(title.color)
  // A finished tile stands back from the open work beside it.
  const finished = await drawn(page.locator('[data-reference="MAIN-406"] .tile-title'))
  expect(finished.color).not.toBe(title.color)
})

test('a short title stands in its own height, with no hole around it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
  // One line at this width. Its button stood a control's 40px tall under the base
  // rule, with the line centred in it.
  const tile = page.locator('[data-reference="MAIN-430"] .work-item-tile')
  const titleBox = await tile.locator('.tile-title').boundingBox()
  const openBox = await tile.locator('.tile-open').boundingBox()
  expect(titleBox?.height).toBeLessThan(40)
  expect(openBox?.height).toBe(titleBox?.height)
})

test('a list row starts at its own top, with its labels as one line of words', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openList(page)
  const row = page.locator('.work-item-list tbody tr', { hasText: 'Loose work under no goal' })
  await expect(row).toBeVisible()
  // The reference's button stood a control's height and moved the row's shared
  // baseline down, so every title stood lower than the air under it.
  const openBox = await row.locator('.list-open').boundingBox()
  expect(openBox?.height).toBeLessThan(24)
  const offset = (await topOf(row.locator('.list-title'))) - (await topOf(row))
  expect(offset).toBeLessThanOrEqual(12)
  // A label is a word here, and its line is a line of text tall, not a 28px chip's.
  const chip = row.locator('.label-chip').first()
  const face = await chip
    .locator('.chip-face')
    .evaluate((node) => getComputedStyle(node).backgroundColor)
  expect(face).not.toBe('rgba(0, 0, 0, 0)')
  const line = await row.locator('.list-under .facet-marks').boundingBox()
  expect(line?.height).toBeLessThan(24)
  // It still filters, from the same 28px under the pointer.
  await chip.hover()
  const raised = await chip
    .locator('.chip-face')
    .evaluate((node) => getComputedStyle(node).backgroundColor)
  expect(raised).not.toBe(face)
  await chip.click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page.locator('.workspace-figures')).toContainText('Reset')
})

test('a goal’s row is one calm line, its actions up under a pointer and from the keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page)
  const head = page.locator('.lane-head').first()
  const actions = head.locator('.lane-actions')
  const toggle = head.locator('.lane-toggle')
  await page.mouse.move(0, 0)
  await expect.poll(() => opacity(actions)).toBe(0)
  const resting = await toggle.boundingBox()

  // Under the pointer they come up, and nothing on the line moves to make room.
  await head.hover()
  await expect.poll(() => opacity(actions)).toBe(1)
  expect(await toggle.boundingBox()).toEqual(resting)
  await page.mouse.move(0, 0)
  await expect.poll(() => opacity(actions)).toBe(0)

  // From the keyboard the toggle's next stop is the first of them, and arriving
  // there is what shows them.
  await toggle.focus()
  await page.keyboard.press('Tab')
  const card = page.getByRole('button', { name: 'Open MAIN-401' })
  await expect(card).toBeFocused()
  await expect.poll(() => opacity(actions)).toBe(1)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: /chain of MAIN-401/u })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('.drawer')).toBeVisible()
})

test('a press on the toggle with the pointer does not leave the row’s actions up', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page)
  const head = page.locator('.lane-head').first()
  await head.locator('.lane-toggle').click()
  await page.mouse.move(0, 0)
  await expect.poll(() => opacity(head.locator('.lane-actions'))).toBe(0)
})

test('a goal’s row says its state only once the goal has moved', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page)
  const stateOf = (reference: string) =>
    page
      .locator('.lane-head', { has: page.locator('.lane-reference', { hasText: reference }) })
      .locator('.lane-state')
  // In progress, it says so; not started, the norm of a board's goals, it says
  // nothing on screen, and the word is still there to be read out.
  await expect(stateOf('MAIN-401')).not.toHaveClass(/visually-hidden/u)
  await expect(stateOf('MAIN-410')).toHaveClass(/visually-hidden/u)
  await expect(stateOf('MAIN-410')).toHaveText('Backlog')
})

test('a finished cell is a line of text with no ground, until a tile can land there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page)
  const goal = lane(page, 'The first board')
  await goal.locator('.lane-toggle').click()
  const done = goal.locator('.lane-cell[data-state="done"]')
  const more = done.locator('.lane-more')
  await expect(more).toBeVisible()
  await page.mouse.move(0, 0)
  expect(await fill(done)).toBe('rgba(0, 0, 0, 0)')
  expect(await fill(more)).toBe('rgba(0, 0, 0, 0)')
  // A tile stood taller than that, and so did the ground that held only the offer.
  const cellBox = await done.boundingBox()
  const moreBox = await more.boundingBox()
  expect(Math.round((cellBox?.height ?? 0) - (moreBox?.height ?? 0))).toBe(16)
  // Under the pointer it reads as a control.
  await more.hover()
  await expect.poll(() => fill(more)).not.toBe('rgba(0, 0, 0, 0)')
  // Opened, the cell holds tiles, so it has its ground back.
  await more.click()
  await expect.poll(() => fill(done)).not.toBe('rgba(0, 0, 0, 0)')
})

const allOneRow = async (page: Page) =>
  page.locator('.workspace-tools').evaluate((row) =>
    [
      'input[role="combobox"]',
      '[data-workspace-view]',
      '.filter-trigger',
      'button[aria-label="Grouping"]',
      'button[aria-label^="Sort:"]',
      'button[aria-label="Saved views"]',
      '.workspace-action',
    ].map((selector) => {
      const box = row.querySelector(selector)?.getBoundingClientRect()
      return box ? `${box.top}+${box.height}` : selector
    }),
  )

const grouping = (page: Page) => page.getByRole('button', { name: 'Grouping', exact: true })
const viewMenu = (page: Page) =>
  page.locator('.workspace-tools').getByRole('button', { name: VIEW })
async function groupFromKeyboard(page: Page, choice: string) {
  await viewMenu(page).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(grouping(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.getByRole('menuitemradio', { name: choice }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

test('the keyboard reaches every view control on the way from the search to the new task', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
  await expect(page.locator('.workspace-tools').getByRole('switch')).toHaveCount(0)
  // Individual grouping choices stay inside the menu.
  await expect(
    page.locator('.workspace-tools').getByRole('button', { name: GROUPING }),
  ).toHaveCount(0)
  // A preset was a toggle of its own in the row. The filter's toggles, which do stand on the
  // bar's line of state under it, are found pressed and not in production-filter.spec.ts.
  await expect(page.locator('.workspace-tools button[aria-pressed]')).toHaveCount(0)
  // Every control of the row stands at one top and one height.
  expect(new Set(await allOneRow(page)).size).toBe(1)

  // The search comes first, then the view.
  await page.locator('.workspace-tools input[role="combobox"]').focus()
  await page.keyboard.press('Tab')
  await expect(viewMenu(page)).toBeFocused()

  // A keyboard choice restores the grouping trigger. Tab continues in reading order.
  await groupFromKeyboard(page, 'By goal')
  await expect(grouping(page)).toBeFocused()
  await expect(page.locator('.board-lane').first()).toBeVisible()
  expect(new Set(await allOneRow(page)).size).toBe(1)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: /^Sort:/u })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Saved views' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('.workspace-action')).toBeFocused()
  await groupFromKeyboard(page, 'No grouping')
  await expect(page.locator('.board-lane')).toHaveCount(0)
  expect(new Set(await allOneRow(page)).size).toBe(1)
})

/** Every control of the bar as it is drawn: a choice of grouping may not move one of them. */
const barControls = (page: Page) =>
  page
    .locator(
      '[data-workspace-view], button[aria-label="Grouping"], button[aria-label^="Sort:"], button[aria-label="Saved views"], .filter-trigger, .filter-box, .workspace-action',
    )
    .evaluateAll((controls) =>
      controls
        .filter((control) => getComputedStyle(control).display !== 'none')
        .map((control) => {
          const box = control.getBoundingClientRect()
          return [control.className, box.left, box.top, box.width, box.height].join(' ')
        }),
    )

/** What marks a press beside the tones: drawn where a colour is not all that says so. */
const pressMark = (chip: Locator) =>
  chip.evaluate((node) => {
    const mark = getComputedStyle(node, '::after')
    return mark.content === 'none' ? 'none' : mark.blockSize
  })

for (const width of [1680, 1440, 1260, 1024, 996, 960, 900, 760, 700, 390]) {
  test(`a choice of grouping moves nothing in the bar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await installBackend(page)
    await serve(page)
    await openBoard(page, {})
    await expect(viewMenu(page)).toBeVisible()
    const resting = await barControls(page)
    await grouping(page).click()
    await page.getByRole('menuitemradio', { name: 'By goal' }).click()
    await expect(page.locator('.board-lane').first()).toBeVisible()
    expect(await barControls(page)).toEqual(resting)
    await grouping(page).click()
    await page.getByRole('menuitemradio', { name: 'No grouping' }).click()
    await expect(page.locator('.board-lane')).toHaveCount(0)
    expect(await barControls(page)).toEqual(resting)
  })
}

// What a pressed chip's press itself does: the operator on a filter chip, «=» to «≠».
test('a press on a chip’s operator does not change its size, and is more than a tone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, { labels: 'ui' })
  const operator = page.locator('.workspace-chips .filter-chip-operator').first()
  // The box round the sign, apart from the sign: «=» and «≠» are not one width, and
  // what a press may not add is room of its own, as a check would.
  const room = () =>
    operator.evaluate((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const box = node.getBoundingClientRect()
      return { around: box.width - range.getBoundingClientRect().width, height: box.height }
    })
  const resting = await room()
  await expect(operator).toHaveText('=')
  expect(await pressMark(operator)).toBe('none')
  await operator.click()
  await expect(operator).toHaveAttribute('aria-pressed', 'true')
  expect(await room()).toEqual(resting)
  await expect(operator).toHaveText('≠')
  expect(await pressMark(operator)).toBe('none')
})

test('a window of 1024px keeps the view menu’s word on the row, at the field’s height', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
  await expect(viewMenu(page)).toHaveText('Kanban', { useInnerText: true })
  const box = await viewMenu(page).boundingBox()
  expect(box?.height).toBe(36)
  const field = await page.locator('.filter-box').boundingBox()
  expect(box?.y).toBe(field?.y)
})

test('a chain’s section reaches its list with no chart in the way', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await installBackend(page)
  await serveChain(page, largeChainHere())
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  await showChain(page)
  const section = page.locator('.drawer section.chain')
  await expect(section).toBeVisible()
  // The blockers stand between the map and the list. The remaining figures, verdict,
  // action and heading still fit in the compact gap without the chart.
  const mapEnd = await section
    .locator('.branch-map')
    .evaluate((map) => map.getBoundingClientRect().bottom)
  const firstRow = await topOf(section.locator('.chain-row').first())
  const blockers = section.locator('.chain-blockers')
  await expect(blockers).toBeVisible()
  const bounds = await blockers.evaluate((node) => {
    const { top, bottom, height } = node.getBoundingClientRect()
    return { top, bottom, height }
  })
  expect(bounds.top).toBeGreaterThanOrEqual(mapEnd)
  expect(bounds.bottom).toBeLessThanOrEqual(firstRow)
  // A third grid item adds one row gap as well as the height of its panel.
  const gap = await section
    .locator('.chain-summary')
    .evaluate((summary) => Number.parseFloat(getComputedStyle(summary).rowGap))
  expect(firstRow - mapEnd - bounds.height - gap).toBeLessThanOrEqual(144)
  await expect(section.locator('.chain-chart')).toHaveCount(0)
  // The scope and the way to the graph ride one row, the tab's first, above the map.
  const scope = await section.locator('.chain-scope').boundingBox()
  const graph = await section.getByRole('button', { name: 'Show on graph' }).boundingBox()
  const mapTop = await section
    .locator('.branch-map')
    .evaluate((map) => map.getBoundingClientRect().top)
  expect(Math.abs((scope?.y ?? 0) - (graph?.y ?? Number.NaN))).toBeLessThanOrEqual(6)
  expect((scope?.y ?? 0) + (scope?.height ?? 0)).toBeLessThanOrEqual(mapTop)
  // One action away, and opened by the keyboard as by the pointer.
  const details = section.getByRole('button', { name: 'Chart and pace' })
  await details.focus()
  await page.keyboard.press('Enter')
  await expect(section.locator('.chain-chart')).toBeVisible()
  await expect(details).toHaveAttribute('aria-expanded', 'true')
})

test.describe('where nothing can hover', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('a goal’s row keeps its actions up, on a row of no more than two', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await installBackend(page)
    await serve(page)
    await openBoard(page)
    const head = page.locator('.lane-head').first()
    const card = page.getByRole('button', { name: 'Open MAIN-401' })
    await expect.poll(() => opacity(head.locator('.lane-actions'))).toBe(1)
    await expect(card).toBeVisible()
    await card.tap()
    await expect(page.locator('.drawer')).toBeVisible()
  })
})

test('reduced motion brings a row’s actions up at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page)
  const actions = page.locator('.lane-actions').first()
  const duration = await actions.evaluate((node) => getComputedStyle(node).transitionDuration)
  // The page's own rule for a reader who asked: no transition at all.
  expect(Number.parseFloat(duration)).toBe(0)
})
