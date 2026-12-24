/**
 * Whether the overview's panel scrolls, in the real app over the browser double. The oracle is
 * the requirement: the panel may scroll only where the chart's drawing field would otherwise be
 * lower than 200 pixels, and then what it scrolls to is content; a scroll of no more than the air
 * under the cards, the panel's end padding, is a defect, as the browser scrolls it: by whole
 * pixels, so a reach of half a pixel or more past that air is a pixel of scroll more. So the
 * panel either does not scroll or scrolls by more than its end padding, and the field keeps its
 * 200 pixels: at 1440 by 900 and 1920 by 1080 in every period, at every window height, pixel by
 * pixel, from over the field's floor to well under it, and after the panel was scrolled and its
 * box changed. The chart's place is kept while it is read, so the cards under it stay where they
 * stand as it lands. Each run prints what it measured.
 *
 * Every box is read from where it is drawn; the panel's scroll is read as its scroll height.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { pageAt, record, serve } from './analyticsPage.ts'
import { serveLive } from './liveDouble.ts'
import { openOverview, WORLD } from './overviewPage.ts'
import { WEEK_AND_HOUR } from './served/analyticsOverviewFit.ts'
import { test } from './test.ts'
for (const [width, rows] of [
  [320, 3],
  [1440, 1],
  [1920, 1],
] as const)
  test(`task titles use their column and keep values clear at ${width}px`, async ({
    page,
  }, info) => {
    await serve(page, WORLD)
    const panel = await openOverview(
      page,
      width,
      900,
      pageAt(width < 1200 ? { open: 'section' } : {}),
    )
    const tops = await panel
      .locator('[data-card]')
      .evaluateAll((all) => all.map((card) => Math.round(card.getBoundingClientRect().top)))
    expect(tops).toHaveLength(3)
    expect(new Set(tops).size).toBe(rows)
    const tasks = panel.locator('[data-card="work_item"] .ranked-line')
    await expect(tasks).toHaveCount(5)
    const shown = await tasks.evaluateAll((lines) =>
      lines.map((line) => {
        const name = line.querySelector('.ranked-label')
        const value = line.querySelector('.ranked-value')
        if (!name || !value) throw new Error('missing task name or figure')
        const title = name.getBoundingClientRect()
        const amount = value.getBoundingClientRect()
        return {
          name: name.textContent,
          fullWidth: title.width >= line.getBoundingClientRect().width - 17,
          clear: title.bottom <= amount.top && title.right >= amount.right - 1,
          clipped:
            value.scrollWidth > value.clientWidth ||
            amount.right > line.getBoundingClientRect().right,
        }
      }),
    )
    await record(info, 'overview task titles', { tops, shown })
    expect(
      shown.filter(({ fullWidth, clear, clipped }) => !fullWidth || !clear || clipped),
    ).toEqual([])
    // The whole change keeps its sign and its figure on one line, beside its heading or under it.
    const whole = panel.locator('.overview-changes [data-part="whole"]')
    const lines = await whole.evaluate(
      (node) =>
        node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight),
    )
    expect(lines).toBeCloseTo(1, 1)
  })

/** How far the panel scrolls, how far its content reaches past its visible edge, the field. */
const panelFit = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.analytics-panel')
    const overview = document.querySelector('.overview-panel')
    const field = document.querySelector('.overview-chart .period-field')
    if (!panel || !overview || !field) throw new Error('no overview')
    return {
      scroll: panel.scrollHeight - panel.clientHeight,
      padding: Number.parseFloat(getComputedStyle(panel).paddingBlockEnd),
      past:
        overview.getBoundingClientRect().bottom +
        panel.scrollTop -
        panel.getBoundingClientRect().bottom,
      field: field.getBoundingClientRect().height,
    }
  })
type Fit = Awaited<ReturnType<typeof panelFit>>

/** The panel scrolls by no more than the air under its content: by air, but for a sliver. */
const scrollsByAir = (fit: Fit) => fit.scroll > 0 && fit.scroll <= fit.padding

/** Lets a change of the window reach the field, which the panel works out as it is resized. */
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )

/**
 * The window height at which the field comes down to its floor of 200, from a window `opened` that
 * high where the field stands over its floor.
 */
async function floorHeight(page: Page, opened: number) {
  const { field } = await panelFit(page)
  expect(Math.round(field), 'the field over its floor where the walk starts').toBeGreaterThan(200)
  return opened - Math.round(field - 200)
}

/** Opens the overview of a period and waits until its field holds still. */
async function openPeriod(page: Page, period: string) {
  await page.goto(pageAt(period === 'week' ? {} : { period }))
  const panel = page.locator('.analytics-panel')
  await expect(panel.locator('.overview-panel')).toBeVisible()
  for (const card of await panel.locator('.overview-top').all())
    await expect(card.locator('.ranked-row').first()).toBeVisible()
  let last = Number.NaN
  await expect
    .poll(async () => {
      await settle(page)
      const { field } = await panelFit(page)
      const still = field === last
      last = field
      return still
    })
    .toBe(true)
}

for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
] as const)
  test(`at ${width} by ${height} the overview fits its panel or scrolls to content, in every period`, async ({
    page,
  }, info) => {
    await serveLive(page, WEEK_AND_HOUR)
    await page.setViewportSize({ width, height })
    const seen: Record<string, Fit> = {}
    for (const period of ['now', 'today', 'week', 'weeks4']) {
      await openPeriod(page, period)
      const fit = await panelFit(page)
      seen[period] = fit
      expect(Math.round(fit.field), `${period}: the field`).toBeGreaterThanOrEqual(200)
      expect(scrollsByAir(fit), `${period}: the panel scrolls by air alone`).toBe(false)
    }
    await record(info, `overview-fit ${width}x${height}`, seen)
  })

/**
 * Walks the window down a pixel at a time from `from` to `to` and reads the panel at each height:
 * a reach past the air of a fraction of a pixel falls on one height or another of them.
 */
async function walkHeights(page: Page, from: number, to: number) {
  const seen: Record<number, Fit> = {}
  for (let height = from; height >= to; height -= 1) {
    await page.setViewportSize({ width: 1440, height })
    await settle(page)
    seen[height] = await panelFit(page)
  }
  return seen
}

/** The heights where the field fell under its floor or the panel scrolled by its air. */
const misses = (seen: Record<number, Fit>) =>
  Object.entries(seen).filter(([, fit]) => Math.round(fit.field) < 200 || scrollsByAir(fit))

for (const period of ['now', 'week'])
  test(`a panel short of the field’s floor by no more than its air fits, never scrolling by the air: ${period}`, async ({
    page,
  }, info) => {
    await serveLive(page, WEEK_AND_HOUR)
    await page.setViewportSize({ width: 1440, height: 1400 })
    await openPeriod(page, period)
    // The window height at which the field comes down to its floor, and every height under it
    // to well past the air. Start above the cards' second row even with long task names.
    const floor = await floorHeight(page, 1400)
    const seen = await walkHeights(page, floor + 12, floor - 40)
    await record(info, `overview-fit heights, ${period}`, { floor, seen })
    expect(Object.keys(seen)).toHaveLength(53)
    // The walk reaches both sides of the air: heights that fit and heights that scroll to content.
    expect(Object.values(seen).some((fit) => fit.scroll === 0)).toBe(true)
    expect(Object.values(seen).some((fit) => fit.scroll > fit.padding)).toBe(true)
    expect(misses(seen), 'heights where the field is short or the panel scrolls by air').toEqual([])
  })

test('a panel scrolled to its end keeps the field at its floor when its box changes', async ({
  page,
}, info) => {
  await serveLive(page, WEEK_AND_HOUR)
  await page.setViewportSize({ width: 1440, height: 1400 })
  await openPeriod(page, 'now')
  const floor = await floorHeight(page, 1400)
  // Well under the floor: the panel scrolls to its cards.
  await page.setViewportSize({ width: 1440, height: floor - 120 })
  await settle(page)
  const before = await panelFit(page)
  await page
    .locator('.analytics-panel')
    .evaluate((panel) => panel.scrollTo({ top: panel.scrollHeight }))
  // A box a pixel narrower is worked out again where it stands, scrolled.
  await page.setViewportSize({ width: 1439, height: floor - 120 })
  await settle(page)
  const after = await panelFit(page)
  await record(info, 'overview-fit scrolled', { floor, before, after })
  expect(Math.round(before.field)).toBe(200)
  expect(Math.round(after.field), 'the field after a change of a scrolled box').toBe(200)
})

test('the chart keeps its place while it is read, so the cards under it do not leave the first screen', async ({
  page,
}, info) => {
  let release: (() => void) | undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await serve(page, WORLD)
  // Registered last, so it is asked first: this week by project, which the chart draws.
  await page.route('**/api/analytics/usage?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('group_by') === 'project') await held
    return route.fallback()
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pageAt())
  const cards = page.locator('.overview-cards')
  await expect(cards.locator('[data-card="work_item"] .ranked-row').first()).toBeVisible()
  const top = () => cards.evaluate((element) => element.getBoundingClientRect().top)
  const waiting = await top()
  await expect(page.locator('.overview-chart [data-region="field"]')).toHaveCount(0)
  release?.()
  await expect(page.locator('.overview-chart [data-region="field"]')).toBeVisible()
  await settle(page)
  const landed = await top()
  await record(info, 'cards while the chart is read', { waiting, landed })
  // A legend of a second line is all it may move by; without its place it moved by the chart.
  expect(Math.abs(landed - waiting)).toBeLessThanOrEqual(32)
})
