/**
 * Agents' estimates in the real app, on a card's Analytics tab and in the estimates section of
 * Volumes, on a wide window and on a phone. The oracle is DESIGN.md (a card's «Agent’s estimate»;
 * «Volumes»): the figures stand in the columns of the usage figures over them, the list of who
 * estimated what opens from the keyboard and under a finger across the full target, and the table
 * of plan and fact scrolls in its own frame, never the page.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { agentsUsageExample, SECOND_SESSION } from '../fixtures/agentsUsageExample.ts'
import {
  itemPlanFact,
  planFactComparison,
  planFactFigures,
  projectKind,
} from '../support/planFactDouble.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'
import { CARD, openCardAnalytics, serve } from './agentsUsagePage.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const HOUR = 3600
const named = (minutes: number, spent: number, plan: boolean) => ({
  minutes,
  named_at: '2026-08-13T08:00:00Z',
  session_id: SECOND_SESSION,
  agent_id: null,
  model: 'model-a',
  plan,
  spent_seconds: spent * 60,
})
const TASK = itemPlanFact({
  plan_minutes: 45,
  spent_seconds: 70 * 60,
  left_seconds: 10 * 60,
  forecast_seconds: 80 * 60,
  calendar_seconds: 3 * HOUR,
  estimates: [named(45, 70, true), named(30, 20, false)],
})
const COMPARED = planFactComparison({
  since: '2026-08-01T09:00:00Z',
  without_plan: 4,
  total: planFactFigures(31, [0.4, 0.55, 2.5, 2 * HOUR, 26 * HOUR]),
  by_model: [
    { model: 'model-a', effort: 'high', ...planFactFigures(24, [0.5, 0.6, 2, HOUR, 5 * HOUR]) },
    { model: 'model-b', effort: null, ...planFactFigures(7) },
  ],
  by_project_kind: [
    projectKind('alpha', 'task', planFactFigures(31, [0.4, 0.55, 2.5, 2 * HOUR, 26 * HOUR])),
  ],
})

async function plans(page: Page) {
  await page.route('**/api/planning/work-item/plan-fact?*', (route) =>
    route.fulfill({ json: TASK }),
  )
  await page.route('**/api/planning/plan-fact?*', (route) => route.fulfill({ json: COMPARED }))
}

const left = (part: Locator) => part.evaluate((one) => Math.round(one.getBoundingClientRect().left))
const fitsSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

for (const [width, height] of [
  [1440, 1000],
  [390, 844],
] as const) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    test('a card says the plan, the rest and the usual time to close', async ({ page }, info) => {
      await serve(page, agentsUsageExample().item)
      await plans(page)
      await page.goto(CARD)
      const tab = await openCardAnalytics(page)
      const part = tab.getByRole('region', { name: 'Agent’s estimate' })
      await expect(part.locator('[data-plan-fact]')).toHaveCount(4)
      await expect(part.locator('[data-plan-fact="plan"]')).toContainText('45 min')
      await expect(part.locator('[data-plan-fact="left"]')).toContainText('≈\u{A0}10 min')
      await expect(part.locator('[data-plan-fact="usual"]')).toContainText('up to 1 d 2 h')

      // Second column under second column of the usage figures.
      const over = await left(tab.locator('[data-fact="agents"]').first())
      const under = await left(part.locator('[data-plan-fact="spent"]'))
      expect(Math.abs(under - over)).toBeLessThan(2)

      const press = part.getByRole('button', { name: 'Who estimated what: 2' })
      await press.focus()
      await page.keyboard.press('Enter')
      await expect(part.locator('[data-estimate]')).toHaveCount(2)
      await expect(part.locator('[data-estimate="again"]')).toBeVisible()
      await expect(press).toBeFocused()
      expect(await fitsSideways(page)).toBe(true)
      await info.attach('card', { body: await part.screenshot(), contentType: 'image/png' })
    })

    test('Volumes compares plan and fact in one table', async ({ page }, info) => {
      await installBackend(page)
      await plans(page)
      await page.route('**/api/planning/volumes?*', (route) =>
        route.fulfill({ json: volumesAnswer({ categories: { completed: 35 } }) }),
      )
      await page.goto(
        serializePlatformRoute({
          module_id: 'volumes',
          scope: spaceScope,
          state: { section: 'estimates' },
        }),
      )
      const part = page.getByRole('region', { name: 'Agents’ estimates: plan and fact' }).first()
      await expect(part.locator('tr[data-level]')).toHaveCount(4)
      const last = part.locator('tr[data-level="total"] td').last()
      await last.scrollIntoViewIfNeeded()
      await expect(last).toBeInViewport({ ratio: 1 })
      await expect(last).toHaveText('1 d 2 h')
      expect(await fitsSideways(page)).toBe(true)
      await info.attach('volumes', { body: await part.screenshot(), contentType: 'image/png' })
    })
  })
}

test('a finger opens the list across the full target', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await serve(page, agentsUsageExample().item)
  await plans(page)
  await page.goto(CARD)
  const tab = await openCardAnalytics(page)
  const part = tab.getByRole('region', { name: 'Agent’s estimate' })
  const press = part.getByRole('button', { name: 'Who estimated what: 2' })
  await press.scrollIntoViewIfNeeded()
  const reached = await press.evaluate((one) => {
    const { left, top, height } = one.getBoundingClientRect()
    const middle = top + height / 2
    return [-21, 21].map((off) => one.contains(document.elementFromPoint(left + 40, middle + off)))
  })
  expect(reached).toEqual([true, true])
})
