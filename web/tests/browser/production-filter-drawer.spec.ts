import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { deferred } from '../fixtures/workItem.ts'
import { pageAt } from './analyticsPage.ts'
import {
  addressState,
  boxOf,
  checkFilterLists,
  expectFilters,
  facetOf,
  field,
  filtersButton,
  openPanel,
  openSpace,
} from './filterPage.ts'
import { serveLive } from './liveDouble.ts'
import { DAYS } from './served/analyticsBar.ts'
import { longFilterSpace, realSpace, workflowOf } from './served/filter.ts'
import { test } from './test.ts'
import { openBeside } from './workspacePlacement.ts'

function controls(page: Page) {
  const button = page.getByRole('button', { name: 'Filters', exact: true })
  const panel = page.getByRole('dialog', { name: 'Filters' })
  return {
    button,
    panel,
    apply: panel.getByRole('button', { name: 'Apply', exact: true }),
    /** A folded facet's name says how many of its values are chosen. */
    project: (chosen = 0) =>
      panel.getByRole('button', { name: chosen ? `Project ${chosen}` : 'Project', exact: true }),
  }
}

test('outside the filter drawer a click saves pending work without reaching the board', async ({
  page,
}) => {
  await openSpace(page, { width: 1280, height: 768 })
  const { button, panel, apply } = controls(page)
  const pending = panel.getByRole('button', { name: 'Waiting for my answer', exact: true })
  const before = page.url()
  await button.click()
  await pending.click()
  await page.keyboard.press('Tab')
  await expect
    .poll(() => panel.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true)
  await page.locator('[data-overlay-scrim]').click({ position: { x: 50, y: 350 } })
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  // A draft is not a filter in force: the button's name counts none.
  await expect(button).toHaveAccessibleName('Filters')
  expect(page.url()).toBe(before)
  await field(page).fill('MAIN')
  await field(page).press('Escape')
  await button.click()
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await apply.click()
  await expect.poll(() => addressState(page)).toMatchObject({ query: 'MAIN', asked: true })
  await expectFilters(page, 1)
})

test('opened while the space is read, the panel moves no facet as the work arrives', async ({
  page,
}) => {
  // Work held, labelled and under goals, in a workflow of the eight usual states: a facet the space
  // has no value for would leave the panel once that is known.
  await openSpace(page, {
    items: realSpace(),
    workflow: workflowOf(8),
    width: 1280,
    height: 900,
  })
  // From here the space's read is held, and the page opened again meets it unanswered.
  const held = deferred<void>()
  await page.route('**/api/planning?*', async (route) => {
    await held.promise
    await route.fallback()
  })
  await page.reload()
  const { button, panel } = controls(page)
  await button.click()
  const heads = panel.locator('button[aria-expanded][aria-controls]')
  const places = () =>
    heads.evaluateAll((nodes) =>
      nodes.map((node) => [node.textContent.trim(), Math.round(node.getBoundingClientRect().top)]),
    )
  await expect(heads).toHaveCount(9)
  const before = await places()
  expect(before.map(([name]) => name)).toEqual([
    'Quick filters',
    'State',
    'Kind',
    'Priority',
    'Assignee',
    'Project',
    'Goal',
    'Stage',
    'Label',
  ])
  held.resolve()
  // The work is in once the board under the panel draws it.
  await expect(page.locator('.work-item-tile').first()).toBeAttached()
  expect(await places()).toEqual(before)
  await heads.last().click()
  await expect(panel.getByRole('button', { name: /^label-/u }).first()).toBeVisible()
})

test('the panel is as tall as the window, and beside another group as tall as its own', async ({
  page,
}) => {
  await openSpace(page, { width: 1280, height: 768 })
  const alone = await boxOf(await openPanel(page))
  expect([alone.y, alone.height]).toEqual([0, 768])

  const { left } = await openBeside(page)
  const tabs = page.locator('[data-workspace-tabs]')
  await expect(tabs).toHaveCount(2)
  const [strip, pane] = [await boxOf(tabs.first()), await boxOf(left)]
  const beside = await boxOf(await openPanel(page))
  expect(beside.y).toBeCloseTo(strip.y, 0)
  expect(beside.y + beside.height).toBeCloseTo(pane.y + pane.height, 0)
  expect(beside.x + beside.width).toBeCloseTo(pane.x + pane.width, 0)
})

test('analytics project choices survive Escape until Cancel or Apply', async ({ page }) => {
  await serveLive(page, DAYS)
  await page.goto(pageAt())
  const { button, panel, apply, project } = controls(page)
  const option = panel.getByRole('button', { name: /^alpha/u })
  await button.click()
  await project().click()
  await option.click()
  const before = page.url()
  await page.keyboard.press('Escape')
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  await button.click()
  await project(1).click()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(button).toBeFocused()
  await expect(button).not.toHaveAccessibleDescription('Unapplied filters')
  expect(page.url()).toBe(before)
  await button.click()
  await project().click()
  await expect(option).toHaveAttribute('aria-pressed', 'false')
  await option.click()
  await apply.click()
  await expect
    .poll(() => addressState(page))
    .toMatchObject({ filters: JSON.stringify({ project: ['alpha'] }) })
})

test('analytics keeps a draft in its section until the reader cancels it', async ({ page }) => {
  await serveLive(page, DAYS)
  await page.goto(pageAt())
  const { button, panel, project } = controls(page)
  const overview = page.locator('.analytics-rail [data-section="overview"]')
  const model = page.locator('.analytics-rail [data-section="model"]')
  const option = panel.getByRole('button', { name: /^alpha/u })
  await button.click()
  await project().click()
  await option.click()
  await page.keyboard.press('Escape')
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  await model.click()
  await expect(button).not.toHaveAccessibleDescription('Unapplied filters')
  await overview.click()
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  await button.click()
  await project(1).click()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await model.click()
  await overview.click()
  await expect(button).not.toHaveAccessibleDescription('Unapplied filters')
})

test('complete filter lists keep each label inside its own button', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await openSpace(page, { items: longFilterSpace(), width: 1024, height: 768 })
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click()
  const region = page.getByRole('dialog', { name: 'Фильтры' })
  await expect(region).toBeInViewport({ ratio: 1 })
  const rows = region.getByRole('button', { name: /^MAIN-\d+ ·/u })
  await checkFilterLists(region, rows)
  await facetOf(region, 'Этап').click()
  await expect(rows.filter({ hasText: 'Проект 600' })).toContainText('MAIN-601 · Подготовка')
  await expect(rows.filter({ hasText: 'Проект 602' })).toContainText('MAIN-603 · Подготовка')
  await region.getByRole('searchbox', { name: 'Название этапа' }).fill('Проект 602')
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveAccessibleName(/^MAIN-603 · Подготовка .*MAIN-602 · Проект 602/u)
})

test.describe('a narrow touch panel', () => {
  test.use({ hasTouch: true, colorScheme: 'dark' })

  test('independent long goal and stage searches in Russian', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await openSpace(page, {
      items: longFilterSpace(),
      width: 320,
      height: 568,
      state: { labels: 'ui', query: 'MAIN' },
    })
    await filtersButton(page).tap()
    const region = page.getByRole('dialog', { name: 'Фильтры' })
    for (const [name, looked, number] of [
      ['Цель', 'Название цели', 728],
      ['Этап', 'Название этапа', 729],
    ] as const) {
      await facetOf(region, name).tap()
      const search = region.getByRole('searchbox', { name: looked })
      await search.fill('Совпадение')
      const result = region.getByRole('button', { name: new RegExp(`^MAIN-${number} ·`, 'u') })
      await result.tap()
      await expect(result).toHaveAttribute('aria-pressed', 'true')
      await result.tap()
      await expect(result).toHaveAccessibleName(/исключено/u)
      await result.tap()
      await expect(result).toHaveAttribute('aria-pressed', 'false')
      await expect(search).toHaveValue('Совпадение')
    }
    const apply = region.getByRole('button', { name: 'Применить' })
    await expect(apply).toBeInViewport({ ratio: 1 })
    await apply.tap()
    await expect
      .poll(() => addressState(page))
      .toEqual({ view: 'kanban', labels: 'ui', query: 'MAIN' })
  })
})
