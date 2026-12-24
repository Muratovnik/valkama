/**
 * The core of a section's table stands in its frame as it opens, at 1024px and wider, in the real
 * app over the browser double. The oracle is the requirement (`DESIGN.md`, Analytics): the name,
 * the three measures, the period before and the change stand in the table's width as it opens,
 * under every measure, and the tokens by kind after them are reached by the table's own sideways
 * scroll; words a cell says in a figure's place keep to the width the column's figures give them.
 *
 * The tasks served have figures as long as a busy month gives, and a third of them costs with no
 * price at all, which say only how many tokens go without one. Under the time, the cost and the
 * tokens, in Russian and in English, for «Today» and the past four weeks, the change ends inside
 * the frame of the section's table at 1280 and 1024 pixels and inside the frame of the side panel
 * of every value at 1024 and 1440; every cell that says words in a figure's place keeps them inside
 * its cell. Said on one line, the cost of no price made its column twice its figures' width and
 * stood the change past the frame. Where the table has room, at 1920 pixels, those words keep to
 * one line, and under the tokens the kinds still scroll sideways. Each run prints what it measured.
 *
 * At 18 000 dollars a task, where no step brings the core of the side panel's table into its frame
 * in Russian, the table stands at its closest step and its change no more than its heading's
 * excess past the frame: fallen back to two lines alone, the change stood 137px past it.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openReport, pageAt, record, serve } from './analyticsPage.ts'
import { DEAR, NO_PRICE } from './served/analyticsTableCore.ts'
import { test } from './test.ts'

const MEASURES = ['time', 'cost', 'tokens'] as const
const PERIODS = ['today', 'weeks4'] as const

/** How many rows the fixture gives a period: twelve tasks today, and so within four weeks. */
const ROWS = 12

/** The section's table, or the side panel's of every value. */
const PLACES = {
  section: { root: '.analytics-panel .spending-table', widths: [1280, 1024] },
  every: { root: '[data-detail="all"] .spending-table', widths: [1440, 1024] },
} as const

/** The address of the task section, or of its side panel of every value, in `period` and `measure`. */
function addressOf(place: keyof typeof PLACES, period: string, measure: string) {
  const state: Record<string, string> = { by: 'work_item', period, measure }
  if (place === 'every') state.detail = JSON.stringify({ by: 'work_item', all: true })
  return pageAt(state)
}

/**
 * Opens the address at `width`: the section's report through the rail, the side panel straight
 * from its address, since at 1024px its drawer covers the rail.
 */
async function open(page: Page, place: keyof typeof PLACES, width: number, address: string) {
  if (place === 'section') {
    await openReport(page, width, address)
    return
  }
  await page.setViewportSize({ width, height: 1000 })
  await page.goto(address)
}

/**
 * How the table under `root` stands: where its core ends against its frame's end, the last of its
 * headings marked as its core (`data-core`); how far its frame scrolls sideways; and each cell
 * that says words in a figure's place (`data-words`), with how far its words run past its content
 * box at either end and on how many lines they stand.
 */
const stand = (page: Page, root: string) =>
  page.evaluate((chosen) => {
    const table = document.querySelector<HTMLElement>(chosen)
    const frame = table?.querySelector<HTMLElement>('[data-region="table-frame"]')
    if (!table || !frame) throw new Error(`no table under ${chosen}`)
    const edges = frame.getBoundingClientRect()
    const core = [...table.querySelectorAll<HTMLElement>('thead th[data-core="true"]')]
    const last = core.at(-1)
    const words = [...table.querySelectorAll<HTMLElement>('td[data-words]')].map((cell) => {
      const style = getComputedStyle(cell)
      const box = cell.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(cell.querySelector('span') ?? cell)
      const said = range.getBoundingClientRect()
      const line = Number.parseFloat(style.lineHeight)
      return {
        text: cell.textContent.trim(),
        past: Math.max(
          box.left + Number.parseFloat(style.paddingLeft) - said.left,
          said.right - (box.right - Number.parseFloat(style.paddingRight)),
        ),
        lines: Math.round(said.height / line),
      }
    })
    return {
      fit: table.dataset.fit,
      rows: table.querySelectorAll('tbody tr').length,
      core: core.map((cell) => cell.textContent.trim()),
      corePast: last
        ? Math.round((last.getBoundingClientRect().right - edges.right) * 100) / 100
        : null,
      scroll: frame.scrollWidth - frame.clientWidth,
      words,
    }
  }, root)

for (const locale of ['ru', 'en'] as const)
  test.describe(`in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await serve(page, NO_PRICE)
    })

    for (const [place, { root, widths }] of Object.entries(PLACES) as [
      keyof typeof PLACES,
      (typeof PLACES)[keyof typeof PLACES],
    ][])
      for (const period of PERIODS)
        test(`${place}: the core of the task table of ${period} stands in its frame as it opens`, async ({
          page,
        }, info) => {
          const seen: Record<string, Awaited<ReturnType<typeof stand>>> = {}
          for (const width of widths)
            for (const measure of MEASURES) {
              await open(page, place, width, addressOf(place, period, measure))
              const rows = page.locator(`${root} tbody tr`)
              await expect(rows).toHaveCount(ROWS)
              await page.evaluate(() => document.fonts.ready)
              const at = await stand(page, root)
              seen[`${width} ${measure}`] = at
              const where = `${place} ${period} ${measure} at ${width}px`
              // The core: the name, the three measures, the period before and the change.
              expect(at.core, `${where}: the core's headings`).toHaveLength(6)
              expect
                .soft(at.corePast, `${where}: the change past the frame`)
                .toBeLessThanOrEqual(0.5)
              // A third of the tasks costs with no price: their cost, the cost before and, under
              // the cost, the change say so in words.
              expect(at.words.length, `${where}: cells of words`).toBeGreaterThanOrEqual(4)
              for (const cell of at.words)
                expect
                  .soft(cell.past, `${where}: «${cell.text}» past its cell`)
                  .toBeLessThanOrEqual(0.5)
            }
          await record(info, `table core ${locale} ${place} ${period}`, seen)
        })

    test('with room, words in a figure’s place keep to one line, and the kinds still scroll', async ({
      page,
    }, info) => {
      await openReport(page, 1920, addressOf('section', 'weeks4', 'cost'))
      await expect(page.locator(`${PLACES.section.root} tbody tr`)).toHaveCount(ROWS)
      await page.evaluate(() => document.fonts.ready)
      const wide = await stand(page, PLACES.section.root)

      await openReport(page, 1280, addressOf('section', 'weeks4', 'tokens'))
      await expect(page.locator(`${PLACES.section.root} tbody tr`)).toHaveCount(ROWS)
      await page.evaluate(() => document.fonts.ready)
      const kinds = await stand(page, PLACES.section.root)
      await record(info, `table core ${locale} room`, { wide, kinds })

      expect(wide.words.length, 'cells of words at 1920px').toBeGreaterThanOrEqual(4)
      for (const cell of wide.words) expect.soft(cell.lines, `«${cell.text}» at 1920px`).toBe(1)
      expect(wide.scroll, 'the table at 1920px scrolls sideways').toBe(0)
      // The kinds after the change are past the frame, and the frame scrolls to them.
      expect(kinds.corePast, 'the change past the frame').toBeLessThanOrEqual(0.5)
      expect(kinds.scroll, 'the kinds in the frame: nothing to scroll').toBeGreaterThan(0)
    })
  })

/**
 * How far past the frame the change may stand where no step brings the core in: the width the
 * heading of the period before, kept whole, asks beyond the frame at `close`, 12.1px in Russian in
 * the interface's one font, and a pixel or two for another drawing of it. At `two`, the step the
 * table fell back to before, the change stood 137px past that frame under the time and 207px under
 * the cost.
 */
const NONE_FITS_PAST = 14

for (const locale of ['ru', 'en'] as const)
  test.describe(`at 18 000 dollars a task, in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await serve(page, DEAR)
    })

    // Where no step fits, the table stands at its narrowest step, `close`, and scrolls there
    // (DESIGN.md, the wide table): its change stands by the frame, never a step back past it.
    test('where no step fits, the table stands closest and its change by the frame', async ({
      page,
    }, info) => {
      const seen: Record<string, Awaited<ReturnType<typeof stand>>> = {}
      for (const [place, { root, widths }] of Object.entries(PLACES) as [
        keyof typeof PLACES,
        (typeof PLACES)[keyof typeof PLACES],
      ][])
        for (const width of widths)
          for (const measure of MEASURES) {
            await open(page, place, width, addressOf(place, 'today', measure))
            await expect(page.locator(`${root} tbody tr`)).toHaveCount(ROWS)
            await page.evaluate(() => document.fonts.ready)
            const at = await stand(page, root)
            const where = `${place} today ${measure} at ${width}px`
            seen[where] = at
            expect(at.core, `${where}: the core's headings`).toHaveLength(6)
            expect
              .soft(at.corePast, `${where}: the change past the frame`)
              .toBeLessThanOrEqual(NONE_FITS_PAST)
          }
      await record(info, `table core ${locale} none fits`, seen)
      const none = Object.entries(seen).filter(([, at]) => (at.corePast ?? 0) > 0.5)
      for (const [where, at] of none)
        expect.soft(at.fit, `${where}: the step of a table no step fits`).toBe('close')
    })

    test('a core wider than its frame still scrolls at the closest step', async ({ page }) => {
      const { root } = PLACES.every
      await open(page, 'every', 1024, addressOf('every', 'today', 'tokens'))
      await expect(page.locator(`${root} tbody tr`)).toHaveCount(ROWS)
      const frame = page.locator(`${root} [data-region="table-frame"]`)
      const removed = 80
      await frame.evaluate((element, width) => {
        element.style.maxInlineSize = `${element.clientWidth - width}px`
      }, removed)
      await expect(page.locator(root)).toHaveAttribute('data-fit', 'close')
      await expect
        .poll(async () => {
          const layout = await stand(page, root)
          return layout.corePast
        })
        .toBeGreaterThanOrEqual(24)
      const fallback = await stand(page, root)
      expect(fallback.corePast).toBeLessThanOrEqual(removed + NONE_FITS_PAST)
      expect(fallback.scroll).toBeGreaterThanOrEqual(24)
    })
  })
