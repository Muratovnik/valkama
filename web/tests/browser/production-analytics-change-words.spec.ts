/**
 * A cell of a section's table that says in words why its change has no figure — no price
 * before, no tokens in either period, nothing before, an account not known before — says it in
 * the width a figure takes, so the name, the three measures, the period before and the change
 * stand in the table's frame as it opens (`DESIGN.md`, Analytics). The heading over the column
 * names the period it is compared with, so the cell's words need not; the section's tiles say
 * the whole sentence.
 *
 * In the real app over the browser double, at 1024 and 1280 pixels, the two widths whose frames
 * are a section's table's narrowest (`WIDTHS`), every word the table may write in a change
 * cell, in every language, is set into each change cell of the task table of «Today» in turn, under each
 * measure it is said under — a missing price under the cost, missing tokens under the tokens,
 * the rest under all three: the period before is named with its hours, and a cost that leaves
 * tokens without a price says so under its amount, the widest figures the other columns hold.
 * The change must still end inside the frame. Said in whole sentences, «Нет цены ни в одном периоде» made the
 * column 215 pixels wide and put the change 50 pixels past the frame; a translation that long
 * fails here before it does that on a reader's screen. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { messages } from '@/shared/i18n/index.ts'

import { openReport, pageAt, record, serve } from './analyticsPage.ts'
import { PARTLY_PRICED } from './taskTables.ts'
import { test } from './test.ts'

/**
 * 1024, the narrowest width `DESIGN.md` holds the table to, and 1280, where the panel beside the
 * chart narrows its frame. Which of the two leaves the change less room depends on the measure,
 * so both are measured.
 */
const WIDTHS = [1024, 1280] as const

/** A share as wide as a change of a figure is likely to be, for the words that hold one. */
const WIDE_SHARE = '12 345 %'

type Measure = 'cost' | 'time' | 'tokens'

/**
 * Every word a change cell may say under `measure`, as the messages of `locale` write it: what
 * it says of a figure absent (`absent`) is said only under the measure that names it.
 */
function changeWords(locale: keyof typeof messages, measure: Measure) {
  const leaves = (node: unknown): string[] =>
    typeof node === 'string' ? [node] : Object.values(node as object).flatMap((one) => leaves(one))
  const { absent, ...rest } = messages[locale].analytics.table.moved
  const said = measure in absent ? absent[measure as keyof typeof absent] : {}
  return [...leaves(rest), ...leaves(said)].map((one) => ({
    text: one.replace('{change}', WIDE_SHARE),
    words: !one.includes('{change}'),
  }))
}

/**
 * Sets every change cell of the section's table to `words`, lets the table lay itself out again
 * — its headings may take a second line (`useTableFit`) — and answers how far the change's
 * heading ends past the frame's visible end, and how many cells were set.
 */
const changeWith = (page: Page, change: { text: string; words: boolean }) =>
  page.evaluate(async ({ text, words }) => {
    const frame = document.querySelector<HTMLElement>('.spending-table [data-region="table-frame"]')
    const table = frame?.querySelector('table')
    if (!frame || !table) throw new Error('no table')
    const cells = [...table.querySelectorAll<HTMLTableCellElement>('td[data-measure="change"]')]
    // Match SpendingTableFigure: a percentage stays on one line, words may wrap.
    for (const cell of cells) {
      cell.toggleAttribute('data-words', words)
      cell.textContent = text
    }
    // Direct DOM edits bypass the model watch. Invalidate the cached widths
    // through the same full remeasurement as a change of font metrics.
    document.fonts.dispatchEvent(new Event('loadingdone'))
    for (let step = 0; step < 3; step += 1) await new Promise((done) => requestAnimationFrame(done))
    frame.scrollLeft = 0
    const column = cells[0]?.cellIndex ?? -1
    const heading = table.querySelectorAll('thead th')[column]
    const end = frame.getBoundingClientRect().left + frame.clientLeft + frame.clientWidth
    return {
      set: cells.length,
      columns: [...table.querySelectorAll('thead th')].map(
        (one) =>
          `${(one.textContent ?? '').trim()} ${Math.round(one.getBoundingClientRect().width)}`,
      ),
      past: Math.round(((heading?.getBoundingClientRect().right ?? Infinity) - end) * 10) / 10,
    }
  }, change)

for (const locale of ['ru', 'en'] as const)
  test.describe(`in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await serve(page, PARTLY_PRICED)
    })

    for (const width of WIDTHS)
      for (const measure of ['time', 'tokens', 'cost'] satisfies Measure[])
        test(`at ${width}px under ${measure}, every word of a change cell keeps the change in the frame`, async ({
          page,
        }, info) => {
          const words = changeWords(locale, measure)
          // Five common states. Tokens and costs can be missing on either side or
          // both, and costs can also be partial in each of those three cases.
          const variants = { time: 5, tokens: 8, cost: 11 }
          expect(words, 'the words of a change cell').toHaveLength(variants[measure])
          await openReport(page, width, pageAt({ by: 'work_item', period: 'today', measure }))
          await page.evaluate(() => document.fonts.ready)
          const seen: Record<string, unknown> = {}
          for (const change of words) {
            const said = change.text
            const { set, past, columns } = await changeWith(page, change)
            seen[`${said} columns`] = columns
            // Sixteen tasks and the total.
            expect(set, 'the change cells set').toBe(17)
            seen[said] = past
            expect.soft(past, `«${said}»: the change past the frame`).toBeLessThanOrEqual(0.5)
          }
          await record(info, `change words ${locale} ${width} ${measure}`, seen)
        })
  })
