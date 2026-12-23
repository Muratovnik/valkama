/**
 * The freshness is one element of one width in every period (`AnalyticsBar`): the live mark of
 * «Now» and «Today» stands in room every period keeps, so choosing a period changes neither the
 * freshness's width nor the box of the filter's field beside it. The mark's room was kept only
 * while the period was live: the freshness stood 12px wider on «Now» and «Today» (101 against
 * 113 in English, 117 against 129 in Russian) and «Add filter» lost those 12px, 487 against 475
 * at 1440 in English. Read in both languages at the set's widths from 1024 up, with the scrollbars
 * a screen draws; each run attaches what it measured. A phone's rows keep the room only where they
 * fit with it, which they do not at 390 in Russian, and are read below.
 *
 * A period that is not live keeps that room only where it costs the bar nothing else. So each
 * period that is not live is read beside a second page given the rule from before the room was
 * kept, at a spread of widths and at widths around where room kept before anything else was given
 * up once cost the line a part the line without it keeps, such as the one line beside a span of
 * days. The bar is that page's bar — its rows, its height, the field's words, the room between its
 * parts, the age's form, the reader's own days and where the field starts — and differs from it at most by the freshness 12px wider,
 * those 12px taken from the field beside it, or from nothing on two rows, where the field stands
 * on the row above. At 1920 every period keeps the room, at 1440 every period of the bar's
 * own: beside a span of days in English the whole age takes it there. Narrowed to a width from the
 * widest and widened to it from the narrowest, the bar is the one a load at that width draws.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { LONG_FIGURES, pageAt, record, serve, WORLD } from './analyticsPage.ts'
import { test } from './test.ts'

// Playwright hides scrollbars, and the bar's line is what is left beside the page's own.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

/** The windows of the set wider than a phone, each at the height it is read at. */
const WINDOWS = [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]

/** The periods of the bar's own, the two live ones first. */
const PERIODS = ['now', 'today', 'week', 'weeks4']

/**
 * How much the field's box may move between periods: the chosen period's heavier weight moves it
 * by under half a pixel, which no reader sees.
 */
const NEAR = 1

/** The freshness's width and the filter field's box, to the hundredth of a pixel. */
const bar = (page: Page) =>
  page.evaluate(() => {
    // This body is serialized and evaluated in the page, so a module-scope helper would not be
    // in scope here.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
    const round = (value: number) => Math.round(value * 100) / 100
    const fresh = document.querySelector('.analytics-bar-fresh')?.getBoundingClientRect()
    const field = document.querySelector('.analytics-filter-add')?.getBoundingClientRect()
    if (!fresh || !field) throw new Error('no freshness or no filter field')
    return {
      fresh: round(fresh.width),
      field: { x: round(field.x), width: round(field.width) },
    }
  })

for (const locale of ['en', 'ru'] as const)
  test.describe(`in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    for (const { width, height } of WINDOWS)
      test(`at ${width}px the freshness and the filter's field keep their boxes in every period`, async ({
        page,
      }, info) => {
        await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
        await serve(page)
        await page.setViewportSize({ width, height })
        const seen: Record<string, Awaited<ReturnType<typeof bar>>> = {}
        for (const period of PERIODS) {
          await page.goto(pageAt({ period }))
          // The age is the newest record's, so the freshness has its words once the read answers.
          await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
          await page.evaluate(() => document.fonts.ready)
          seen[period] = await bar(page)
        }
        await record(info, `fresh room ${locale} ${width}`, seen)
        const week = seen.week
        expect(week, 'the week read').toBeTruthy()
        for (const period of PERIODS) {
          const at = seen[period]
          expect
            .soft(at?.fresh, `the freshness of ${period} against the week's`)
            .toBeCloseTo(week?.fresh ?? Number.NaN, 1)
          expect
            .soft(
              Math.abs((at?.field.x ?? Number.NaN) - (week?.field.x ?? 0)),
              `the field's start on ${period}`,
            )
            .toBeLessThanOrEqual(NEAR)
          expect
            .soft(
              Math.abs((at?.field.width ?? Number.NaN) - (week?.field.width ?? 0)),
              `the field's width on ${period}`,
            )
            .toBeLessThanOrEqual(NEAR)
        }
      })
  })

/** The windows every period that is not live is read at: phones, a section alone, the panel. */
const SPREAD = [380, 390, 768, 944, 1024, 1100, 1200, 1280, 1340, 1420, 1440, 1920]

/**
 * Widths around the edges of the bands where the room kept before anything else was given up once
 * cost the line a part the line without the room keeps: the words, the room between the parts, the
 * one line, or the narrow bar's arrangement of its rows.
 */
const BANDS = {
  en: [455, 465, 960, 970, 1025, 1030, 1150, 1155, 1325, 1335, 1345, 1355, 1455, 1465, 1630, 1640],
  ru: [
    540, 545, 600, 615, 800, 810, 1045, 1050, 1120, 1130, 1235, 1245, 1385, 1390, 1430, 1435, 1540,
    1550, 1730, 1740,
  ],
}

/** The widths where a period keeps the mark's room: the reader's own days need a wider bar. */
const roomy = (period: string) => (period === 'custom' ? [1920] : [1440, 1920])

/** The live mark's room: the mark, `--space-2`, and the gap after it, `--space-1`. */
const ROOM = 12

/** The periods that are not live: two of the bar's own and days of the reader's choosing. */
const UNLIVE: Record<string, string>[] = [
  { period: 'week' },
  { period: 'weeks4' },
  { period: 'custom', from: '2026-11-02', to: '2026-11-11' },
]

/** The rule before the room was kept: no room for the live mark in a period that is not live. */
const WITHOUT_ROOM = '.analytics-bar-fresh::before { padding-inline-start: 0 !important; }'

/**
 * The bar's form: what it shows a reader, which the room must not change, then the freshness's
 * width and the field's, to the hundredth of a pixel, and whether the freshness stands on a row
 * under the field's, as on two rows wider than a phone.
 */
const form = (page: Page) =>
  page.evaluate(() => {
    // This body is serialized and evaluated in the page, so a module-scope helper would not be
    // in scope here.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
    const round = (value: number) => Math.round(value * 100) / 100
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
    const bar = box('.analytics-bar')
    const fresh = document.querySelector<HTMLElement>('.analytics-bar-fresh')
    const field = box('.analytics-filter-add')
    const line = document.querySelector('.period-bar-line')
    const read = document.querySelector('.period-bar-end')
    if (!bar || !fresh?.dataset.age || !field || !line || !read) throw new Error('no bar')
    const freshBox = fresh.getBoundingClientRect()
    const parts = [
      '.period-bar-periods',
      '.analytics-filter-add',
      '.analytics-bar-fresh',
      '.analytics-refresh',
      '.period-bar-own',
    ].flatMap((selector) => box(selector) ?? [])
    const own = box('.period-bar-own')
    return {
      shown: {
        rows: new Set(parts.map((part) => Math.round(part.top + part.height / 2))).size,
        height: round(bar.height),
        fieldWords: document.querySelector('.analytics-filter-add-short') ? 'short' : 'whole',
        gaps: `${getComputedStyle(line).columnGap} ${getComputedStyle(read).columnGap}`,
        age: fresh.dataset.age,
        own: own ? round(own.width) : null,
        fieldStart: round(field.x),
      },
      fresh: round(freshBox.width),
      field: round(field.width),
      under: freshBox.top >= field.bottom - 0.5,
    }
  })

type Form = Awaited<ReturnType<typeof form>>

/** Two frames: the line's fit after its room changed, and the one its answer stands in. */
const settled = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )

/** Opens a period at a width and reads the bar once the read has answered and the type arrived. */
async function formAt(page: Page, width: number, period: Record<string, string>) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(pageAt(period))
  await expect(page.locator('.analytics-bar-fresh time')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await settled(page)
  return form(page)
}

/** Two widths to the hundredth a reading is rounded to. */
const near = (value: number, expected: number) => Math.abs(value - expected) < 0.05

/**
 * How the bar differs from the bar of the line without the room: `none`, `room` for the room
 * kept, or what else it changed.
 */
function difference(standing: Form, without: Form) {
  const shown = JSON.stringify(standing.shown)
  const reference = JSON.stringify(without.shown)
  if (shown !== reference) return `the bar ${reference} became ${shown}`
  if (near(standing.fresh, without.fresh) && near(standing.field, without.field)) return 'none'
  const taken = without.under ? 0 : ROOM
  return near(standing.fresh - without.fresh, ROOM) && near(without.field - standing.field, taken)
    ? 'room'
    : `the freshness ${without.fresh} became ${standing.fresh}, the field ${without.field} became ${standing.field}`
}

for (const locale of ['en', 'ru'] as const)
  for (const [data, world] of Object.entries({ world: WORLD, long: LONG_FIGURES }))
    test(`in ${locale}, ${data}, a period that is not live has the bar of the line without the mark's room, or that bar with the room`, async ({
      context,
      page,
    }, info) => {
      test.setTimeout(420_000)
      await context.addInitScript(
        (chosen) => localStorage.setItem('valkama-locale', chosen),
        locale,
      )
      const without = await context.newPage()
      await without.addInitScript((rule) => {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync(rule)
        document.adoptedStyleSheets = [sheet]
      }, WITHOUT_ROOM)
      await serve(page, world)
      await serve(without, world)
      const widths = [...SPREAD, ...BANDS[locale]].toSorted((one, other) => one - other)
      const seen: Record<string, string> = {}
      const resized: Record<string, { loaded: string; resized: string }> = {}
      for (const period of UNLIVE) {
        const loaded = new Map<number, Form>()
        for (const width of widths) {
          const [standing, reference] = await Promise.all([
            formAt(page, width, period),
            formAt(without, width, period),
          ])
          loaded.set(width, standing)
          seen[`${period.period} at ${width}px`] = difference(standing, reference)
        }
        // From the widest down to each width, then from the narrowest up to it.
        for (const [way, order] of [
          ['narrowed', widths.toReversed()],
          ['widened', widths],
        ] as const)
          for (const width of order) {
            await page.setViewportSize({ width, height: 900 })
            await settled(page)
            resized[`${period.period} ${way} to ${width}px`] = {
              resized: JSON.stringify(await form(page)),
              loaded: JSON.stringify(loaded.get(width)),
            }
          }
      }
      await record(info, `bar form ${locale} ${data}`, { seen, resized })
      expect(Object.keys(seen), 'the readings').toHaveLength(UNLIVE.length * widths.length)
      expect(Object.keys(resized), 'the readings resized').toHaveLength(
        2 * UNLIVE.length * widths.length,
      )
      expect(
        Object.entries(seen).filter(([, kind]) => kind !== 'none' && kind !== 'room'),
        'the bar where it is neither the bar without the room nor that bar with it',
      ).toEqual([])
      expect(
        Object.entries(resized).filter(([, { resized: now, loaded }]) => now !== loaded),
        'the bar resized to a width against the bar loaded at it',
      ).toEqual([])
      for (const period of UNLIVE)
        for (const width of roomy(period.period ?? ''))
          expect
            .soft(
              seen[`${period.period} at ${width}px`],
              `the room of ${period.period} at ${width}px`,
            )
            .toBe('room')
    })
