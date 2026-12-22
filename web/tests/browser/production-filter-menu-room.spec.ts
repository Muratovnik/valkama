/**
 * The filter's menu on a space shaped as real ones are: every state category, every kind, a dozen
 * holders and sixty labels. It opens on the facets, which stand whole with nothing scrolled where
 * the window has their height, and on a shorter one scroll inside the window, each brought into
 * sight as the arrows reach it; the labels' step has how they combine in sight as it opens. The
 * menu is as tall as the window lets it be. A scenario of a few entries once passed while the
 * choice stood 37px below the menu on a real space.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { boxOf, field, menu, openFacet, openSpace } from './filterPage.ts'
import { onlyLabelSpace, realSpace, workflowOf } from './served/filter.ts'
import { test } from './test.ts'

async function openMenu(page: Page, width: number, height: number, states = 8) {
  await openSpace(page, { height, items: realSpace(), width, workflow: workflowOf(states) })
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
  await field(page).press('ArrowDown')
  await expect(menu(page)).toBeVisible()
}

/** The menu stepped into the labels. */
async function openLabels(page: Page, width: number, height: number, states = 8) {
  await openMenu(page, width, height, states)
  await openFacet(page, 'Label')
}

const labelGroup = (page: Page) => menu(page).getByRole('group', { name: 'Label', exact: true })
const head = (page: Page) => labelGroup(page).locator('.option-group-head')
const choices = (page: Page) => head(page).getByRole('option', { name: /^Labels: /u })

/** Which of these stand wholly on screen, inside the menu, with nothing drawn over them. */
function inSight(page: Page) {
  return head(page)
    .locator('.option-choice')
    .evaluateAll((parts) => {
      const list = parts[0]?.closest('[role="listbox"]')?.getBoundingClientRect()
      return parts.map((part) => {
        const { bottom, left, right, top } = part.getBoundingClientRect()
        const shown =
          list !== undefined &&
          top >= list.top &&
          bottom <= list.bottom &&
          bottom <= window.innerHeight &&
          part.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
        return `${part.textContent?.trim()}: ${shown ? 'in sight' : 'out of sight'}`
      })
    })
}

const ALL_IN_SIGHT = ['all: in sight', 'any: in sight']

/** The facets' step: seven conditions and seven facets, whatever the space holds. */
async function facetRows(page: Page) {
  const rows = menu(page).getByRole('option')
  await expect(rows).toHaveCount(14)
  return rows.all()
}

/** How far the facets' step scrolls. */
const overflow = (page: Page) =>
  menu(page).evaluate((node) => node.scrollHeight - node.clientHeight)

/** A state category once, however many states stand in it; then the labels with their choice. */
async function labelsCombine(page: Page, height: number) {
  const list = menu(page)
  // The scenario holds what a real space holds, or this says nothing.
  await openFacet(page, 'State')
  // The menu offers a state category once, however many states stand in it; and the way back.
  await expect(list.getByRole('option')).toHaveCount(9)
  await list.getByRole('option', { name: 'Back to the facets' }).click()
  await openFacet(page, 'Kind')
  await expect(list.getByRole('option')).toHaveCount(6)
  await list.getByRole('option', { name: 'Back to the facets' }).click()

  await openFacet(page, 'Label')
  await expect(labelGroup(page).locator('.option-row')).toHaveCount(60)
  expect(await list.evaluate((node) => node.scrollTop)).toBe(0)
  expect(await inSight(page)).toEqual(ALL_IN_SIGHT)
  // The menu stands inside the window and starts at the bar, whatever its height.
  const box = await boxOf(list)
  expect(box.y + box.height).toBeLessThanOrEqual(height)
  const bar = await boxOf(page.locator('.workspace-filter'))
  expect(box.y).toBeGreaterThanOrEqual(bar.y)
}

for (const [width, height] of [
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [390, 844],
]) {
  for (const states of [8, 16]) {
    test(`the facets stand whole and the labels can be seen to combine, nothing scrolled, ${states} states at ${width}x${height}`, async ({
      page,
    }) => {
      await openMenu(page, width, height, states)
      for (const row of await facetRows(page)) await expect(row).toBeInViewport({ ratio: 1 })
      expect(await overflow(page)).toBe(0)
      await labelsCombine(page, height)
    })
  }
}

// A window short enough that the first groups alone outrun it: the facets' fourteen rows do not
// fit under the bar, so the step scrolls inside the window instead.
for (const [width, height] of [
  [1280, 420],
  [390, 480],
]) {
  for (const states of [8, 16]) {
    test(`the facets come into sight as the arrows reach them and the labels can be seen to combine, ${states} states at ${width}x${height}`, async ({
      page,
    }) => {
      await openMenu(page, width, height, states)
      const rows = await facetRows(page)
      expect(await overflow(page), 'the facets outrun this window').toBeGreaterThan(0)
      const box = await boxOf(menu(page))
      expect(box.y + box.height).toBeLessThanOrEqual(height)
      await expect(rows[0]).toHaveAttribute('data-highlighted', 'true')
      await expect(rows[0]).toBeInViewport({ ratio: 1 })
      for (const [at, row] of rows.slice(1).entries()) {
        await page.keyboard.press('ArrowDown')
        await expect(row, `row ${at}`).toHaveAttribute('data-highlighted', 'true')
        await expect(row, `row ${at}`).toBeInViewport({ ratio: 1 })
      }
      await menu(page).evaluate((node) => {
        node.scrollTop = 0
      })
      await labelsCombine(page, height)
    })
  }
}

test('the menu takes the height the window has, and no more than its entries need', async ({
  page,
}) => {
  await openLabels(page, 1280, 800)
  const tall = await boxOf(menu(page))
  expect(tall.y + tall.height).toBeGreaterThan(760)

  await field(page).fill('label-0')
  // Typing returns to task search, with just the cross-project action.
  await expect(menu(page).getByRole('option')).toHaveCount(1)
  const short = await boxOf(menu(page))
  expect(short.height).toBeLessThan(tall.height)
  expect(short.y).toBe(tall.y)
})

test('a window made shorter while the menu is open keeps it inside, with the choice in sight', async ({
  page,
}) => {
  await openLabels(page, 1280, 800)
  await page.setViewportSize({ width: 1280, height: 480 })
  await expect.poll(async () => inSight(page)).toEqual(ALL_IN_SIGHT)
  const box = await boxOf(menu(page))
  expect(box.y + box.height).toBeLessThanOrEqual(480)
})

test('the choice is pressed where it waits, and nothing scrolls', async ({ page }) => {
  await openLabels(page, 1280, 800)
  const list = menu(page)
  // By the pointer where it stands: a locator's click first scrolls a sticky box to its own place.
  const { height, width, x, y } = await boxOf(choices(page).nth(1))
  await page.mouse.click(x + width / 2, y + height / 2)
  await expect(choices(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  expect(await list.evaluate((node) => node.scrollTop)).toBe(0)
  await expect(field(page)).toBeFocused()
})

test('the head does not hide the list: scrolled, the labels stand under it to the last', async ({
  page,
}) => {
  await openLabels(page, 1280, 800)
  const list = menu(page)
  const first = labelGroup(page).getByRole('option', { name: 'label-00', exact: true })
  const last = labelGroup(page).getByRole('option', { name: 'label-59', exact: true })

  await expect(first).toBeInViewport({ ratio: 1 })
  const row = await boxOf(first)
  const stood = await boxOf(head(page))
  expect(stood.y + stood.height).toBeLessThanOrEqual(row.y)

  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await expect(last).toBeInViewport({ ratio: 1 })
  const top = await boxOf(list)
  const pinned = await boxOf(head(page))
  expect(pinned.y).toBeLessThan(top.y + 8)
  expect(await inSight(page)).toEqual(ALL_IN_SIGHT)
})

test('walking down with the arrows, the highlighted row is never under the head', async ({
  page,
}) => {
  await openLabels(page, 1280, 420)
  await field(page).focus()
  for (let step = 0; step < 24; step += 1) {
    await page.keyboard.press('ArrowDown')
    const covered = await page.evaluate(() => {
      const row = document.querySelector('.filter-menu [data-highlighted]')
      const over = document.querySelector('.filter-menu .option-group-head:has(.option-choices)')
      const list = document.querySelector('.filter-menu')
      if (!row || !over || !list) return 'nothing to compare'
      const rowBox = row.getBoundingClientRect()
      if (rowBox.bottom > list.getBoundingClientRect().bottom + 1) return 'below the menu'
      if (over.contains(row)) return ''
      const overBox = over.getBoundingClientRect()
      return rowBox.bottom > overBox.top + 1 && rowBox.top < overBox.bottom - 1
        ? 'under the head'
        : ''
    })
    expect(covered, `step ${step}`).toBe('')
  }
})

test('a space with fewer than two labels has no choice', async ({ page }) => {
  await openSpace(page, {
    height: 420,
    items: onlyLabelSpace(),
    width: 1280,
    workflow: workflowOf(7),
  })
  await openFacet(page, 'Label')
  await expect(choices(page)).toHaveCount(0)
})

for (const width of [1280, 390]) {
  test(`at ${width}px a quick filter's count stands beside its label, not at the menu's edge`, async ({
    page,
  }) => {
    await openMenu(page, width, 800)
    const counted = menu(page).locator('.option-row:has(.option-detail)')
    // The scenario holds work in hand, or there is no count to place.
    await expect(counted).not.toHaveCount(0)
    const gaps = await counted.evaluateAll((rows) =>
      rows.map((row) => {
        // The words as drawn: a box grown to the row's end ends where the words do not.
        const words = document.createRange()
        words.selectNodeContents(row.querySelector('.option-text') ?? row)
        const count = row.querySelector('.option-detail')?.getBoundingClientRect()
        const gap = (count?.left ?? 0) - words.getBoundingClientRect().right
        return { gap, row: row.textContent?.trim() }
      }),
    )
    // The row's own gap: pushed to the far edge it stood 230px from its label at 1280.
    for (const { gap, row } of gaps) expect(gap, row).toBeCloseTo(8, 0)
  })
}
