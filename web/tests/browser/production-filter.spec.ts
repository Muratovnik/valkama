/**
 * The Work filter in the built application: one row of controls and a head no
 * taller than 84px where the bar has room, a filter that survives a reload and
 * Back because the address holds it, the same token whichever way it was made,
 * and the keyboard of the bar — `/`, ↓, Enter, Escape one step at a time, ←
 * to the chips and Backspace out of them.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openBoard, serve } from './boardPage.ts'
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
/** The board's grouping, chosen in the Kanban menu. */
async function group(page: Page, choice: 'By goal' | 'No grouping') {
  await page.getByRole('button', { name: 'View: Kanban · Sort', exact: true }).click()
  await page.getByRole('menuitemradio', { name: choice }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}
const chips = (page: Page) => page.locator('.workspace-chips .filter-chip')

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
    await expect(field(page)).toHaveAttribute('placeholder', 'Filter: reference, title…')
    // The one primary action ends the row.
    const primary = await page.getByRole('button', { name: 'New task', exact: true }).boundingBox()
    expect(Math.abs((primary?.x ?? 0) + (primary?.width ?? 0) - geometry.end)).toBeLessThanOrEqual(
      0.5,
    )
    // A filter does not make the bar taller.
    await field(page).fill('MAIN')
    await expect(page.locator('.workspace-figures')).toContainText('Reset')
    const filtered = await page.locator('.workspace-head').boundingBox()
    expect(filtered?.height).toBe(geometry.height)
    await expectNoSilentClipping(page, `Work bar at ${width}px`)
  })
}

test('the board explains containers outside columns at wide and phone widths', async ({ page }) => {
  // The board's own fixture has goals to draw as rows; the flat board is the start.
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
  const rows = page.locator('.workspace-rows')
  await expect(rows).toBeVisible()
  await expect(rows).toContainText('Goals and stages outside columns:')
  await group(page, 'By goal')
  await expect(rows).toBeVisible()
  await expect(rows).toContainText('Goals and stages outside columns:')
  await group(page, 'No grouping')
  await expect(rows).toBeVisible()
  // The explanation remains available when the line wraps on a phone.
  await page.setViewportSize({ width: 390, height: 844 })
  await group(page, 'By goal')
  await expect(page.locator('.workspace-figures')).toBeVisible()
  await expect(rows).toBeVisible()
  await expectNoSilentClipping(page, 'Board population at 390px')
})

test('a filter survives a reload and Back, because the address holds it', async ({ page }) => {
  await open(page)
  await field(page).press('ArrowDown')
  await page.getByRole('option', { name: 'Label', exact: true }).click()
  await page.getByRole('option', { name: 'phase-1' }).click()
  await page.keyboard.press('Escape')
  await field(page).fill('MAIN-26')
  await expect(chips(page)).toHaveText(['Label: phase-1'])
  await expect.poll(() => addressState(page)).toEqual({ query: 'MAIN-26', labels: 'phase-1' })
  await expect(page.locator('.workspace-figures')).toContainText('1 of')

  await page.reload()
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
  await expect(chips(page)).toHaveText(['Label: phase-1'])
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
  await expect(chips(page)).toHaveText(['Label: phase-1'])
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
  await expect(chips(page)).toHaveText(['Has an assignee'])
  await page.getByRole('option', { name: /^Has an assignee/u }).click()
  await expect.poll(() => addressState(page)).toEqual({})
  await expect(chips(page)).toHaveCount(0)
})

test('the bar’s keyboard: `/`, ↓ and Enter, Escape one step at a time, ← and Backspace', async ({
  page,
}) => {
  await open(page)
  await page.locator('.workspace-stage').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press('/')
  await expect(field(page)).toBeFocused()

  await page.getByRole('option', { name: 'Label', exact: true }).click()
  await page.getByRole('option', { name: 'phase-1', exact: true }).click()
  await expect(chips(page)).toHaveText(['Label: phase-1'])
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
  await expect(chips(page)).toHaveText(['Label: phase-1'])

  // ← from the start of the text reaches the chips; Backspace takes one out.
  await field(page).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(chips(page).last()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Backspace')
  await expect(chips(page)).toHaveCount(0)
  await expect.poll(() => addressState(page)).toEqual({})
})

/**
 * A filter of more values than one line holds keeps every chip on screen. The row
 * used to run on under the workspace's clip, where no wheel or swipe reached it, and
 * a chip taking focus there scrolled the whole workspace aside, board and all.
 */
for (const width of [1440, 1024, 390]) {
  test(`every chip of a long filter stands on screen, and the keyboard walks them in place, at ${width}px`, async ({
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
    await expect(chips(page)).toHaveCount(17)
    const outside = () =>
      chips(page).evaluateAll((list) =>
        list
          .filter((chip) => {
            const { left, right } = chip.getBoundingClientRect()
            return left < 0 || right > document.documentElement.clientWidth
          })
          .map((chip) => chip.textContent),
      )
    expect(await outside()).toHaveLength(0)
    await expectNoSilentClipping(page, `Work bar with 17 chips at ${width}px`)

    await field(page).focus()
    await page.keyboard.press('ArrowLeft')
    await expect(chips(page).last()).toBeFocused()
    for (let step = 1; step < 17; step += 1) await page.keyboard.press('ArrowLeft')
    await expect(chips(page).first()).toBeFocused()
    const shell = page.locator('.planning-workspace-shell')
    expect(await shell.evaluate((node) => [node.scrollLeft, node.scrollTop])).toEqual([0, 0])

    // Each one takes itself out from where it stands.
    await page.keyboard.press('Backspace')
    await expect(chips(page)).toHaveCount(16)
    expect(await outside()).toHaveLength(0)
  })
}

test('on a phone the view menu, scope, the filter and the action share the first line', async ({
  page,
}) => {
  await open(page, 390, 844)
  const first = await page
    .locator(
      '[data-workspace-view], [data-scope-choice="board"], .workspace-filter, .workspace-action',
    )
    .evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom }
      }),
    )
  expect(first).toHaveLength(4)
  // One line: each starts above where every other ends.
  expect(Math.max(...first.map((box) => box.top))).toBeLessThan(
    Math.min(...first.map((box) => box.bottom)),
  )
  await field(page).press('ArrowDown')
  await page.getByRole('option', { name: 'Label', exact: true }).click()
  await page.getByRole('option', { name: 'phase-1' }).click()
  await page.keyboard.press('Escape')
  await expect(chips(page)).toHaveText(['Label: phase-1'])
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

test('on a phone the field’s hint fits it, and a filter turned on does not make the bar taller', async ({
  page,
}) => {
  await open(page, 390, 844)
  // The whole hint was cut to half a word; the short one fits, and the
  // field's name stays whole.
  await expect(field(page)).toHaveAttribute('placeholder', 'Filter')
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
  // The quick controls have a line between search and counts.
  const line = async () =>
    page.locator('.workspace-head').evaluate((head) => {
      const box = (selector: string) =>
        head.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect()
      return {
        height: head.getBoundingClientRect().height,
        rowBottom: box('.workspace-filter').bottom,
        quickTop: box('.workspace-quick').top,
        quickBottom: box('.workspace-quick').bottom,
        figuresTop: box('.workspace-figures').top,
      }
    })
  const resting = await line()
  expect(resting.quickTop).toBeGreaterThanOrEqual(resting.rowBottom)
  expect(resting.quickBottom - resting.quickTop).toBeLessThanOrEqual(44)
  expect(resting.height - (resting.quickBottom - resting.rowBottom)).toBeLessThanOrEqual(100)
  expect(resting.figuresTop).toBeGreaterThanOrEqual(resting.quickBottom)
  // A filter's reset rides the counts' line without another line, so the work
  // does not move as a filter turns on.
  await field(page).fill('MAIN')
  await expect(page.locator('.workspace-figures')).toContainText('Reset')
  const filtered = await line()
  expect(filtered.height).toBe(resting.height)
  expect(filtered.figuresTop).toBe(resting.figuresTop)
  await expectNoSilentClipping(page, 'Work bar at 390px with a filter')
})

/**
 * A press on a chip's operator keeps the toggle's box and its chip's words where they were. «≠»
 * is wider than «=» in the font, and the toggle drawn round whichever sign it showed grew by that
 * much on a press (31.16 to 32.61px), pushing its chip's words aside. The words themselves then
 * say «not», which may widen the chip and move what follows it; what stands before it, the
 * toggle and the start of its words hold still. One value a facet, so nothing changes order.
 */
for (const width of [1280, 390])
  test(`a press on a chip’s operator keeps the toggle’s width and its chip in place, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await installBackend(page)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        state: { kind: 'bug', pri: 'low' },
      }),
    )
    await expect(chips(page)).toHaveCount(2)
    const operators = page.locator('.workspace-chips .filter-chip-operator')
    // The boxes in the order they stand: each chip's toggle, then its words.
    const line = () =>
      page.locator('.workspace-chips').evaluate((list) =>
        [...list.querySelectorAll('.filter-chip-operator, .filter-chip')].map((node) => {
          const box = node.getBoundingClientRect()
          return { left: box.left, top: box.top, width: box.width }
        }),
      )
    const resting = await line()
    expect(resting).toHaveLength(4)

    for (const index of [0, 1]) {
      await operators.nth(index).click()
      await expect(operators.nth(index)).toHaveAttribute('aria-pressed', 'true')
      const pressed = await line()
      // Up to and including the toggle every box is where it was, and its words start there too.
      const still = 2 * index + 1
      expect(pressed.slice(0, still), `toggle ${index + 1} pressed`).toEqual(
        resting.slice(0, still),
      )
      expect(pressed[still]?.left, `chip ${index + 1}'s words`).toBe(resting[still]?.left)
      await operators.nth(index).click()
      await expect(operators.nth(index)).toHaveAttribute('aria-pressed', 'false')
      expect(await line()).toEqual(resting)
    }
  })
