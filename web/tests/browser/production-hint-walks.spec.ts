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
 * once. A long discussion: the session each comment's author wrote from is one stop for the whole
 * list, walked with the arrows, while Tab still stops at each comment's Reply. The quota's panel:
 * the bars of every account's windows are one stop, its controls each one as before.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { quotaOfEdges } from '../fixtures/quota.ts'
import { NOW, openPanel, openReport, pageAt, serve, serveWithQuota } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { openCard } from './editorPage.ts'
import { openPlanFor } from './openSessionFixtures.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { ENDED_PARENT, LIVE_PARENT, rowsOf } from './served/agents.ts'
import { test } from './test.ts'
import { root } from './threadFixtures.ts'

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

/** What a Tab landed on: a text the hints made a stop, its hint, and the name a control has. */
type Landing = { hint: string; name: string; stop: boolean }

/**
 * Tab, forward from `start`, until focus stands past every element `past` selects, leaves the
 * page or goes round to before `start`; what each press landed on before that.
 */
async function tabPast(page: Page, start: Locator, past: Locator, most = 300) {
  await start.focus()
  const from = await start.elementHandle()
  const marks = await past.elementHandles()
  const landed: Landing[] = []
  for (let press = 1; press <= most; press += 1) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(
      ([first, ends]) => {
        const active = document.activeElement
        if (!(active instanceof HTMLElement) || active === document.body || !first) return null
        const after = (mark: Node) =>
          mark !== active &&
          !mark.contains(active) &&
          (mark.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        if (!after(first) || ends.every((end) => after(end))) return null
        return {
          stop: active.dataset.tooltipStop !== undefined,
          hint: active.dataset.tooltip ?? '',
          name: active.getAttribute('aria-label') ?? '',
        }
      },
      [from, marks] as const,
    )
    if (at === null) return landed
    landed.push(at)
  }
  throw new Error('Tab never passed it')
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
    // Enter the report through its keyboard shortcut, independent of how many spaces
    // and reorder controls precede the workspace.
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('#main-content')).toBeFocused()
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
    await expect
      .poll(
        async () => {
          const words = await hintWords(fresh)
          const shown = await hint(page).textContent()
          return words !== '' && (shown?.includes(words) ?? false)
        },
        { message: 'the hint shows the newest record and its current age' },
      )
      .toBe(true)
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
  // The walk the tab shows: the card's other sections, hidden in the same panel, hold their own.
  const section = page
    .locator('.drawer')
    .getByRole('tabpanel', { name: /^Agents \d+$/u })
    .locator('[data-hint-walk]')
    .filter({ visible: true })
    .first()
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
  // Two rows can describe the same session. Check each focus target, even on repeated words.
  await expect(texts.first()).toBeFocused()
  for (let step = 1; step < count; step += 1) {
    await page.keyboard.press('ArrowDown')
    await expect(texts.nth(step)).toBeFocused()
    expect(await hintWords(texts.nth(step))).toBeTruthy()
  }
  await page.keyboard.press('ArrowDown')
  await expect(texts.last(), 'held at the last text').toBeFocused()
  await page.keyboard.press('Home')
  await expect(texts.first()).toBeFocused()
})

/** The sessions a long discussion's comments were written from, one a comment, all made up. */
const SESSIONS = Array.from(
  { length: 12 },
  (_, index) => `5e5510${String(index).padStart(2, '0')}-0a0b-4c0d-8e0f-000000000000`,
)
/** The texts that hint those sessions whole. */
const SESSION_TEXTS = SESSIONS.map((session) => `[data-tooltip="${session}"]`).join(', ')

test('a long discussion is one stop for its sessions, walked with the arrows, and Tab stops at every Reply', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { backend, comment, drawer } = await openCard(page)
  backend.item.comments.push(
    ...SESSIONS.map((session, index) =>
      root(index + 1, `Comment ${index + 1} of a long discussion.`, {
        author: `worker (session ${session})`,
      }),
    ),
  )
  await page.reload()
  const sessions = drawer.locator(SESSION_TEXTS)
  await expect(sessions).toHaveCount(SESSIONS.length)
  const replies = drawer.getByRole('button', { name: 'Reply', exact: true })
  await expect(replies).toHaveCount(SESSIONS.length)

  // Tab from the comment field through every thread: the sessions take one stop, the first in
  // reading order, and each comment's Reply is still a stop of its own.
  const landed = await tabPast(page, comment, drawer.locator('[data-thread]'))
  const first = await sessions.first().getAttribute('data-tooltip')
  expect(
    landed.filter(({ hint }) => SESSIONS.includes(hint)).map(({ hint }) => hint),
    'the sessions Tab stopped at',
  ).toEqual([first])
  expect(
    landed.filter(({ name }) => name === 'Reply'),
    'a stop for every Reply',
  ).toHaveLength(SESSIONS.length)

  await comment.focus()
  await tabInto(page, drawer, SESSION_TEXTS)
  await expect(sessions.first()).toBeFocused()
  await expect(hint(page)).toContainText(first ?? '')
  await expect(sessions.and(page.locator('[tabindex="0"]'))).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(sessions.nth(1)).toBeFocused()
  await expect(
    sessions.and(page.locator('[tabindex="0"]')),
    'the stop follows the walk',
  ).toHaveCount(1)
  await page.keyboard.press('End')
  await expect(sessions.last()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(sessions.last(), 'held at the last session').toBeFocused()
  await page.keyboard.press('Home')
  await expect(sessions.first()).toBeFocused()
})

test("the bars of the quota's windows are one stop, walked with the arrows, and Tab stops at every account's menu", async ({
  page,
}) => {
  await serveWithQuota(page, quotaOfEdges(NOW))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openPanel(page, pageAt({ by: 'quota_week' }))
  const accounts = page.locator('[data-account]')
  await expect(accounts).toHaveCount(5)
  const windows = page.locator('[data-account] [data-window]')
  expect(await windows.count(), 'more windows than accounts').toBeGreaterThan(5)
  const menus = page.locator('[data-account-head="menu"]').getByRole('button')
  await expect(menus).toHaveCount(5)
  const menuNames = await menus.evaluateAll((buttons) =>
    buttons.map((button) => button.getAttribute('aria-label') ?? ''),
  )
  expect(menuNames.filter(Boolean), 'every menu is named').toHaveLength(5)

  // Tab from the first account's menu past the last window: one stop for every text the hints
  // make one, and each later account's menu a stop as before.
  const landed = await tabPast(page, menus.first(), windows)
  expect(
    landed.filter(({ stop }) => stop),
    'the texts Tab stopped at',
  ).toHaveLength(1)
  expect(
    landed.filter(({ name }) => menuNames.includes(name)),
    "a stop for every later account's menu",
  ).toHaveLength(4)

  await menus.first().focus()
  await tabInto(page, accounts.first(), '[data-tooltip-stop]')
  const texts = page.locator('[data-account] [data-tooltip-stop]')
  expect(await texts.count(), 'a bar a window').toBeGreaterThan(5)
  await expect(texts.first()).toBeFocused()
  await expect(texts.and(page.locator('[tabindex="0"]'))).toHaveCount(1)
  await page.keyboard.press('ArrowRight')
  await expect(texts.nth(1)).toBeFocused()
  await page.keyboard.press('End')
  await expect(texts.last()).toBeFocused()
})
