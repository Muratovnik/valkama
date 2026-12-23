/**
 * Labels combine as the reader says: «all» narrows with each label, «any» lets through work
 * that carries one of them. Every view reads the same answer, the choice is offered once two
 * labels are picked, the address keeps it only when it is «any», and the reset takes it out.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { centre } from './boardPage.ts'
import { installDiscussionBackend } from './discussionBackend.ts'
import {
  addressState,
  allOf,
  anyOf,
  boxOf,
  expectFilters,
  field,
  filtersButton,
  menu,
  menuLabels,
  openFacet,
  openPanel,
  openSpace,
  resetFilters,
  shownTiles,
} from './filterPage.ts'
import { spaceScope } from './planningFixtures.ts'
import { labelledSpace, oneLabelSpace, sixtyLabelSpace } from './served/filter.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const pick = (page: Page, label: string) =>
  page.getByRole('option', { name: label, exact: true }).click()

const placeOf = (page: Page, label: string) =>
  centre(menu(page).getByRole('option', { name: label, exact: true }))

/** The row the field names as active, the one a screen reader is told of. */
async function active(page: Page) {
  const id = await field(page).getAttribute('aria-activedescendant')
  return page.locator(`[id="${id}"]`)
}

/**
 * ↓ from the field to the labels' row, into it, and on until the highlight stands on «all». The
 * first bound is the conditions and the facets over the labels' row, with room to spare.
 */
async function walkToChoice(page: Page) {
  for (let step = 0; step < 20; step += 1) {
    await page.keyboard.press('ArrowDown')
    const row = await active(page)
    const text = await row.textContent()
    if (text?.trim() === 'Label') break
  }
  await page.keyboard.press('Enter')
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press('ArrowDown')
    const row = await active(page)
    if ((await row.getAttribute('aria-label')) === 'With all the labels') return
  }
  throw new Error('the arrows never reach the choice')
}

async function openLabels(page: Page, width: number, height = 900) {
  await openSpace(page, { width, height })
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
  await openFacet(page, 'Label')
}

/** The board with `ui` and `board` picked from the menu, which stays open. */
async function bothPicked(page: Page, width = 1440) {
  await openLabels(page, width)
  await pick(page, 'ui')
  await pick(page, 'board')
  await expectFilters(page, 2)
}

test('all by default: each label narrows', async ({ page }) => {
  await bothPicked(page)
  await expect(allOf(page)).toHaveAttribute('aria-selected', 'true')
  await expect(anyOf(page)).toHaveAttribute('aria-selected', 'false')
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402'])
  await expect(page.locator('.workspace-figures')).toContainText('1 of')
  await expect.poll(() => addressState(page)).toEqual({ view: 'kanban', labels: 'ui,board' })
})

test('any: one of them will do, and the counts follow', async ({ page }) => {
  await bothPicked(page)
  await anyOf(page).click()
  await expect(anyOf(page)).toHaveAttribute('aria-selected', 'true')
  await expect(allOf(page)).toHaveAttribute('aria-selected', 'false')
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403', 'MAIN-404'])
  await expect(page.locator('.workspace-figures')).toContainText('3 of')
  // Every label is still offered, in the same order, in either reading.
  expect(await menuLabels(page)).toEqual(['+board', '+ui', 'api'])
  await expect(field(page)).toBeFocused()

  await allOf(page).click()
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402'])
  await expect.poll(() => addressState(page)).toEqual({ view: 'kanban', labels: 'ui,board' })
})

test('one label has nothing to combine with, and taking one out keeps the reading', async ({
  page,
}) => {
  await openLabels(page, 1440)
  await expect(allOf(page)).toHaveCount(0)
  await pick(page, 'ui')
  await expectFilters(page, 1)
  await expect(allOf(page)).toHaveCount(0)
  await expect(anyOf(page)).toHaveCount(0)
  await pick(page, 'board')
  await anyOf(page).click()
  await pick(page, 'board')
  await expectFilters(page, 1)
  await expect(anyOf(page)).toHaveCount(0)
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
  await pick(page, 'board')
  await expect(anyOf(page)).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403', 'MAIN-404'])
})

test('the address holds any only, a reload keeps it, and an old link reads as all', async ({
  page,
}) => {
  await bothPicked(page)
  await anyOf(page).click()
  await expect.poll(() => addressState(page)).toEqual({ view: 'kanban', labels: '%any,ui,board' })
  await page.reload()
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403', 'MAIN-404'])
  await openFacet(page, 'Label')
  await expect(anyOf(page)).toHaveAttribute('aria-selected', 'true')

  await openSpace(page, { state: { labels: 'ui,board' } })
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402'])
  await openFacet(page, 'Label')
  await expect(allOf(page)).toHaveAttribute('aria-selected', 'true')
})

test('the reset takes the reading out with the labels', async ({ page }) => {
  await bothPicked(page)
  await anyOf(page).click()
  await page.keyboard.press('Escape')
  await resetFilters(page).click()
  await expect.poll(() => addressState(page)).toEqual({ view: 'kanban' })
  await expectFilters(page, 0)
  await expect(filtersButton(page)).toBeFocused()
  await openFacet(page, 'Label')
  expect(await menuLabels(page)).toEqual(['board', 'ui', 'api'])
  await pick(page, 'ui')
  await pick(page, 'board')
  await expect(allOf(page)).toHaveAttribute('aria-selected', 'true')
})

test('the list reads the same answer', async ({ page }) => {
  await openSpace(page, { state: { view: 'list', labels: '%any,ui,board' } })
  await expect(page.locator('.work-item-list tbody tr')).toHaveCount(3)
  await openFacet(page, 'Label')
  await expect(anyOf(page)).toHaveAttribute('aria-selected', 'true')
  await allOf(page).click()
  await expect(page.locator('.work-item-list tbody tr')).toHaveCount(1)
})

test('the graph reads the same answer', async ({ page }) => {
  await openSpace(page, { state: { view: 'graph', labels: '%any,ui,board' } })
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  const card = (reference: string) =>
    page.locator('.flow-node-card .flow-node-id').getByText(reference, { exact: true })
  await expect(card('MAIN-403')).toBeVisible()
  await expect(card('MAIN-404')).toBeVisible()
  await openFacet(page, 'Label')
  await allOf(page).click()
  await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy', 'true')
  await expect(card('MAIN-402')).toBeVisible()
  await expect(card('MAIN-403')).toHaveCount(0)
  await expect(card('MAIN-404')).toHaveCount(0)
})

test('a label pressed on a tile joins in the reading in force', async ({ page }) => {
  await openSpace(page, { state: { labels: '%any,ui' } })
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
  const held = page.locator('[data-reference="MAIN-402"]')
  await held.locator('.label-chip', { hasText: 'board' }).click()
  await expectFilters(page, 2)
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403', 'MAIN-404'])
  expect(addressState(page)).toMatchObject({ labels: '%any,ui,board' })
})

test('a label pressed in a card joins in the reading in force', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 })
  await installDiscussionBackend(page)
  // «Any», left in force by a pair since taken apart.
  await page.goto(
    serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state: { labels: '%any' } }),
  )
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const label = (name: string) =>
    visibleCard(page).getByRole('button', { name: `Filter: label ${name}`, exact: true })
  await label('platform').click()
  await expect(field(page)).toBeVisible()
  await expectFilters(page, 1)
  await expect.poll(() => addressState(page)).toMatchObject({ labels: '%any,platform' })
  await page.goBack()
  await label('phase-1').click()
  await expect(field(page)).toBeVisible()
  await expectFilters(page, 2)
  await expect.poll(() => addressState(page)).toMatchObject({ labels: '%any,platform,phase-1' })
})

test('the keyboard reaches the choice along the arrows, and a screen reader hears it', async ({
  page,
}) => {
  await openSpace(page, { state: { labels: 'ui,board' } })
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402'])
  await field(page).focus()
  await walkToChoice(page)
  await expect(await active(page)).toHaveAccessibleName('With all the labels')
  await expect(await active(page)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(await active(page)).toHaveAccessibleName('With any of the labels')
  await page.keyboard.press('Enter')
  await expect(await active(page)).toHaveAttribute('aria-selected', 'true')
  await expect(field(page)).toBeFocused()
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403', 'MAIN-404'])
  // Next along the walk are the labels themselves.
  await page.keyboard.press('ArrowDown')
  await expect(await active(page)).toHaveText('board')
  await page.keyboard.press('Enter')
  await expectFilters(page, 1)
  await expect.poll(() => addressState(page)).toMatchObject({ labels: '%any,ui' })
})

for (const [width, height] of [
  [1280, 720],
  [390, 844],
  [320, 568],
]) {
  test(`at ${width} a panel search and several picks do not change the board until Apply`, async ({
    page,
  }) => {
    // Sixty labels, so the group is folded and looks its values up: 402 carries the first
    // twenty of them, 403 the next.
    await openSpace(page, {
      width,
      height,
      items: sixtyLabelSpace(),
      state: { query: 'MAIN', labels: 'label-00' },
    })
    const dialog = await openPanel(page)
    await expect(dialog.getByRole('button', { name: 'Apply' })).toBeInViewport({ ratio: 1 })
    // A folded group says how many of its values are chosen.
    await dialog.getByRole('button', { name: 'Label 1', exact: true }).click()
    const search = dialog.getByRole('searchbox', { name: 'Name of the label' })
    await search.fill('label-20')
    const label = dialog.getByRole('button', { name: 'label-20', exact: true })
    await label.focus()
    await page.keyboard.press('Enter')
    await expect(label).toBeFocused()
    await expect(label).toHaveAttribute('aria-pressed', 'true')
    await dialog.getByRole('button', { name: 'With any of the labels' }).click()
    await expect(search).toHaveValue('label-20')
    await expect
      .poll(() => addressState(page))
      .toEqual({ view: 'kanban', query: 'MAIN', labels: 'label-00' })
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await expect(filtersButton(page)).toBeFocused()
    await expect(field(page)).toHaveValue('MAIN')
    await expectFilters(page, 2)
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
    await openPanel(page)
    await dialog.getByRole('button', { name: 'Waiting for my answer' }).click()
    await page.keyboard.press('Escape')
    await expect(filtersButton(page)).toBeFocused()
    await expect(filtersButton(page)).toHaveAccessibleName('Filters, 2 on')
    await expect(filtersButton(page)).toHaveAccessibleDescription('Unapplied filters')
  })
}

test('with one label in the space there is nothing to combine, and no choice', async ({ page }) => {
  await openSpace(page, { items: oneLabelSpace() })
  await openFacet(page, 'Label')
  await pick(page, 'ui')
  await expectFilters(page, 1)
  await expect(anyOf(page)).toHaveCount(0)
})

test('the menu with the choice passes the accessibility checks', async ({ page }) => {
  await bothPicked(page)
  await anyOf(page).click()
  const results = await new AxeBuilder({ page })
    .include('.workspace-head')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
})

for (const width of [1440, 560])
  test(`picking a label leaves the next one under the pointer at ${width}px`, async ({ page }) => {
    await openLabels(page, width)
    const next = await placeOf(page, 'api')
    await pick(page, 'ui')
    await expectFilters(page, 1)
    expect(await placeOf(page, 'api')).toEqual(next)
  })

test.describe('picking more than one label on a phone', () => {
  test.use({ hasTouch: true })

  test('the second tap still takes the label that stood there before the first', async ({
    page,
  }) => {
    await openLabels(page, 390)
    const next = await placeOf(page, 'api')
    await menu(page).getByRole('option', { name: 'ui', exact: true }).tap()
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])

    // A locator would follow the label if the first pick pushed the menu down.
    await page.touchscreen.tap(next.x, next.y)
    expect(await menuLabels(page)).toEqual(['board', '+ui', '+api'])
    expect(await placeOf(page, 'api')).toEqual(next)
    await expect.poll(() => addressState(page)).toMatchObject({ labels: 'ui,api' })
    await expect.poll(() => shownTiles(page)).toEqual([])
    await page.keyboard.press('Escape')
    await expectFilters(page, 2)
  })

  test('the menu fits a short screen at both of its steps', async ({ page }) => {
    const foot = async () => {
      const box = await boxOf(menu(page))
      return box.y + box.height
    }
    await openLabels(page, 390, 400)
    await menu(page).getByRole('option', { name: 'ui', exact: true }).tap()
    await expectFilters(page, 1)
    await expect.poll(foot).toBeLessThanOrEqual(392)
    await page.keyboard.press('ArrowLeft')
    await expect(menu(page).getByRole('option', { name: 'Label', exact: true })).toBeVisible()
    await expect.poll(foot).toBeLessThanOrEqual(392)
  })
})

test('on a phone the choice and the filters’ number hold inside the screen', async ({ page }) => {
  await bothPicked(page, 390)
  await anyOf(page).click()
  await expect(anyOf(page)).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(filtersButton(page)).toBeInViewport({ ratio: 1 })
  await expect(resetFilters(page)).toBeInViewport({ ratio: 1 })
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBe(0)
})

test('the period and pending answer survive clearing text and changing width', async ({ page }) => {
  const items = labelledSpace().map((item) =>
    item.number === 402
      ? {
          ...item,
          created_at: new Date().toISOString(),
          withheld: ['question' as const],
          workable: false,
        }
      : item,
  )
  await openSpace(page, { items, width: 1280, height: 720 })
  await field(page).fill('Persist')
  const period = page.getByRole('combobox', { name: 'Period' })
  const pending = page.getByRole('button', { name: 'Waiting for my answer', exact: true })
  await expect(period).toHaveCount(0)
  await expect(pending).toHaveCount(0)
  const panel = await openPanel(page)
  await period.click()
  await page.getByRole('option', { name: 'Today', exact: true }).click()
  await page.getByRole('combobox', { name: 'Date event' }).click()
  await page.getByRole('option', { name: 'Created', exact: true }).click()
  await pending.click()
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await expect(pending).toHaveText('Waiting for my answer')
  await expect(panel.getByText(/Waiting for my answer/u)).toHaveCount(1)
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(filtersButton(page)).toBeFocused()
  await expect(pending).toHaveCount(0)
  await expect(period).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Date event' })).toHaveCount(0)
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402'])
  await page.getByRole('button', { name: 'Clear the text' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402'])
  await expect(field(page)).toHaveValue('')
  await expectFilters(page, 2)
  await page.reload()
  await expectFilters(page, 2)
  await openPanel(page)
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await expect(period).toHaveText('Today')
  await expect(page.getByRole('combobox', { name: 'Date event' })).toHaveText('Created')
  await period.click()
  await page.getByRole('option', { name: 'Any time', exact: true }).click()
  await panel.getByRole('button', { name: 'Apply' }).click()
  await expectFilters(page, 1)
  await expect.poll(() => addressState(page)).toEqual({ view: 'kanban', asked: true })
  await resetFilters(page).click()
  await expectFilters(page, 0)
  await expect(filtersButton(page)).toBeFocused()
})
