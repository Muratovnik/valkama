/**
 * Hints the keyboard walks to, in the built app. The oracle is `DESIGN.md`: the ranked rows, the
 * small charts and a legend's entries are each one Tab stop walked with the arrows (Charts); a
 * text that is no control and whose hint is a detail is a stop always, and such texts that repeat
 * a row each are one stop for their list, walked with the arrows (Details walked from the
 * keyboard). Focus a key brings to a mark or a text shows its hint, as the pointer does.
 *
 * Analytics at 1440: the task section's ranked chart and the day chart's legend each hold one
 * stop, the arrows move focus from row to row and from entry to entry, and the bar's freshness is a stop whose focus shows when the data was read. The card's agents at
 * 1440: their names, dates and ids are one stop, walked with the arrows, and Tab passes the list
 * once.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { openReport, serve } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { openPlanFor } from './openSessionFixtures.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { ENDED_PARENT, LIVE_PARENT, rowsOf } from './served/agents.ts'
import { test } from './test.ts'

const hint = (page: Page) => page.locator('.tooltip-hint')

/** The first line of the hint an element carries, which the hint shown for it starts with. */
const hintWords = async (element: Locator) =>
  ((await element.getAttribute('data-tooltip')) ?? '').split('\n')[0] ?? ''

/** The walk keys of the marks in `scope` Tab lands on now. */
const stopsIn = (scope: Locator) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('[data-walk]')]
      .filter((mark) => mark.tabIndex === 0)
      .map((mark) => mark.dataset.walk ?? ''),
  )

/** Tab, forward, until focus stands inside `scope` on what `on` selects; the presses it took. */
async function tabInto(page: Page, scope: Locator, on = '*', most = 80) {
  for (let press = 1; press <= most; press += 1) {
    await page.keyboard.press('Tab')
    const there = await scope.evaluate(
      (root, selector) =>
        document.activeElement instanceof Element &&
        (root === document.activeElement || root.contains(document.activeElement)) &&
        document.activeElement.matches(selector),
      on,
    )
    if (there) return press
  }
  throw new Error('Tab never reached it')
}

test.describe('Analytics at 1440', () => {
  test.beforeEach(async ({ page }) => {
    await serve(page)
  })

  test('a ranked chart is one stop, walked with the arrows, and Tab passes it once', async ({
    page,
  }) => {
    const analytics = await openReport(page, 1440)
    const chart = analytics.locator('figure.ranked-bars').first()
    await expect(chart).toBeVisible()
    const rows = chart.locator('[data-walk]')
    const count = await rows.count()
    expect(count, 'a chart of two rows at least').toBeGreaterThan(1)
    expect(await stopsIn(chart)).toHaveLength(1)

    await tabInto(page, chart)
    await expect(rows.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows.nth(1)).toBeFocused()
    expect(await stopsIn(chart), 'the stop follows the walk').toHaveLength(1)
    await page.keyboard.press('End')
    await expect(rows.last()).toBeFocused()
    // Tab leaves the chart at once, and Shift+Tab comes back to the row walked to.
    await page.keyboard.press('Tab')
    await expect(chart.locator(':focus')).toHaveCount(0)
    await page.keyboard.press('Shift+Tab')
    await expect(rows.last()).toBeFocused()
  })

  test('a legend is one stop, its entries walked with the arrows', async ({ page }) => {
    const analytics = await openReport(page, 1440)
    const legend = analytics.locator('.spending-days [data-hint-list="legend"]').first()
    await expect(legend).toBeVisible()
    const entries = legend.locator('[data-walk]')
    expect(await entries.count(), 'two entries at least').toBeGreaterThan(1)
    expect(await stopsIn(legend)).toHaveLength(1)
    await tabInto(page, legend)
    await expect(entries.first()).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(entries.nth(1)).toBeFocused()
  })

  test('the freshness of the data is a stop, whose focus shows when it was read', async ({
    page,
  }) => {
    const analytics = await openReport(page, 1440)
    const fresh = analytics.locator('.analytics-bar-fresh')
    await expect(fresh).toBeVisible()
    await expect(fresh, 'no stop before the keyboard walks').not.toHaveAttribute('tabindex', /./u)
    await tabInto(page, fresh)
    await expect(fresh).toBeFocused()
    await expect(hint(page)).toBeVisible()
    await expect(hint(page)).toContainText(await hintWords(fresh))
    // A press ends the walk: the text is no stop until the next Tab.
    await page.mouse.click(2, 2)
    await expect(fresh).not.toHaveAttribute('tabindex', /./u)
  })
})

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

test('the agents of a card are one stop, their names, dates and ids walked with the arrows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await installBackend(page, {
    agents: () => rowsOf(ENDED_PARENT, LIVE_PARENT, ENDED_PARENT),
    openPlan: openPlanFor,
  })
  await page.goto(CARD)
  const tab = page.locator('.drawer .inspector-tabs').getByRole('tab', { name: /^Agents \d+$/u })
  await tab.click()
  const section = page.locator('.drawer [data-hint-walk]').first()
  await expect(section.locator('.agent')).toHaveCount(3)

  await tabInto(page, section, '[data-tooltip-stop]')
  const texts = section.locator('[data-tooltip-stop]')
  const count = await texts.count()
  expect(count, 'every agent says more than one detail').toBeGreaterThan(3)
  await expect(section.locator('[data-tooltip-stop][tabindex="0"]')).toHaveCount(1)
  const first = section.locator(':focus')
  const firstWords = await hintWords(first)
  await expect(hint(page)).toContainText(firstWords)

  // The texts the walk holds are what the controls in the list are not: Tab goes on past them.
  const walked: string[] = [firstWords]
  for (let step = 1; step < count; step += 1) {
    await page.keyboard.press('ArrowDown')
    walked.push(await hintWords(section.locator(':focus')))
  }
  expect(new Set(walked).size, 'each arrow reached another text').toBeGreaterThan(count / 2)
  await page.keyboard.press('ArrowDown')
  await expect(texts.last(), 'held at the last text').toBeFocused()
  await page.keyboard.press('Home')
  await expect(texts.first()).toBeFocused()
})
