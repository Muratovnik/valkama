/**
 * The Work filter in the built application: one row of controls and a head no
 * taller than 84px where the bar has room, a filter that survives a reload and
 * Back because the address holds it, the same token whichever way it was made, a
 * long filter said by one number and held whole by the panel, and the keyboard of
 * the bar — `/`, ↓, Enter, Escape one step at a time, and a Backspace that takes
 * out no filter, since none is in sight.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openBoard, openList, serve } from './boardPage.ts'
import { boxOf, expectFilters, openPanel } from './filterPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { placeCardRight } from './workspacePlacement.ts'

const board = serializePlatformRoute({ module_id: 'planning', scope: spaceScope })

/** The module state the address holds now. */
async function addressState(page: Page) {
  const url = new URL(page.url())
  return parsePlatformRoute(`${url.pathname}${url.search}`).state ?? {}
}

async function open(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height })
  await installBackend(page)
  await page.goto(board)
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
}

const field = (page: Page) => page.getByRole('combobox', { name: 'Filter work' })
/** The way to the first match, which a filtered board offers on the line under the bar's row. */
const first = (page: Page) => page.getByRole('button', { name: /^First · /u })

/** Whether the words are drawn, and not kept for a screen reader in a box a pixel wide. */
async function isDrawn(words: Locator) {
  const { height, width } = await boxOf(words)
  return width > 1 && height > 1
}

for (const width of [1440, 1024]) {
  test(`the bar is one row of controls and at most 84px tall at ${width}px`, async ({ page }) => {
    await open(page, width)
    const geometry = await page.locator('.workspace-head').evaluate((head) => {
      const tools = [...head.querySelectorAll<HTMLElement>('.workspace-tools > *')].filter(
        (element) => element.offsetParent !== null,
      )
      const boxes = tools.map((element) => element.getBoundingClientRect())
      return {
        height: head.getBoundingClientRect().height,
        oneLine:
          Math.max(...boxes.map((box) => box.top)) < Math.min(...boxes.map((box) => box.bottom)),
        tools: boxes.length,
        end: Math.max(...boxes.map((box) => box.right)),
      }
    })
    expect(geometry.tools, 'the controls of the row').toBeGreaterThan(1)
    expect(geometry.oneLine, 'one row of controls').toBe(true)
    expect(geometry.height).toBeLessThanOrEqual(84)
    // The field has room for its whole hint here.
    await expect(field(page)).toHaveAttribute('placeholder', 'Search by reference or title')
    // The one primary action ends the row.
    const primary = await page.getByRole('button', { name: 'New task', exact: true }).boundingBox()
    expect(Math.abs((primary?.x ?? 0) + (primary?.width ?? 0) - geometry.end)).toBeLessThanOrEqual(
      0.5,
    )
    // A filter adds one line under the row, the way to its first match, and a longer one adds
    // nothing more.
    const height = () =>
      page.locator('.workspace-head').evaluate((head) => head.getBoundingClientRect().height)
    await field(page).fill('MAIN')
    await expect(first(page)).toBeVisible()
    const filtered = await height()
    expect(filtered).toBeGreaterThan(geometry.height)
    expect(filtered).toBeLessThanOrEqual(84)
    await field(page).fill('MAIN-26')
    await expect(first(page)).toBeVisible()
    expect(await height()).toBe(filtered)
    await expectNoSilentClipping(page, `Work bar at ${width}px`)
  })
}

test('on a phone Tab walks the bar’s two rows as they stand', async ({ page }) => {
  await open(page, 390)
  await field(page).focus()
  const stops = [await page.locator(':focus').boundingBox()]
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press('Tab')
    stops.push(await page.locator(':focus').boundingBox())
  }
  const middles = stops.map((box) => Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2))
  // The search and the new task on the first row, then the view and what follows on the second.
  expect(new Set(middles).size).toBe(2)
  expect(middles).toEqual([...middles].toSorted((a, b) => a - b))
  expect(middles[1]).toBe(middles[0])
})

test('the board says nothing of goals and other spaces unasked, and gives the line to its columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
  const head = page.locator('.workspace-head')
  const columns = page.locator('.work-item-board')
  const between = async () => {
    const [bar, board] = await Promise.all([
      page.locator('.workspace-tools').boundingBox(),
      columns.boundingBox(),
    ])
    return Math.round((board?.y ?? 0) - (bar?.y ?? 0) - (bar?.height ?? 0))
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(head).not.toContainText(/outside columns|other spaces/u)
    // The row of controls is all the bar draws, so the board starts one step under it.
    expect(await between(), `at ${width}px`).toBe(20)
  }
  // A filter offers the way to its first match, in a line of its own.
  await field(page).fill('board')
  await field(page).press('Escape')
  await expect(first(page)).toBeVisible()
  expect(await between()).toBeGreaterThan(28)
})

test('a filter’s counts are drawn over the list, which says none, and only read out over the board', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  const figures = page.locator('.workspace-figures')
  const drawn = () => isDrawn(figures)
  await openList(page)
  await expect(figures).toContainText('open of')
  expect(await drawn(), 'a list nothing narrows').toBe(false)
  await field(page).fill('board')
  await expect(figures).toContainText(/\d+ of \d+ open/u)
  await expect.poll(drawn, 'a filtered list').toBe(true)

  await openBoard(page, { query: 'board' })
  await expect(figures).toContainText(/\d+ of \d+ open/u)
  expect(await drawn(), 'a filtered board').toBe(false)
})

test('a filter survives a reload and Back, because the address holds it', async ({ page }) => {
  await open(page)
  await field(page).press('ArrowDown')
  await page.getByRole('option', { name: 'Label', exact: true }).click()
  await page.getByRole('option', { name: 'phase-1' }).click()
  await page.keyboard.press('Escape')
  await field(page).fill('MAIN-26')
  await expectFilters(page, 1)
  await expect.poll(() => addressState(page)).toEqual({ query: 'MAIN-26', labels: 'phase-1' })
  await expect(page.locator('.workspace-figures')).toContainText('1 of')

  await page.reload()
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
  await expectFilters(page, 1)
  await expect(field(page)).toHaveValue('MAIN-26')
  await expect(page.locator('.work-item-tile')).toHaveCount(1)

  await page.locator('.work-item-tile').first().click()
  const card = page.locator('[data-workspace-card]')
  await expect(card).toBeVisible()
  await placeCardRight(page)
  await page.goBack()
  await expect(card).toBeVisible()
  await expect(page.locator('[data-workspace-panel]').filter({ has: card })).toHaveAttribute(
    'data-workspace-active',
    'false',
  )
  await expect(page.locator('[data-workspace-panel]').filter({ has: field(page) })).toHaveAttribute(
    'data-workspace-active',
    'true',
  )
  await expect(field(page)).toHaveValue('MAIN-26')
  await expect.poll(() => addressState(page)).toEqual({ query: 'MAIN-26', labels: 'phase-1' })
  await expectFilters(page, 1)
  await expect(page.locator('.work-item-tile')).toHaveCount(1)
})

test('a former preset is a condition of the menu, and makes the filter it made', async ({
  page,
}) => {
  await open(page)
  // Nothing beside the field stands for it any more.
  await expect(
    page.getByRole('button', { name: /^(Assigned|Has a holder|Has an assignee)/u }),
  ).toHaveCount(0)
  await field(page).press('ArrowDown')
  await page.getByRole('option', { name: /^Has an assignee/u }).click()
  await expect.poll(() => addressState(page)).toEqual({ held: true })
  await expectFilters(page, 1)
  await page.getByRole('option', { name: /^Has an assignee/u }).click()
  await expect.poll(() => addressState(page)).toEqual({})
  await expectFilters(page, 0)
})

test('the bar’s keyboard: `/`, ↓ and Enter, Escape one step at a time, and Backspace', async ({
  page,
}) => {
  await open(page)
  await page.locator('.workspace-stage').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press('/')
  await expect(field(page)).toBeFocused()

  await page.getByRole('option', { name: 'Label', exact: true }).click()
  await page.getByRole('option', { name: 'phase-1', exact: true }).click()
  await expectFilters(page, 1)
  await expect(field(page)).toHaveValue('')

  // Escape: the menu, then the text, then the field — and never the page behind.
  await page.keyboard.type('phase')
  await expect(field(page)).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(field(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(field(page)).toHaveValue('phase')
  await page.keyboard.press('Escape')
  await expect(field(page)).toHaveValue('')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(field(page)).not.toBeFocused()
  await expectFilters(page, 1)

  // No filter is in sight at the start of the text: ← stays there, and Backspace takes out the
  // text it stands after and never a filter.
  await field(page).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('p')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(field(page)).toHaveValue('')
  await expectFilters(page, 1)
  await expect.poll(() => addressState(page)).toEqual({ labels: 'phase-1' })
})

/**
 * A long filter is one number on the button, and the panel holds every value of it on screen.
 * The chips once ran on under the workspace's clip, where no wheel or swipe reached them, and
 * one taking focus there scrolled the whole workspace aside, board and all.
 */
for (const width of [1440, 1024, 390]) {
  test(`every value of a long filter stands inside the panel, and the keyboard walks them in place, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await installBackend(page)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        state: {
          cat: 'triage,deferred,ready,active,review,blocked,completed,cancelled',
          kind: 'bug,task,goal,improvement,stage',
          pri: 'low,medium,high,urgent',
        },
      }),
    )
    await expectFilters(page, 17)
    await expectNoSilentClipping(page, `Work bar with 17 filters at ${width}px`)
    const panel = await openPanel(page)
    const chosen = panel.getByRole('button', { pressed: true })
    await expect(chosen).toHaveCount(17)
    const { width: room, x: left } = await boxOf(panel)
    for (const chip of await chosen.all()) {
      const { width: wide, x } = await boxOf(chip)
      expect(x).toBeGreaterThanOrEqual(left)
      expect(x + wide).toBeLessThanOrEqual(left + room)
    }
    await expectNoSilentClipping(page, `Filters with 17 chosen at ${width}px`)

    // From the first state to the last priority by Tab, the kinds' and priorities' names between.
    await chosen.first().focus()
    for (let step = 1; step < 17 + 2; step += 1) await page.keyboard.press('Tab')
    await expect(chosen.last()).toBeFocused()
    await expect(chosen.last()).toBeInViewport({ ratio: 1 })
    const shell = page.locator('.planning-workspace-shell')
    expect(await shell.evaluate((node) => [node.scrollLeft, node.scrollTop])).toEqual([0, 0])

    // Each one turns where it stands: shut out, and out.
    await page.keyboard.press('Enter')
    await expect(chosen).toHaveCount(17)
    await page.keyboard.press('Enter')
    await expect(chosen).toHaveCount(16)
    await panel.getByRole('button', { name: 'Apply', exact: true }).click()
    await expectFilters(page, 16)
  })
}

test('on a phone the view, the search and the create action stand in one row over the filters', async ({
  page,
}) => {
  await open(page, 390, 844)
  const first = await page
    .locator('.workspace-filter, [data-workspace-view], .filter-trigger, .workspace-action')
    .evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect()
        return { bottom: box.bottom, left: box.left, right: box.right, top: box.top }
      }),
    )
  expect(first).toHaveLength(4)
  // As they stand in the document: the view, the search, the filters and the action.
  const [view, search, filters, create] = first
  expect(create.top).toBe(search.top)
  expect(view.top).toBe(search.top)
  expect(view.right).toBeLessThan(search.left)
  expect(filters.top).toBeGreaterThanOrEqual(search.bottom)
  await field(page).press('ArrowDown')
  await page.getByRole('option', { name: 'Label', exact: true }).click()
  await page.getByRole('option', { name: 'phase-1' }).click()
  await page.keyboard.press('Escape')
  await expectFilters(page, 1)
  await expectNoSilentClipping(page, 'Work bar at 390px')
})

for (const width of [312, 390]) {
  test(`the clear button leaves a whole reference readable at ${width}px`, async ({ page }) => {
    await open(page, width, 844)
    const input = field(page)
    const clear = page.getByRole('button', { name: 'Clear the text' })
    const excess = () => input.evaluate((box) => box.scrollWidth - box.clientWidth)
    await input.fill('MAIN-264')
    await input.press('Escape')
    await expect(clear).toBeVisible()
    await expect(input).toHaveValue('MAIN-264')
    await expect.poll(excess).toBe(0)
    await input.press('Tab')
    await expect(input).not.toBeFocused()
    expect(await excess()).toBe(0)

    // A longer value stays editable in full. At rest its prefix cannot pass for a shorter id.
    const long = 'MAIN-2641 Inspect the new eastern entrance and restore the old gate'
    await input.fill(long)
    await input.press('Escape')
    await input.press('Tab')
    await expect(input).not.toBeFocused()
    await expect(input).toHaveValue(long)
    expect(await excess()).toBeGreaterThan(0)
    await expect(input).toHaveCSS('text-overflow', 'ellipsis')
    await clear.click()
    await expect(input).toHaveValue('')
  })
}

test('on a phone the field’s hint fits it, and a filter turned on moves none of the controls', async ({
  page,
}) => {
  await open(page, 390, 844)
  // The field shares its row with the view and the one action, and the filters stand under it.
  await expect(field(page)).toHaveAttribute('placeholder', 'Search by reference or title')
  await expect(field(page)).toHaveAccessibleName('Filter work')
  const hint = await field(page).evaluate((input: HTMLInputElement) => {
    const style = getComputedStyle(input)
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return { text: Number.NaN, room: 0 }
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    return {
      text: context.measureText(input.placeholder).width,
      room:
        input.clientWidth -
        Number.parseFloat(style.paddingInlineStart) -
        Number.parseFloat(style.paddingInlineEnd),
    }
  })
  expect(hint.text, JSON.stringify(hint)).toBeLessThanOrEqual(hint.room)
  const line = async () =>
    page.locator('.workspace-head').evaluate((head) => {
      const box = (selector: string) =>
        head.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect()
      return {
        height: head.getBoundingClientRect().height,
        field: box('.workspace-filter').toJSON(),
        view: box('[data-workspace-view]').toJSON(),
        filters: box('.filter-trigger').toJSON(),
      }
    })
  const resting = await line()
  expect(resting.view.top).toBe(resting.field.top)
  expect(resting.field.left).toBeGreaterThan(resting.view.right)
  expect(resting.filters.top).toBeGreaterThanOrEqual(resting.field.bottom)
  expect(resting.height).toBeLessThanOrEqual(100)
  // The way to what the text finds takes a line under both rows.
  await field(page).fill('MAIN')
  await expect(first(page)).toBeVisible()
  const filtered = await line()
  expect(filtered.field).toEqual(resting.field)
  expect(filtered.view).toEqual(resting.view)
  expect(filtered.filters).toEqual(resting.filters)
  const { y } = await boxOf(first(page))
  expect(y).toBeGreaterThanOrEqual(filtered.filters.bottom)
  // One line of a press's height and the step over it.
  expect(filtered.height - resting.height).toBeLessThanOrEqual(8 + 44)
  await expectNoSilentClipping(page, 'Work bar at 390px with a filter')
})

/**
 * A press on a value changes no box: chosen draws its outline inside the chip and shut out a line
 * through its words. A check set beside the words made a chip 18px wider, and the row moved.
 */
for (const width of [1280, 390])
  test(`the three states of a value keep every chip in place, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await installBackend(page)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
      }),
    )
    const panel = await openPanel(page)
    // Every value the panel offers, wherever its facet stands.
    const boxes = () =>
      panel.locator('button[aria-pressed]').evaluateAll((nodes) =>
        nodes.map((node) => {
          const { height, left, top, width: wide } = node.getBoundingClientRect()
          return { height, left, top, width: wide }
        }),
      )
    const chip = panel.getByRole('button', { name: /^Bug(?:, excluded)?$/u })
    await chip.scrollIntoViewIfNeeded()
    const resting = await boxes()
    expect(resting.length).toBeGreaterThan(17)
    for (const [pressed, name] of [
      ['true', 'Bug'],
      ['true', 'Bug, excluded'],
      ['false', 'Bug'],
    ] as const) {
      await chip.click()
      await expect(chip).toHaveAttribute('aria-pressed', pressed)
      await expect(chip).toHaveAccessibleName(name)
      expect(await boxes(), `${name}, pressed ${pressed}`).toEqual(resting)
    }
  })
