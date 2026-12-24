/**
 * On a phone the age of the analytics data reads as a caption. In the free space in the periods'
 * last row it takes no boundary of its own and keeps a clock and an inset. Where it stands below
 * the period choices it keeps its muted detail text and a gap from the refresh button.
 *
 * The caption reserves its room before the read and through aging and failure, in both languages
 * and on live and past periods. Only a refreshable live read shows the green mark.
 */
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import {
  barState,
  expectInPlace,
  failRefresh,
  frames,
  serveFailing,
} from './analyticsBarFailure.ts'
import { pageAt, record } from './analyticsPage.ts'
import { test } from './test.ts'

const CELL = 320
const WIDTHS = [CELL, 360, 384, 390, 395, 399, 400, 430] as const

const LABEL = { en: 'Period', ru: 'Период' } as const

/** A past period and a live one. */
const PERIODS = { week: {}, today: { period: 'today' } } as const

test.use({ locale: 'ru-RU', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

/**
 * How the freshness stands: its age's box and the read again's, its live mark's, its clock's (the
 * glyph in it), the sizes of its type and of a period's, whether its ink is the muted token's,
 * whether it is in the cell (its age on the periods' last line), the last period's right edge,
 * and whether a period's name is cut.
 */
const freshState = (page: Page, label: string) =>
  page.evaluate((name) => {
    // This body is serialized and evaluated in the page, so a module-scope
    // helper would not be in scope here.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
    const rect = (found: Element | null | undefined) => {
      const box = found?.getBoundingClientRect()
      return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null
    }
    const fresh = document.querySelector<HTMLElement>('.analytics-bar-fresh')
    const probe = document.createElement('span')
    probe.style.color = 'var(--color-text-muted)'
    fresh?.append(probe)
    probe.style.backgroundColor = 'var(--color-success)'
    probe.style.font = 'var(--font-line)'
    const tokens = getComputedStyle(probe)
    const muted = tokens.color
    const liveInk = tokens.backgroundColor
    const detailWeight = Number(tokens.fontWeight)
    probe.remove()
    const group = document.querySelector(`[role="radiogroup"][aria-label="${name}"]`)
    const periods = [...(group?.querySelectorAll('[role="radio"]') ?? [])]
    const last = periods.at(-1)
    const freshPaint = fresh ? getComputedStyle(fresh) : null
    const chosen = periods.find((period) => period.getAttribute('aria-checked') === 'true')
    const mark = document.querySelector('.analytics-bar-fresh-mark')
    const clock = fresh?.querySelector('svg')
    const cut = periods.some((period) =>
      [period, ...period.querySelectorAll('*')].some(
        (box) => getComputedStyle(box).overflowX !== 'visible' && box.scrollWidth > box.clientWidth,
      ),
    )
    return {
      age: rect(fresh?.querySelector('time')),
      refresh: rect(document.querySelector('.analytics-refresh')),
      mark: rect(mark?.checkVisibility({ visibilityProperty: true }) ? mark : null),
      clock: rect(clock?.checkVisibility({ visibilityProperty: true }) ? clock : null),
      last: rect(last),
      track: rect(group),
      periods: periods.length,
      detailWeight,
      activeInk: chosen ? getComputedStyle(chosen).color : null,
      ink: freshPaint?.color ?? null,
      mutedInk: muted,
      liveInk: mark ? getComputedStyle(mark).backgroundColor : null,
      expectedLiveInk: liveInk,
      caption: fresh &&
        freshPaint && {
          ground: freshPaint.backgroundColor,
          border: [
            freshPaint.borderTopWidth,
            freshPaint.borderRightWidth,
            freshPaint.borderBottomWidth,
            freshPaint.borderLeftWidth,
          ],
          shadow: freshPaint.boxShadow,
          outline: freshPaint.outlineStyle,
          role: fresh.getAttribute('role'),
          focusable: fresh.tabIndex >= 0,
          inChoice: fresh.closest('[role="radiogroup"]') !== null,
        },
      periodsCut: cut,
      size: fresh ? Number.parseFloat(getComputedStyle(fresh).fontSize) : Number.NaN,
      weight: fresh ? Number(getComputedStyle(fresh).fontWeight) : Number.NaN,
      periodWeight: periods[0] ? Number(getComputedStyle(periods[0]).fontWeight) : Number.NaN,
    }
  }, label)

type FreshState = Awaited<ReturnType<typeof freshState>>

/** Holds every usage read until `release`, and again from `hold`; the double answers them then. */
async function holdReads(page: Page) {
  let holding = true
  const held: Route[] = []
  await page.route('**/api/analytics/usage?*', async (route) => {
    if (holding) held.push(route)
    else await route.fallback()
  })
  return {
    held,
    hold() {
      holding = true
    },
    async release() {
      holding = false
      for (const route of held.splice(0)) await route.fallback()
    },
  }
}

async function at(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await page.evaluate(() => document.fonts.ready)
  await frames(page)
}

function expectCaption(name: string, state: FreshState, cell: boolean, live: boolean) {
  const { age, track, last, refresh, clock, mark } = state
  if (!age || !track || !last || !refresh) throw new Error(`${name}: no caption or period track`)
  expect.soft(state.periods, `${name}: period choices`).toBe(5)
  expect.soft(state.periodsCut, `${name}: a cut period`).toBe(false)
  expect.soft(state.ink, `${name}: muted text`).toBe(state.mutedInk)
  expect.soft(state.ink, `${name}: distinct from the chosen period`).not.toBe(state.activeInk)
  expect.soft(state.caption, `${name}: text outside the period choices`).toEqual({
    ground: 'rgba(0, 0, 0, 0)',
    border: ['0px', '0px', '0px', '0px'],
    shadow: 'none',
    outline: 'none',
    role: null,
    focusable: false,
    inChoice: false,
  })

  if (cell) {
    expect.soft(state.weight, `${name}: caption weight`).toBeLessThan(state.periodWeight)
    expect.soft(age.top, `${name}: caption on the last row`).toBeGreaterThanOrEqual(last.top)
    expect.soft(age.bottom, `${name}: caption on the last row`).toBeLessThanOrEqual(last.bottom)
    expect.soft(track.right - age.right, `${name}: clear inset`).toBeGreaterThanOrEqual(6)
    expect
      .soft(track.right - age.right, `${name}: follows the trailing edge`)
      .toBeLessThanOrEqual(12)
    if (!clock) throw new Error(`${name}: no clock beside the age`)
    expect
      .soft(clock.left, `${name}: clock clear of last period`)
      .toBeGreaterThanOrEqual(last.right)
    expect.soft(clock.right, `${name}: clock before the age`).toBeLessThan((mark ?? age).left)
    expect.soft(clock.bottom - clock.top, `${name}: clock height`).toBeLessThanOrEqual(state.size)
  } else {
    expect.soft(age.top, `${name}: caption under periods`).toBeGreaterThan(track.bottom)
    expect.soft(refresh.left - age.right, `${name}: gap to the refresh`).toBeGreaterThanOrEqual(3)
    expect.soft(state.weight, `${name}: caption weight`).toBe(state.detailWeight)
    expect.soft(clock, `${name}: the clock below the track`).toBeNull()
  }

  if (live) {
    if (!mark) throw new Error(`${name}: no live mark`)
    expect.soft(mark.right, `${name}: live mark before the age`).toBeLessThan(age.left)
    expect.soft(state.liveInk, `${name}: live mark ink`).toBe(state.expectedLiveInk)
  } else {
    expect.soft(mark, `${name}: live mark on a past or failed read`).toBeNull()
  }
}

type BarState = Awaited<ReturnType<typeof barState>>

/**
 * One state at one width: the freshness in the cell, or under the periods in the detail type;
 * a live period's mark before its age; and nothing in the bar moved since before the first
 * answer, nor the age's end since it came.
 */
function expectState(
  name: string,
  measured: {
    after: BarState | undefined
    before: BarState | undefined
    cell: boolean
    live: boolean
    now: FreshState | undefined
    rest: FreshState | undefined
  },
) {
  const { now, rest, before, after } = measured
  if (!now || !rest || !before || !after) throw new Error(`${name}: not measured`)
  expectCaption(name, now, measured.cell, measured.live)
  // Nothing in the bar moves as it comes, counts up or a failure is said.
  expect.soft(after.bar, `${name}: the bar's height`).toBe(before.bar)
  expectInPlace(name, after.controls, before.controls)
  expect
    .soft(now.age?.right, `${name}: the age's end moved`)
    .toBeCloseTo(rest.age?.right ?? Number.NaN, 0)
}

for (const locale of ['ru', 'en'] as const)
  for (const [from, period] of Object.entries(PERIODS))
    test(`the freshness reads as a caption, beside ${from} in ${locale}`, async ({
      page,
    }, info) => {
      const label = LABEL[locale]
      const live = from === 'today'
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const fail = await serveFailing(page, CELL)
      const reads = await holdReads(page)
      await page.goto(pageAt(period))
      await expect.poll(() => reads.held.length).toBeGreaterThan(0)

      const bars: Record<string, Record<number, Awaited<ReturnType<typeof barState>>>> = {}
      const seen: Record<string, Record<number, FreshState>> = {}
      const walk = async (state: string) => {
        bars[state] = {}
        seen[state] = {}
        for (const width of WIDTHS) {
          await at(page, width)
          bars[state][width] = await barState(page)
          seen[state][width] = await freshState(page, label)
        }
      }

      // Before the first answer the freshness has no age to show.
      await walk('before')
      for (const width of WIDTHS)
        expect(seen.before?.[width]?.age, `before the answer at ${width}px`).toBeNull()
      await reads.release()
      await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
      await walk('rest')
      // A minute on, the age counts up: «9 s» becomes a minute. A live period has read itself again
      // by then, and stands as live while that read is out. The clock jumps rather than runs: run
      // through, the minute would pass the read's own deadline too, on the page's clock, before the
      // answer could come, and a machine slow to answer would see a failed read and no live mark.
      const age = await page.locator('.analytics-bar-fresh time').textContent()
      reads.hold()
      await page.clock.fastForward(60_000)
      await expect(page.locator('.analytics-bar-fresh time')).not.toHaveText(age ?? '')
      await expect.poll(() => reads.held.length > 0, 'the read again, of a live period').toBe(live)
      await walk('aged')
      await reads.release()
      fail(true)
      await failRefresh(page)
      await walk('failed')
      await record(info, `bar fresh cell ${locale} ${from}`, seen)

      for (const state of ['rest', 'aged', 'failed'] as const)
        for (const width of WIDTHS)
          expectState(`${state} at ${width}px`, {
            now: seen[state]?.[width],
            rest: seen.rest?.[width],
            before: bars.before?.[width],
            after: bars[state]?.[width],
            cell: width === CELL,
            live: live && state !== 'failed',
          })
    })
