/**
 * On a screen where the list of sections and a section take turns (`AnalyticsView`), the list's
 * entries end on the right edge the bar and the open section end on, whether the list scrolls or
 * not. Both keep their scrollbar's room whether they scroll or not; the panel pays for it out of
 * its end inset, and the list kept it on top of its own, so its entries ended 10px short: 360
 * against 370 at 390px, 988 against 998 at 1024px. Read with the scrollbars a screen draws, at the
 * height of the set, where the list scrolls, and at a height where it does not, in both
 * languages; each run attaches what it measured.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { pageAt, record, serve } from './analyticsPage.ts'
import { test } from './test.ts'

// Playwright hides scrollbars, and the room this is about is the one the list keeps for its own.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

/** The windows where the list and a section take turns, each at the set's height. */
const WINDOWS = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
]

/** A height at which every section's entry stands in the list with no scroll. */
const TALL = 2600

/**
 * The page's sections: the overview, the token kinds, the quota's two, the pauses, the context's
 * composition, the timeline, the waits, the MCP activity and ten dimensions.
 */
const SECTIONS = 19

/** How far two edges may stand apart and still be one: the layout's rounding. */
const NEAR = 0.5

/**
 * The right edges of each entry of the list (`data-section`), of the bar's line, and whether the
 * list scrolls; with the section open instead, the edge of the panel's content and of the figures
 * at its top.
 */
const listEdges = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('.analytics-rail')
    const entries = [...document.querySelectorAll('.analytics-rail [data-section]')]
    return {
      scrolls: list ? list.scrollHeight > list.clientHeight : null,
      entries: entries.map((entry) => entry.getBoundingClientRect().right),
      bar: document.querySelector('.period-bar-line')?.getBoundingClientRect().right ?? null,
    }
  })

const sectionEdges = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.analytics-panel')
    if (!panel) throw new Error('no panel')
    const content =
      panel.getBoundingClientRect().left +
      panel.clientLeft +
      panel.clientWidth -
      Number.parseFloat(getComputedStyle(panel).paddingRight)
    return {
      content,
      figures:
        document.querySelector('[role="radiogroup"]:has([data-measure])')?.getBoundingClientRect()
          .right ?? null,
      bar: document.querySelector('.period-bar-line')?.getBoundingClientRect().right ?? null,
    }
  })

for (const locale of ['en', 'ru'] as const)
  test.describe(`in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    for (const { width, height } of WINDOWS)
      for (const tall of [false, true])
        test(`at ${width}px, the list ${tall ? 'whole' : 'scrolling'}, its entries end where the bar and the section do`, async ({
          page,
        }, info) => {
          await page.addInitScript(
            (chosen) => localStorage.setItem('valkama-locale', chosen),
            locale,
          )
          await serve(page)
          await page.setViewportSize({ width, height: tall ? TALL : height })
          await page.goto(pageAt({ by: 'work_item' }))
          await expect(page.locator('.analytics-rail [data-section]')).toHaveCount(SECTIONS)
          await expect(page.locator('.analytics-panel')).toBeHidden()
          await page.evaluate(() => document.fonts.ready)
          const list = await listEdges(page)

          await page.goto(pageAt({ by: 'work_item', open: 'section' }))
          await expect(page.locator('[role="radio"]:has([data-measure])')).toHaveCount(3)
          await page.evaluate(() => document.fonts.ready)
          const section = await sectionEdges(page)
          await record(info, `list edge ${locale} ${width}${tall ? ' tall' : ''}`, {
            list,
            section,
          })

          expect(list.scrolls, tall ? 'the list does not scroll' : 'the list scrolls').toBe(!tall)
          expect(list.bar, 'the bar over the list').not.toBeNull()
          expect(list.entries, 'every section has its entry').toHaveLength(SECTIONS)
          const farthest = Math.max(
            ...list.entries.map((right) => Math.abs(right - (list.bar ?? 0))),
          )
          expect.soft(farthest, 'the entry farthest from the bar').toBeLessThanOrEqual(NEAR)
          expect
            .soft(Math.abs(section.content - (section.bar ?? 0)), 'the section against the bar')
            .toBeLessThanOrEqual(NEAR)
          expect
            .soft(
              Math.abs((section.figures ?? 0) - section.content),
              "the section's figures against its edge",
            )
            .toBeLessThanOrEqual(NEAR)
          expect
            .soft(Math.abs((list.bar ?? 0) - (section.bar ?? 0)), 'the bar in both')
            .toBeLessThanOrEqual(NEAR)
        })
  })
