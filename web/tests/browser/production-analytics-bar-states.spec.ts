/**
 * The bar's states, measured at the widths the bar takes each of its forms in: a phone (360, 390 and
 * 399px), the two rows of a narrow bar (760 and 1024px), and one line (1280, 1440 and 1920px), in Russian, whose words are the longest.
 *
 * A refresh that failed is said in its words at every width, beside the reader's own span of days
 * too, inside the bar's line and the window, and its retry is reached there at every width: where
 * the line has no room for the retry's own word, the words are the retry. Pressed with reads
 * answering, the retry takes the failure away. A failed read leaves no live mark in the bar, neither
 * when the page has nothing to show nor beside the figures a failed refresh kept, and the mark is
 * back once a read answers. A failure said moves nothing: the bar keeps its height, the panel its
 * top, and every control of the bar its place, the filter's field its start, as it takes the room
 * the line leaves. Days of the reader's own, chosen, move nothing at any width: the bar keeps its
 * height and the panel its top, the two days standing in a panel over the page, inside the window,
 * side by side with a date's whole room each, or one under the other on the narrowest phone.
 *
 * What a phone's bar is made of, the space and the periods as two lists and the freshness under
 * them, is held by production-period-bar-columns and production-analytics-bar-fresh.
 *
 * The bar and the panel end on one right edge whether the panel scrolls or not.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import {
  barState,
  expectInPlace,
  expectSaid,
  failRefresh,
  frames,
  open,
  serveFailing,
} from './analyticsBarFailure.ts'
import type { BarState } from './analyticsBarFailure.ts'
import { pageAt, record } from './analyticsPage.ts'
import { chooseOwnPeriod, dayFields } from './periodList.ts'
import { test } from './test.ts'
/** A preset, a live period, and the reader's own span of days. */
const PERIODS = {
  week: {},
  today: { period: 'today' },
  days: { period: 'custom', from: '2026-11-09', to: '2026-11-11' },
} as const

const WIDTHS = [360, 390, 399, 760, 1024, 1280, 1440, 1920] as const

// Playwright hides scrollbars, and one that arrives narrows what it scrolls on a real screen.
test.use({ locale: 'ru-RU', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

for (const width of WIDTHS)
  test(`a failed refresh is said in words with its retry and moves nothing at ${width}px`, async ({
    page,
  }, info) => {
    const fail = await serveFailing(page, width)
    const seen: Record<string, unknown> = {}
    for (const [name, state] of Object.entries(PERIODS)) {
      fail(false)
      await open(page, state)
      const before = await barState(page)
      fail(true)
      await failRefresh(page)
      const after = await barState(page)
      seen[name] = { before, after }
      expectSaid(name, after)
      expect.soft(after.bar, `${name}: the bar's height`).toBe(before.bar)
      expect.soft(after.body, `${name}: the top under the bar`).toBe(before.body)
      expect.soft(after.panel, `${name}: the panel's box`).toEqual(before.panel)
      expectInPlace(name, after.controls, before.controls)
      // The failure's own retry, at every width, asks again: answered, the failure goes.
      fail(false)
      await page
        .locator('.refresh-failed')
        .getByRole('button', { name: /Повторить/u })
        .click()
      await expect
        .soft(page.locator('.refresh-failed'), `${name}: the failure retried`)
        .toBeHidden()
    }
    await record(info, `bar-states failed ${width}`, seen)
  })

/**
 * The room a date has inside its field as the bar first gave it: 8.25rem at the root's 16px, less
 * the field's air of 12px at each end and its edge of 1px (`PeriodOwnDays`).
 */
const DATE_ROOM = 8.25 * 16 - 2 * 12 - 2

/** Each day's field: where it stands, and the room inside its air and edge. */
const fieldsOf = (page: Page) =>
  dayFields(page).evaluateAll((fields) =>
    fields.map((field) => {
      const { left, right, top } = field.getBoundingClientRect()
      const style = getComputedStyle(field)
      const air = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
      return { left, right, top, room: field.clientWidth - air }
    }),
  )

/** The two days stand in the window, each with a date's whole room, the last after the first. */
function expectDaysWhole(fields: Awaited<ReturnType<typeof fieldsOf>>, width: number) {
  expect(fields, "the days' fields").toHaveLength(2)
  const [from, to] = fields
  const after = (to?.left ?? 0) > (from?.right ?? 0) || (to?.top ?? 0) > (from?.top ?? 0)
  expect(after, 'the last day after the first').toBe(true)
  for (const field of fields) {
    expect(field.left, 'a day before the window').toBeGreaterThanOrEqual(0)
    expect(field.right, 'a day past the window').toBeLessThanOrEqual(width)
    expect(field.room, "a day's room for its date").toBeGreaterThanOrEqual(DATE_ROOM - 0.5)
  }
}

for (const width of WIDTHS)
  test(`days of one's own move neither the bar nor the panel at ${width}px`, async ({
    page,
  }, info) => {
    await serveFailing(page, width)
    await open(page, PERIODS.week)
    const week = await barState(page)
    await chooseOwnPeriod(page)
    await expect(dayFields(page).first()).toBeFocused()
    await frames(page)
    const days = await barState(page)
    const fields = await fieldsOf(page)
    await record(info, `bar-states days ${width}`, { week, days, fields })
    expect(days.bar, "the bar's height").toBe(week.bar)
    expect(days.body, 'the top under the bar').toBe(week.body)
    expectDaysWhole(fields, width)
  })

for (const width of [390, 760, 1440] as const)
  test(`a failed read leaves no live mark in the bar at ${width}px`, async ({ page }, info) => {
    const fail = await serveFailing(page, width)
    const seen: Record<string, unknown> = {}
    // A live period whose figures stand: its mark.
    await open(page, PERIODS.today)
    seen.live = await barState(page)
    expect((seen.live as BarState).mark, 'the live mark with figures').toBe(true)
    // A refresh that failed beside the figures it kept: no mark.
    fail(true)
    await failRefresh(page)
    seen.refreshFailed = await barState(page)
    expect((seen.refreshFailed as BarState).mark, 'the live mark beside a failure').toBe(false)
    // A read that failed with nothing to show: no mark.
    await page.goto(pageAt(PERIODS.today))
    await expect(page.locator('.platform-state-title')).toHaveCount(1)
    await frames(page)
    seen.readFailed = await barState(page)
    expect((seen.readFailed as BarState).mark, 'the live mark after a failed read').toBe(false)
    // An answer brings it back.
    fail(false)
    await page.locator('.analytics-refresh').click()
    await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
    await frames(page)
    seen.answered = await barState(page)
    expect((seen.answered as BarState).mark, 'the live mark once a read answers').toBe(true)
    await record(info, `bar-states mark ${width}`, seen)
  })

/** Where the bar's line ends, and the panel's content, and whether the panel scrolls. */
const rightEdges = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.analytics-panel')
    const line = document.querySelector('.period-bar-line')?.getBoundingClientRect()
    if (!panel || !line) return null
    const end = Number.parseFloat(getComputedStyle(panel).paddingRight)
    const left = panel.getBoundingClientRect().left + panel.clientLeft
    return {
      bar: line.right,
      panel: left + panel.clientWidth - end,
      scrolls: panel.scrollHeight > panel.clientHeight,
    }
  })

for (const width of [1280, 1440] as const)
  test(`the bar and the panel end on one right edge at ${width}px, scrolled or not`, async ({
    page,
  }, info) => {
    await serveFailing(page, width)
    const seen: Record<string, unknown> = {}
    for (const height of [500, 3000]) {
      await page.setViewportSize({ width, height })
      await open(page, PERIODS.week)
      const edges = await rightEdges(page)
      seen[height] = edges
      expect(edges?.scrolls, `${height}px high: the panel scrolls`).toBe(height === 500)
      expect(
        Math.abs((edges?.panel ?? Number.NaN) - (edges?.bar ?? Number.NaN)),
        `${height}px high: the panel's end against the bar's`,
      ).toBeLessThanOrEqual(0.5)
    }
    await record(info, `bar-states edges ${width}`, seen)
  })
