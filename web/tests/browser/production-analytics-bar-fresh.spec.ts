/**
 * On a phone the age of the analytics data reads as a caption, on the row of the filter and the
 * read again: muted text, no boundary of its own, outside the choice of the period, a gap from the
 * button after it. Only a refreshable live read shows the green mark.
 *
 * It keeps its room before the first answer, as it ages and beside a failure, in both languages
 * and on live and past periods, so nothing in the bar moves. A bar under 19rem has no room for a
 * failure beside it: there the failure stands in its place, in words and with its retry, and the
 * next answer brings the age back (DESIGN.md, Analytics, the bar).
 */
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { present } from '../support/present.ts'
import {
  barState,
  expectInPlace,
  expectSaid,
  failRefresh,
  frames,
  serveFailing,
} from './analyticsBarFailure.ts'
import { pageAt, record } from './analyticsPage.ts'
import { test } from './test.ts'

/** The narrowest windows, whose bar is under 19rem, and wider phones. */
const NARROW = 320
const WIDTHS = [NARROW, 360, 384, 390, 400, 430] as const

/** A past period and a live one. */
const PERIODS = { week: {}, today: { period: 'today' } } as const

test.use({ locale: 'ru-RU', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

/**
 * How the freshness stands: its age's box, its live mark's and the read again's, whether it is on
 * show, whether its ink is the muted token's, its weight, and what would make it read as a control.
 */
const freshState = (page: Page) =>
  page.evaluate(() => {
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
    probe.style.backgroundColor = 'var(--color-success)'
    probe.style.font = 'var(--font-line)'
    fresh?.append(probe)
    const tokens = getComputedStyle(probe)
    const expected = {
      ink: tokens.color,
      live: tokens.backgroundColor,
      weight: Number(tokens.fontWeight),
    }
    probe.remove()
    const paint = fresh ? getComputedStyle(fresh) : null
    const mark = document.querySelector('.analytics-bar-fresh-mark')
    return {
      age: rect(fresh?.querySelector('time')),
      refresh: rect(document.querySelector('.analytics-refresh')),
      period: rect(document.querySelector('.period-bar-periods')),
      mark: rect(mark?.checkVisibility({ visibilityProperty: true }) ? mark : null),
      liveInk: mark ? getComputedStyle(mark).backgroundColor : null,
      shown: fresh?.checkVisibility({ visibilityProperty: true }) ?? false,
      ink: paint?.color ?? null,
      weight: Number(paint?.fontWeight),
      expected,
      caption: fresh &&
        paint && {
          ground: paint.backgroundColor,
          border: [
            paint.borderTopWidth,
            paint.borderRightWidth,
            paint.borderBottomWidth,
            paint.borderLeftWidth,
          ],
          shadow: paint.boxShadow,
          outline: paint.outlineStyle,
          role: fresh.getAttribute('role'),
          focusable: fresh.tabIndex >= 0,
          inChoice: fresh.closest('[role="radiogroup"], [role="combobox"]') !== null,
        },
    }
  })

type FreshState = Awaited<ReturnType<typeof freshState>>

/** Holds every usage read until `release`; the double answers them then. */
async function holdReads(page: Page) {
  let holding = true
  const held: Route[] = []
  await page.route('**/api/analytics/usage?*', async (route) => {
    if (holding) held.push(route)
    else await route.fallback()
  })
  return {
    held,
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

function expectCaption(name: string, state: FreshState, live: boolean) {
  const { age, expected, mark, period, refresh } = state
  if (!age || !period || !refresh) throw new Error(`${name}: no caption or period`)
  expect.soft(state.shown, `${name}: the caption on show`).toBe(true)
  expect.soft(state.ink, `${name}: muted text`).toBe(expected.ink)
  expect.soft(state.weight, `${name}: caption weight`).toBe(expected.weight)
  expect.soft(state.caption, `${name}: text outside the choice of the period`).toEqual({
    ground: 'rgba(0, 0, 0, 0)',
    border: ['0px', '0px', '0px', '0px'],
    shadow: 'none',
    outline: 'none',
    role: null,
    focusable: false,
    inChoice: false,
  })
  expect.soft(age.top, `${name}: caption under the period`).toBeGreaterThan(period.bottom)
  expect.soft(refresh.left - age.right, `${name}: gap to the refresh`).toBeGreaterThanOrEqual(3)
  expect.soft(mark !== null, `${name}: a live mark`).toBe(live)
  if (!mark) return
  expect.soft(mark.right, `${name}: live mark before the age`).toBeLessThan(age.left)
  expect.soft(state.liveInk, `${name}: live mark ink`).toBe(expected.live)
}

type BarState = Awaited<ReturnType<typeof barState>>

/** One state at one width: nothing in the bar moved since before the first answer. */
function expectHeld(name: string, before: BarState | undefined, after: BarState | undefined) {
  if (!before || !after) throw new Error(`${name}: not measured`)
  expect.soft(after.bar, `${name}: the bar's height`).toBe(before.bar)
  expectInPlace(name, after.controls, before.controls)
}

/** The narrowest bar's state without the age, which a failure takes the place of. */
function ageless(states: Record<number, BarState> | undefined) {
  const state = states?.[NARROW]
  return state && { ...state, controls: { ...state.controls, fresh: null } }
}

/** The age at one width, its end where it was when it came. */
function expectAge(
  name: string,
  measured: { live: boolean; now: FreshState | undefined; rest: FreshState | undefined },
) {
  const { live, now, rest } = measured
  if (!now || !rest) throw new Error(`${name}: not measured`)
  expectCaption(name, now, live)
  expect
    .soft(now.age?.right, `${name}: the age's end moved`)
    .toBeCloseTo(rest.age?.right ?? Number.NaN, 0)
}

for (const locale of ['ru', 'en'] as const)
  for (const [from, period] of Object.entries(PERIODS))
    test(`the freshness reads as a caption, beside ${from} in ${locale}`, async ({
      page,
    }, info) => {
      const live = from === 'today'
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const fail = await serveFailing(page, NARROW)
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
          seen[state][width] = await freshState(page)
        }
      }

      // Before the first answer the freshness has no age to show.
      await walk('before')
      for (const width of WIDTHS)
        expect(seen.before?.[width]?.age, `before the answer at ${width}px`).toBeNull()
      await reads.release()
      await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
      await walk('rest')
      // A minute on, the age counts up: «9 s» becomes a minute. In one step, so the period's own
      // read falls at its end: one answered on the way put the next into the failure below.
      const age = await page.locator('.analytics-bar-fresh time').textContent()
      await page.clock.fastForward(60_000)
      await expect(page.locator('.analytics-bar-fresh time')).not.toHaveText(age ?? '')
      await walk('aged')
      fail(true)
      await failRefresh(page)
      await walk('failed')
      await record(info, `bar fresh ${locale} ${from}`, seen)

      const states = ['rest', 'aged', 'failed'] as const
      // The narrowest bar's failure has the age's place: there is no age to hold.
      const besides = states.flatMap((state) =>
        WIDTHS.filter((width) => state !== 'failed' || width !== NARROW).map((width) => ({
          state,
          width,
        })),
      )
      expect(besides).toHaveLength(states.length * WIDTHS.length - 1)
      for (const { state, width } of besides) {
        const name = `${state} at ${width}px`
        expectHeld(name, bars.before?.[width], bars[state]?.[width])
        expectAge(name, {
          live: live && state !== 'failed',
          now: seen[state]?.[width],
          rest: seen.rest?.[width],
        })
      }
      expectHeld('failed, without the age', ageless(bars.before), ageless(bars.failed))

      // A failure is said in words at every width; at the narrowest it has the age's place.
      for (const width of WIDTHS) {
        expectSaid(`failed at ${width}px`, present(bars.failed?.[width], `failed at ${width}px`))
      }
      expect(seen.rest?.[NARROW]?.shown, 'the age on show before the failure').toBe(true)
      expect(seen.failed?.[NARROW]?.shown, 'the age beside the failure').toBe(false)
      fail(false)
      await at(page, NARROW)
      await page.locator('.refresh-failed-retry').click()
      await expect(page.locator('.refresh-failed')).toHaveCount(0)
      const { shown } = await freshState(page)
      expect(shown, 'the age after the next answer').toBe(true)
    })
