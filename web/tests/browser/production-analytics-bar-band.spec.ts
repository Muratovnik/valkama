/**
 * The bar beside the reader's own span of days, 1108 to 1520px beside the app's navigation, in
 * either language, with and without a refresh that failed. The oracle is the requirement: the
 * reader's own period is said on its segment and its days are set in a panel over the page, so the
 * bar beside it takes as many rows as beside a week, a failure said included: two under 58rem of
 * bar, one from there up.
 *
 * At every width the read again stands inside the bar, no text the bar draws is cut by a box or
 * drawn past the bar's end, and pressing the read again scrolls nothing sideways. A failure is said
 * in its whole words. The browser reports no error on the way, a ResizeObserver loop included.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { pageAt, record } from './analyticsPage.ts'
import { NOW, serveLive } from './liveDouble.ts'
import { DAYS } from './served/analyticsBarBand.ts'
import { test } from './test.ts'
import { keepWindowErrors } from './windowErrors.ts'

/** The reader's own span of days. */
const OWN_DAYS = { period: 'custom', from: '2026-11-09', to: '2026-11-11' }

/** Windows around the narrow bar's 58rem and up, each with the rows of its bar. */
const BAND = [
  { width: 1108, rows: 2 },
  { width: 1170, rows: 2 },
  { width: 1220, rows: 2 },
  { width: 1240, rows: 1 },
  { width: 1280, rows: 1 },
  { width: 1360, rows: 1 },
  { width: 1440, rows: 1 },
  { width: 1520, rows: 1 },
] as const

/** The failure's words, which the bar says with its retry, or without it on a line short of room. */
const FAILED = { en: 'Could not refresh', ru: 'Не удалось обновить' }

const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))),
      ),
  )

/**
 * Every text the bar's line draws that is cut: drawn outside a box around it that hides what
 * overflows it, or past the line itself. Text hidden for assistive technology alone (`clip-path`)
 * is not drawn and not counted.
 */
const cutsOf = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.analytics-bar')
    const line = document.querySelector('.period-bar-line')
    if (!bar || !line) return [{ by: 'no bar', over: Number.NaN, text: '' }]
    const texts: Text[] = []
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (node.textContent?.trim()) texts.push(node as Text)
    const around = (text: Text) => {
      const boxes: Element[] = []
      for (let up = text.parentElement; up && up !== bar; up = up.parentElement) boxes.push(up)
      return boxes
    }
    const shown = (text: Text) =>
      around(text).every((box) => {
        const style = getComputedStyle(box)
        return style.clipPath === 'none' && style.visibility !== 'hidden'
      })
    return texts
      .filter((text) => shown(text))
      .flatMap((text) => {
        const range = document.createRange()
        range.selectNodeContents(text)
        const drawn = range.getBoundingClientRect()
        const clips = around(text).filter((box) => getComputedStyle(box).overflowX !== 'visible')
        return [...clips, line]
          .map((edge) => {
            const { left, right } = edge.getBoundingClientRect()
            const over = Math.max(left - drawn.left, drawn.right - right)
            return { by: edge.className, over: Math.round(over * 10) / 10, text: text.data.trim() }
          })
          .filter((one) => drawn.width > 0 && one.over > 0.5)
      })
  })

/**
 * Where the bar's parts stand, whether it is two rows, the room its line spares, and every text
 * it draws that is cut (`cutsOf`).
 */
async function barOf(page: Page) {
  const parts = await page.evaluate(() => {
    const box = (selector: string) => {
      const found = document.querySelector(selector)?.getBoundingClientRect()
      return found
        ? { top: found.top, bottom: found.bottom, left: found.left, right: found.right }
        : null
    }
    const periods = box('.period-bar-periods')
    const refresh = box('.analytics-refresh')
    const words = document.querySelector('.refresh-failed-words')
    // The read again under the periods' row is on the second of two rows.
    let rows = 0
    if (periods && refresh) rows = (refresh.top + refresh.bottom) / 2 > periods.bottom ? 2 : 1
    return {
      line: box('.period-bar-line'),
      periods,
      refresh,
      failureWords: words
        ? { hidden: words.classList.contains('visually-hidden'), ...box('.refresh-failed-words') }
        : null,
      rows,
    }
  })
  return { ...parts, cut: await cutsOf(page) }
}

type Bar = Awaited<ReturnType<typeof barOf>>

/** Every scroll the press of the read again could move: each box from it up to the page's. */
const scrolls = (page: Page) =>
  page.locator('.analytics-refresh').evaluate((button) => {
    const seen: number[] = []
    for (let up = button.parentElement; up; up = up.parentElement) seen.push(up.scrollLeft)
    return {
      seen,
      periods: document.querySelector('.period-bar-periods')?.getBoundingClientRect().left ?? 0,
    }
  })

/** The bar holds the read again and the periods, cuts no text, and takes `rows`. */
function expectFits(name: string, bar: Bar, rows: number) {
  const line = bar.line ?? { left: Number.NaN, right: Number.NaN }
  expect(bar.refresh?.right, `${name}: the read again past the bar`).toBeLessThanOrEqual(
    line.right + 0.5,
  )
  expect(bar.periods?.left, `${name}: the periods before the bar`).toBeGreaterThanOrEqual(
    line.left - 0.5,
  )
  expect(bar.cut, `${name}: text cut`).toEqual([])
  expect(bar.rows, `${name}: the bar's rows`).toBe(rows)
}

/** A failure is said in its words. */
function expectSaidWhole(name: string, bar: Bar) {
  expect(bar.failureWords?.hidden, `${name}: the failure said briefly`).toBe(false)
  const { left = 0, right = 0 } = bar.failureWords ?? {}
  expect(right - left, `${name}: the failure's words`).toBeGreaterThan(40)
}

/**
 * The page over the double, the newest record 9 s old, every error reported to the window kept,
 * and every usage read refused while `fail` says so.
 */
async function serveBand(page: Page) {
  const errors = await keepWindowErrors(page)
  await page.clock.install({ time: NOW })
  const double = await serveLive(page, DAYS)
  double.lastEventAt = new Date(NOW.getTime() - 9000)
  let failing = false
  // Registered last, so it is asked first: while failing, every read is refused.
  await page.route('**/api/analytics/usage?*', (route) =>
    failing
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      : route.fallback(),
  )
  return {
    fail: (now: boolean) => {
      failing = now
    },
    errors,
  }
}

/** Presses the read again and waits for what it says: the failure, when reads are refused. */
async function pressRefresh(page: Page, failure: string | null) {
  await page.locator('.analytics-refresh').click()
  if (failure) await expect(page.locator('.refresh-failed')).toContainText(failure)
  await frames(page)
}

for (const lang of ['en', 'ru'] as const)
  test.describe(`the bar beside an own span of days, ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('takes the rows of a week, a refresh failed or not', async ({ page }, info) => {
      const band = await serveBand(page)
      const seen: Record<number, { failed: Bar; standing: Bar }> = {}
      for (const { width, rows } of BAND) {
        const name = `${width}px`
        band.fail(false)
        await page.setViewportSize({ width, height: 900 })
        await page.goto(pageAt(OWN_DAYS))
        await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        await frames(page)
        const standing = await barOf(page)
        expectFits(`${name}, the reads standing`, standing, rows)
        band.fail(true)
        await pressRefresh(page, FAILED[lang])
        const bar = await barOf(page)
        seen[width] = { standing, failed: bar }
        expectFits(name, bar, rows)
        expectSaidWhole(name, bar)
        // The press of the read again scrolls nothing sideways.
        const before = await scrolls(page)
        await pressRefresh(page, FAILED[lang])
        expect(await scrolls(page), `${name}: scrolled by the press`).toEqual(before)
      }

      await record(info, `bar-band ${lang}`, seen)
      expect(await band.errors(), 'errors reported to the window').toEqual([])
    })
  })

for (const lang of ['en', 'ru'] as const)
  test.describe(`a week beside a failed refresh, ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('stays one line at 1280px', async ({ page }, info) => {
      const band = await serveBand(page)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(pageAt())
      await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      band.fail(true)
      await pressRefresh(page, FAILED[lang])
      const bar = await barOf(page)
      await record(info, `bar-band week ${lang}`, bar)
      expectFits('a week at 1280px', bar, 1)
      expect(await band.errors(), 'errors reported to the window').toEqual([])
    })
  })
