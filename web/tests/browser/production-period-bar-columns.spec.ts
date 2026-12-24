/**
 * The periods of a page's bar, in Analytics, Agent decisions and Volumes, in both languages. The
 * oracle is DESIGN.md (Segmented choice; Analytics, the bar).
 *
 * Wider than a phone they are segments: where one line has no room for them they wrap in columns
 * of one width, every line but the last full and each period under the one at its place on the
 * first line; the page never scrolls sideways and the period chosen stands in the window.
 *
 * On a phone they are a list on the row of the space's button, drawn as that button is: as segments
 * they took two or three lines of the window under a line of the space's own. The list offers the
 * same periods and names the one chosen, and choosing one moves nothing in the bar.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'
import { pageAt, serve } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { chooseOwnPeriod, dayFields, periodList } from './periodList.ts'
import { spaceScope } from './planningFixtures.ts'
import { missesOf, segmentLines } from './segmentLines.ts'
import { test } from './test.ts'

const LABEL = { en: 'Period', ru: 'Период' } as const
const TRACK = (locale: keyof typeof LABEL) => `[role="radiogroup"][aria-label="${LABEL[locale]}"]`
/** Windows whose bar is wider than a phone's rows (30rem), and back. */
const WIDTHS = [560, 600, 1024, 1280, 1024, 600, 560] as const
/** Phones, and the window whose bar the navigation beside it leaves as narrow as theirs. */
const NARROW = [320, 390, 480, 768] as const

/** Each page with its periods, `Custom` last, and how it is opened against the doubles. */
const PAGES = {
  analytics: {
    periods: 5,
    open: async (page: Page) => {
      await serve(page)
      await page.goto(pageAt())
    },
  },
  decisions: {
    periods: 4,
    open: async (page: Page) => {
      await installBackend(page)
      await page.goto(
        serializePlatformRoute({ module_id: 'decisions', scope: spaceScope, state: {} }),
      )
    },
  },
  volumes: {
    periods: 4,
    open: async (page: Page) => {
      await installBackend(page)
      // Routed after the backend's own, so these answer.
      await page.route('**/api/planning/volumes?*', (route) =>
        route.fulfill({ json: volumesAnswer() }),
      )
      await page.route('**/api/planning/commits/unattached?*', (route) =>
        route.fulfill({ json: { total: 0, items: [] } }),
      )
      await page.goto(
        serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }),
      )
    },
  },
} as const

/** Whether the page scrolls sideways, and whether the period chosen stands in the window. */
const windowOf = (page: Page, track: string) =>
  page.evaluate((selector) => {
    const root = document.scrollingElement ?? document.documentElement
    const chosen = document.querySelector(`${selector} [aria-checked="true"]`)
    const box = chosen?.getBoundingClientRect()
    return {
      sideways: root.scrollWidth > root.clientWidth,
      chosen: box ? box.left >= 0 && box.right <= root.clientWidth + 0.5 : null,
    }
  }, track)

/** The lines' misses, with the page's sideways scroll and a chosen period out of the window. */
async function misses(page: Page, track: string) {
  const [periods] = await segmentLines(page, [track])
  const shown = await windowOf(page, track)
  return [
    ...(periods ? missesOf(periods) : ['no periods']),
    ...(shown.sideways ? ['the page scrolls sideways'] : []),
    ...(shown.chosen === true ? [] : [`the period chosen in the window: ${shown.chosen}`]),
  ]
}

/**
 * The row a phone's bar opens with: the space's button and the periods' list, each with its
 * chevron, how high the bar is, and whether the page scrolls sideways.
 */
const phoneRow = (list: Locator) =>
  list.evaluate((period) => {
    const line = period.closest('.period-bar-line')
    // What is missing measures as the whole line, which no expectation of a part of it takes.
    const box = (element: Element = line ?? period) => element.getBoundingClientRect()
    const space = line?.querySelector('[data-scope-choice="section"]') ?? undefined
    const drawn = (trigger?: Element) => {
      const outer = box(trigger)
      const glyph = trigger?.querySelector('svg') ?? undefined
      const chevron = box(glyph)
      return {
        top: outer.top,
        height: outer.height,
        chevron: chevron.height,
        inset: outer.right - chevron.right,
        ink: glyph ? getComputedStyle(glyph).color : null,
      }
    }
    const root = document.scrollingElement ?? document.documentElement
    return {
      space: drawn(space),
      period: drawn(period),
      gap: box(period).left - box(space).right,
      bar: box(line?.parentElement ?? undefined).height,
      end: box().right - box(period).right,
      sideways: root.scrollWidth > root.clientWidth,
    }
  })

for (const [name, { periods, open }] of Object.entries(PAGES))
  for (const locale of ['en', 'ru'] as const) {
    test(`the periods of ${name} line their lines up at every width in ${locale}`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width: WIDTHS[0], height: 844 })
      await open(page)
      const track = TRACK(locale)
      await expect(page.locator(`${track} [role="radio"]`)).toHaveCount(periods)
      await page.evaluate(() => document.fonts.ready)
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 844 })
        await expect
          .poll(() => misses(page, track), { message: `${name} ${locale} at ${width}px` })
          .toEqual([])
      }
    })

    test(`the periods of ${name} are a list beside the space where the bar is narrow in ${locale}`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width: 600, height: 844 })
      await open(page)
      const radios = page.locator(`${TRACK(locale)} [role="radio"]`)
      await expect(radios).toHaveCount(periods)
      const names = await radios.allTextContents()
      const list = periodList(page)
      await expect(list).toHaveCount(0)

      for (const width of NARROW) {
        await page.setViewportSize({ width, height: 844 })
        await expect(list).toBeVisible()
        await expect(radios).toHaveCount(0)
        const row = await phoneRow(list)
        expect(row.space, `${width}px: the space's button and the list`).toEqual(row.period)
        expect(row.period.chevron, `${width}px: a chevron`).toBe(18)
        expect(row.gap, `${width}px: the space's end`).toBeGreaterThanOrEqual(8)
        expect(row.end, `${width}px: the list against the bar's end`).toBeCloseTo(0, 0)
        expect(row.sideways, `${width}px: the page scrolls sideways`).toBe(false)
      }

      // Each period, the reader's own named by its days once chosen.
      await page.setViewportSize({ width: NARROW[0], height: 844 })
      // The navigation beside the bar leaves a frame after the window has narrowed.
      const rowEnd = async () => {
        const { end } = await phoneRow(list)
        return end
      }
      await expect.poll(rowEnd).toBeCloseTo(0, 0)
      const before = await phoneRow(list)
      for (const chosen of names.slice(0, -1)) {
        await list.click()
        const offered = page.getByRole('option')
        await expect(offered).toHaveText(names)
        await offered.filter({ hasText: chosen }).click()
        await expect(list).toHaveText(chosen)
        const after = await phoneRow(list)
        expect(after.bar, `${chosen}: the bar's height`).toBe(before.bar)
        expect(after.end, `${chosen}: the list's end`).toBeCloseTo(before.end, 0)
        expect(after.sideways, `${chosen}: the page scrolls sideways`).toBe(false)
      }
      await chooseOwnPeriod(page)
      await expect(dayFields(page).first()).toBeFocused()
      const own = await phoneRow(list)
      expect(own.bar, "the reader's own: the bar's height").toBe(before.bar)
      expect(own.end, "the reader's own: the list's end").toBeCloseTo(before.end, 0)
      expect(own.sideways, "the reader's own: the page scrolls sideways").toBe(false)
    })
  }
