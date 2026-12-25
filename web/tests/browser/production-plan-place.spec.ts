/**
 * What a card's Relations answers in the built application: on a goal, in which order its work
 * went and what was found on the way; on a task, which goal it stands under and what goes on
 * beside it. Both at the workspace's width and a phone's.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { chainResponse } from '../fixtures/chain.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { asGoal, openChainCard, withDiscoveries } from './chainFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { planOfGoal, planOfTask } from './served/planChain.ts'
import { test } from './test.ts'

/** Answer a chain read by the item and the scope it asks for. */
async function serveChains(page: Page, answer: (id: string, scope: string) => unknown) {
  await page.route('**/api/planning/work-item/chain?*', (route) => {
    const asked = new URL(route.request().url()).searchParams
    const chain = answer(asked.get('id') ?? '', asked.get('scope') ?? '')
    return route.fulfill({ json: chainResponse(chain as never) })
  })
}

/** Each shown row as its level and its reference, with a `*` where it was found there. */
const shownRows = (table: Locator) =>
  table
    .locator('tbody tr')
    .evaluateAll((rows) =>
      rows.map(
        (row) =>
          `${row.getAttribute('aria-level')} ${row.dataset.reference}${row.dataset.found ? '*' : ''}`,
      ),
    )

/** The least width a title is drawn at: a row that leaves it a few letters names nothing. */
const leastTitle = (table: Locator) =>
  table
    .locator('.tree-title')
    .evaluateAll((titles) =>
      Math.min(
        ...titles.map((node) =>
          node.scrollWidth - node.clientWidth > 0 ? node.clientWidth : Infinity,
        ),
      ),
    )

const topOf = (part: Locator) => part.evaluate((node) => node.getBoundingClientRect().top)

async function expectReadable(page: Page, table: Locator, width: number, where: string) {
  expect(await leastTitle(table)).toBeGreaterThanOrEqual(120)
  // A row is a finger's target on a phone.
  const heights = await table
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
  expect(heights.length).toBeGreaterThan(5)
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(width === 390 ? 44 : 28)
  await expectNoSilentClipping(page, `${where} at ${width}px`)
  const results = await new AxeBuilder({ page })
    .include('.drawer .relations')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
}

for (const width of [1440, 390]) {
  test(`a goal's work reads in the order it went, each finding under its source, at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 1200 })
    await installBackend(page, { card: asGoal })
    await serveChains(page, (_id, scope) => (scope === 'tree' ? planOfGoal.tree : planOfGoal.chain))
    await openChainCard(page)
    const section = await withDiscoveries(page)
    const table = section.getByRole('treegrid')
    expect(await shownRows(table)).toEqual([
      '1 MAIN-702',
      '2 MAIN-802*',
      '1 MAIN-701',
      '2 MAIN-801*',
      '3 MAIN-804*',
      '1 MAIN-703',
      '2 MAIN-803*',
      '1 MAIN-705',
      '1 MAIN-710',
      '2 MAIN-711',
      '2 MAIN-712',
      '1 MAIN-706',
      '1 MAIN-707',
    ])
    await expect(table.getByRole('row', { name: /MAIN-702/u })).toContainText('Oct 20')
    await expect(table.getByRole('row', { name: /MAIN-802/u })).toContainText('discovery')
    await expect(table.getByRole('row', { name: /MAIN-706/u })).toContainText('Waiting on MAIN-705')
    await expectReadable(page, table, width, 'the work with discoveries')
    await section.screenshot(shot(info, `goal-work-${width}.png`))
  })

  test(`a task names its goal and its neighbours at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1200 })
    await installBackend(page, { card: (card) => ({ ...card, parent_id: planOfTask.parent.id }) })
    await serveChains(page, (id) =>
      id === planOfTask.parent.id ? planOfTask.parent.tree : planOfTask.chain,
    )
    await openChainCard(page)
    const place = page.getByRole('region', { name: 'Place in the plan' })
    const table = place.getByRole('treegrid')
    await expect(table.locator('tbody tr')).toHaveCount(6)
    expect(await shownRows(table)).toEqual([
      '1 MAIN-700',
      '2 MAIN-702',
      '2 MAIN-701',
      '2 MAIN-264',
      '2 MAIN-705',
      '2 MAIN-710',
    ])
    await expect(table.locator('[aria-current="true"]')).toHaveAttribute(
      'data-reference',
      'MAIN-264',
    )
    // It is the first thing Relations says.
    expect(await topOf(place)).toBeLessThan(await topOf(page.locator('[data-section="links"]')))
    await expectReadable(page, table, width, 'the place in the plan')

    // One action lists the rest, by the keyboard, and the press keeps its focus.
    const more = place.getByRole('button', { name: 'Show all 7' })
    await more.press('Enter')
    await expect(table.locator('tbody tr')).toHaveCount(8)
    await expect(place.getByRole('button', { name: 'Show fewer' })).toBeFocused()
    await place.screenshot(shot(info, `task-place-${width}.png`))
  })
}
