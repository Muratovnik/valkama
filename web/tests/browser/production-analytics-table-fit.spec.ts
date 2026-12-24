/**
 * The table of the task section fits its frame on a desktop, in the real app over the browser
 * double: in Russian and in English, for «Today», whose period before is named with its hours
 * («Ранее, 10 нояб., 00:00–14:30»), and for the week, at 1280, 1440, 1670 and 1920 pixels, the
 * name, the three measures, the period before and the change stand in the frame and nothing in it
 * scrolls sideways. A heading over figures takes a second line only where one line would widen
 * the table past its frame: at 1920 every one is one line.
 *
 * The name gives the figures its room down to its floor, eight of the table's ems, and is cut
 * there, its whole words laid over it under the pointer and the keyboard's focus. It gives
 * below its floor only to absorb the remaining sliver of overflow. Every column of figures is
 * as wide as its cells ask and no wider. At a window of 820 pixels the table scrolls sideways in
 * its frame with the names held at its start. Each run prints what it measured.
 *
 * A cost that leaves tokens without a price says how many in the quieter ink under its amount,
 * the amount on the row's line beside the other figures, and wraps inside the width the column's
 * figures give it: the column is as wide as its figures, the row is taller, and the table fits its
 * frame at 1280, 1440 and 1670. On one line of its own the remark set the column's width, and at
 * 1280 the change stood 218 pixels past the frame.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import {
  expectNamesInView,
  openReport,
  record,
  scrolledNames,
  serve,
  shortfalls,
} from './analyticsPage.ts'
import { wholeText } from './hintFramesPage.ts'
import { COST_PERIODS, PARTLY_PRICED, PERIODS, TASKS } from './taskTables.ts'
import { test } from './test.ts'

/** The remark beside a cost that leaves tokens out, as each language ends it. */
const REMARK = {
  en: /, (\d+K tokens? without a price)$/u,
  ru: /, (\d+\s?тыс\.\s?токен\S* без цены)$/u,
}

/** The least the name's column keeps, in ems of the table's text. */
const FLOOR_EMS = 8
const LEAST_SCROLL = 24

/** Windows of a desktop, where the table fits its frame. */
const DESKTOP = [1280, 1440, 1670, 1920]

/** A window whose frame is narrower than the figures and the name's floor. */
const NARROW = 820

/**
 * How the table stands in its frame: how far it runs past the frame, to the fraction of a pixel,
 * where the change's column ends against the frame's end, the name's column against its floor,
 * how many lines each heading over figures takes, and how much wider each column of figures is
 * than the widest of its cells asks: its words with the cell's padding, or the least the cell
 * holds.
 */
const fit = (page: Page) =>
  page.evaluate((floorEms) => {
    const frame = document.querySelector<HTMLElement>('.spending-table [data-region="table-frame"]')
    const table = frame?.querySelector('table')
    if (!frame || !table) throw new Error('no table')
    const edges = frame.getBoundingClientRect()
    const columns = [...table.querySelectorAll<HTMLElement>('thead th')]
    const name = columns[0]?.getBoundingClientRect().width ?? 0
    const change = columns.at(-1)?.getBoundingClientRect().right ?? Number.POSITIVE_INFINITY
    const headings = columns.slice(1).map((cell) => {
      const words = cell.querySelector('button')
      const line = Number.parseFloat(getComputedStyle(cell).lineHeight)
      const height = words?.getBoundingClientRect().height ?? 0
      return { text: cell.textContent.trim(), lines: Math.round(height / line) }
    })
    const range = document.createRange()
    const asks = (cell: Element) => {
      const style = getComputedStyle(cell)
      range.selectNodeContents(cell)
      const words =
        range.getBoundingClientRect().width +
        Number.parseFloat(style.paddingLeft) +
        Number.parseFloat(style.paddingRight)
      return Math.max(words, Number.parseFloat(style.minInlineSize) || 0)
    }
    const slack = columns.slice(1).map((heading, index) => {
      const cells = table.querySelectorAll(`tr > :nth-child(${index + 2})`)
      const widest = Math.max(...[...cells].map((cell) => asks(cell)))
      return Math.round((heading.getBoundingClientRect().width - widest) * 10) / 10
    })
    const floor = floorEms * Number.parseFloat(getComputedStyle(table).fontSize)
    const giveProperty = '--chart-table-names-give'
    const given = frame.style.getPropertyValue(giveProperty)
    const namesGive = Number.parseFloat(given) || 0
    // Measure what the table still needed with the headings' give alone.
    frame.style.removeProperty(giveProperty)
    const namesNeed = Math.max(0, table.getBoundingClientRect().width - frame.clientWidth)
    if (given) frame.style.setProperty(giveProperty, given)
    return {
      frame: frame.clientWidth,
      scroll: frame.scrollWidth - frame.clientWidth,
      past: Math.round((table.getBoundingClientRect().width - edges.width) * 100) / 100,
      changePast: Math.round((change - edges.right) * 100) / 100,
      name: Math.round(name * 10) / 10,
      floor,
      namesGive,
      namesNeed,
      headings,
      slack,
    }
  }, FLOOR_EMS)

/** The table's names, each with how far its words run past its box (above zero: cut). */
const names = (page: Page) => shortfalls(page, '.spending-table tbody .table-name')

/**
 * Every cell of the table's rows and total whose figure ends in the remark `remark` matches, and
 * how the two stand: the line box of the figure and of the remark, read off ranges over their
 * characters wherever the cell keeps them; the figure's bottom against the time's in the same
 * row, which in the same font stands on the same baseline; the remark's ink against the quiet
 * ink and the figure's; the width of the figure's characters and of the remark's, each alone, and
 * of the cell's column. With every row's height and the height a row of one line has, and for
 * each column that holds the remark, the most any other of its cells or its heading asks: its
 * words with the cell's padding, or the least the cell holds.
 */
const remarks = (page: Page, remark: RegExp) =>
  page.evaluate(
    (pattern) => {
      const table = document.querySelector<HTMLElement>('.spending-table table')
      if (!table) throw new Error('no table')
      const said = new RegExp(pattern.source, pattern.flags)
      const quiet = document.createElement('span')
      quiet.style.color = 'var(--color-text-tertiary)'
      table.parentElement?.append(quiet)
      const quietInk = getComputedStyle(quiet).color
      quiet.remove()

      /** A range over the characters from `start` to `end` of the element's text, whatever nodes hold them. */
      function rangeOf(element: Element, start: number, end: number) {
        const range = document.createRange()
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        let seen = 0
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const length = node.textContent?.length ?? 0
          if (seen <= start && start <= seen + length) range.setStart(node, start - seen)
          if (seen <= end && end <= seen + length) {
            range.setEnd(node, end - seen)
            break
          }
          seen += length
        }
        return range
      }
      const textOf = (element: Element) => {
        const text = element.textContent ?? ''
        const start = text.length - text.trimStart().length
        return rangeOf(element, start, text.trimEnd().length)
      }
      // This body is serialized and evaluated in the page, so a module-scope helper would not
      // be in scope here.
      /** The last line box of a range: the one its last characters stand on. */
      // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
      const lastBox = (range: Range) =>
        [...range.getClientRects()].at(-1) ?? range.getBoundingClientRect()
      // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
      const firstBox = (range: Range) => range.getClientRects()[0] ?? range.getBoundingClientRect()

      const rows = [...table.querySelectorAll<HTMLElement>('tbody tr, tfoot tr')]
      const cells = rows.flatMap((row, index) =>
        [...row.querySelectorAll<HTMLTableCellElement>('td')].flatMap((cell) => {
          const text = (cell.textContent ?? '').trim()
          const found = said.exec(text)
          if (!found?.[1]) return []
          const start = (cell.textContent ?? '').indexOf(text)
          const figureEnd = start + text.length - found[0].length
          const remarkStart = start + text.length - found[1].length
          const figure = rangeOf(cell, start, figureEnd)
          const words = rangeOf(cell, remarkStart, start + text.length)
          const time = row.querySelector('td')
          const holder = words.startContainer.parentElement ?? cell
          const figureHolder = figure.startContainer.parentElement ?? cell
          const style = getComputedStyle(cell)
          return [
            {
              row: index,
              column: cell.cellIndex,
              text,
              widths: {
                figure: figure.getBoundingClientRect().width,
                remark: words.getBoundingClientRect().width,
                padding:
                  Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight),
                column: cell.getBoundingClientRect().width,
              },
              figure: { top: firstBox(figure).top, bottom: lastBox(figure).bottom },
              remark: {
                top: firstBox(words).top,
                bottom: lastBox(words).bottom,
                left: words.getBoundingClientRect().left,
                right: words.getBoundingClientRect().right,
              },
              content: {
                left: cell.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft),
                right: cell.getBoundingClientRect().right - Number.parseFloat(style.paddingRight),
              },
              baseline: time ? lastBox(figure).bottom - firstBox(textOf(time)).bottom : null,
              ink: getComputedStyle(holder).color,
              figureInk: getComputedStyle(figureHolder).color,
              shown: holder.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
            },
          ]
        }),
      )
      /** What a cell asks of its column: its words with its padding, or the least it holds. */
      const asks = (element: HTMLElement) => {
        const style = getComputedStyle(element)
        const range = document.createRange()
        range.selectNodeContents(element)
        const words =
          range.getBoundingClientRect().width +
          Number.parseFloat(style.paddingLeft) +
          Number.parseFloat(style.paddingRight)
        return Math.max(words, Number.parseFloat(style.minInlineSize) || 0)
      }
      const remarked = new Set(cells.map((one) => `${one.row}:${one.column}`))
      const others = Object.fromEntries(
        [...new Set(cells.map((one) => one.column))].map((column) => {
          const heading = table.querySelectorAll<HTMLElement>('thead th')[column]
          const rest = rows.flatMap((row, index) => {
            const other = row.children[column]
            return other instanceof HTMLElement && !remarked.has(`${index}:${column}`)
              ? [asks(other)]
              : []
          })
          return [column, Math.max(heading ? asks(heading) : 0, ...rest)]
        }),
      )
      const cell = table.querySelector('tbody td')
      const style = cell ? getComputedStyle(cell) : null
      const oneLine = style
        ? Number.parseFloat(style.lineHeight) +
          Number.parseFloat(style.paddingTop) +
          Number.parseFloat(style.paddingBottom)
        : 0
      return {
        cells,
        others,
        quietInk,
        oneLine,
        heights: rows.map((row) => Math.round(row.getBoundingClientRect().height * 100) / 100),
      }
    },
    { source: remark.source, flags: remark.flags },
  )

for (const locale of ['ru', 'en'] as const)
  test.describe(`in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await serve(page, TASKS)
    })

    for (const [period, address] of Object.entries(PERIODS)) {
      test(`the task table of ${period} fits its frame on a desktop`, async ({ page }, info) => {
        const seen: Record<number, Awaited<ReturnType<typeof fit>>> = {}
        let wide: Awaited<ReturnType<typeof names>> = []
        for (const width of DESKTOP) {
          const analytics = await openReport(page, width, address)
          await expect(analytics.locator('.spending-table thead th')).toHaveCount(6)
          await page.evaluate(() => document.fonts.ready)
          const at = await fit(page)
          seen[width] = at
          const where = `${period} at ${width}px`
          expect.soft(at.scroll, `${where}: the table scrolls past its frame`).toBe(0)
          expect.soft(at.past, `${where}: the table past its frame`).toBeLessThanOrEqual(0.5)
          expect.soft(at.changePast, `${where}: the change past the frame`).toBeLessThanOrEqual(0.5)
          expect
            .soft(at.namesGive, `${where}: the name only gives a sliver`)
            .toBeLessThan(LEAST_SCROLL)
          expect
            .soft(at.namesGive, `${where}: the name gives at most the remaining overflow`)
            .toBeLessThanOrEqual(at.namesNeed + 0.1)
          expect
            .soft(at.name, `${where}: the name under its floor`)
            .toBeGreaterThanOrEqual(at.floor - at.namesGive - 0.5)
          // The name is cut for the figures alone: none of their columns holds room it leaves.
          for (const [index, room] of at.slack.entries())
            expect
              .soft(room, `${where}: room left in ${at.headings[index]?.text}`)
              .toBeLessThanOrEqual(1)
          // Read at each width; the widest, where every name has room, is the last.
          wide = await names(page)
        }
        await record(info, `task table fit ${locale} ${period}`, seen)
        // The page stops widening at its reading width, so the widest window gives a name what the
        // one before it gave, and no less.
        expect(wide.length, 'the names read at 1920px').toBeGreaterThan(0)
        for (const width of DESKTOP)
          expect
            .soft(seen[1920]?.name, `the name at 1920px beside ${width}px`)
            .toBeGreaterThanOrEqual((seen[width]?.name ?? Number.NaN) - 0.5)
        // Where one line fits, a heading keeps to it.
        for (const heading of seen[1920]?.headings ?? [])
          expect.soft(heading.lines, `${heading.text} at 1920px`).toBe(1)
      })

      test(`the task table of ${period} scrolls with its names held where the floor does not fit`, async ({
        page,
      }, info) => {
        await openReport(page, NARROW, address)
        await page.evaluate(() => document.fonts.ready)
        const at = await fit(page)
        await record(info, `task table narrow ${locale} ${period}`, at)
        expect(at.scroll, 'the floor fits the frame: nothing to scroll').toBeGreaterThan(0)
        expect(at.name, 'the name under its floor').toBeGreaterThanOrEqual(at.floor - 0.5)
        const held = await scrolledNames(page)
        expect(expectNamesInView(held), 'no table scrolled').toBeGreaterThan(0)
      })
    }

    test('a cut name says itself whole in its hint, under the pointer and the focus', async ({
      page,
    }) => {
      const analytics = await openReport(page, 1280, PERIODS.today)
      await page.evaluate(() => document.fonts.ready)
      const [first] = await names(page)
      expect(first?.short, 'the first name is not cut').toBeGreaterThan(0)
      const name = analytics.locator('.spending-table tbody .table-name').first()
      const text = await name.textContent()
      const whole = text?.trim() ?? ''
      // Its hint is its words, laid whole over the cut ones.
      const hint = wholeText(page)

      await page.mouse.move(0, 0)
      await expect(hint).toHaveCount(0)
      await name.hover()
      await expect(hint).toBeVisible()
      await expect(hint).toHaveText(whole)

      await page.mouse.move(0, 0)
      await expect(hint).toHaveCount(0)
      // From the last heading of the table, the next stop of the keyboard is the first row's name.
      await analytics.locator('.spending-table thead th button').last().focus()
      await page.keyboard.press('Tab')
      await expect(name.locator('a')).toBeFocused()
      await expect(hint).toBeVisible()
      await expect(hint).toHaveText(whole)
    })
  })

for (const locale of ['ru', 'en'] as const)
  test.describe(`in ${locale}, with costs that leave tokens out`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await serve(page, PARTLY_PRICED)
    })

    // A cost that leaves tokens without a price says how many under its amount, in the quieter
    // ink, wrapped inside the width the column's figures give it: said on the row's line,
    // «≈ 1 109,00 $, 40 тыс. токенов без цены» was one line of 249 pixels, and on a line of its
    // own the remark still made the column 192 pixels wide.
    for (const [measure, addresses] of Object.entries({ time: PERIODS, cost: COST_PERIODS }))
      for (const [period, address] of Object.entries(addresses)) {
        // Each amount names its unpriced tokens. The change names the affected
        // periods instead of adding those tokens together a second time.
        const both = measure === 'cost' && period === 'today'
        const saying = both ? 8 : 4
        const message = locale === 'ru' ? 'Обе суммы неполные' : 'Both costs partial'
        const partialChanges = both ? 4 : 0

        test(`under ${measure}, the task table of ${period} says the remark under its cost`, async ({
          page,
        }, info) => {
          const analytics = await openReport(page, 1280, address)
          await expect(analytics.locator('.spending-table thead th')).toHaveCount(6)
          await page.evaluate(() => document.fonts.ready)
          const stand = await remarks(page, REMARK[locale])

          const rows = new Set(stand.cells.map((cell) => cell.row))
          expect(rows.size, 'the rows that say the remark').toBe(4)
          expect(stand.cells, 'the cells that say the remark').toHaveLength(saying)
          const changes = analytics.locator('.spending-table td[data-measure="change"]')
          await expect(changes.filter({ hasText: message })).toHaveCount(partialChanges)
          // What a column's cells with the remark ask of it: their figures, with the cell's
          // padding; the remark asks nothing of its own.
          const longest = new Map<number, number>()
          for (const { column, widths } of stand.cells)
            longest.set(column, Math.max(longest.get(column) ?? 0, widths.figure + widths.padding))
          for (const cell of stand.cells) {
            const where = `«${cell.text}»`
            expect.soft(cell.shown, `${where}: the remark is not shown`).toBe(true)
            expect
              .soft(cell.remark.top, `${where}: the remark beside the figure, not under it`)
              .toBeGreaterThanOrEqual(cell.figure.bottom - 0.5)
            expect
              .soft(
                Math.abs(cell.baseline ?? Number.POSITIVE_INFINITY),
                `${where}: off the row's line`,
              )
              .toBeLessThanOrEqual(0.5)
            expect.soft(cell.ink, `${where}: the remark not in the quiet ink`).toBe(stand.quietInk)
            expect
              .soft(cell.ink, `${where}: the remark in the figure's ink`)
              .not.toBe(cell.figureInk)
            // The column is as wide as its figures, or what its other cells and its heading
            // ask, and the remark wraps inside it.
            const { column } = cell.widths
            const asked = Math.max(longest.get(cell.column) ?? 0, stand.others[cell.column] ?? 0)
            expect
              .soft(column, `${where}: its column wider than its figures ask`)
              .toBeLessThanOrEqual(asked + 1)
            expect
              .soft(cell.remark.left, `${where}: the remark past its cell's start`)
              .toBeGreaterThanOrEqual(cell.content.left - 0.5)
            expect
              .soft(cell.remark.right, `${where}: the remark past its cell's end`)
              .toBeLessThanOrEqual(cell.content.right + 0.5)
          }
          // A row without the remark keeps the height of one line; one with it is taller.
          const taller = stand.heights.filter((_, index) => rows.has(index))
          const plain = stand.heights.filter((_, index) => !rows.has(index))
          for (const height of taller)
            expect
              .soft(height, "a row with the remark on its figure's line")
              .toBeGreaterThan(stand.oneLine + 1)
          for (const height of plain)
            expect
              .soft(height, 'a row without the remark not one line high')
              .toBeCloseTo(stand.oneLine, 0)

          // The cell says the figure and the remark as one, as the hint and the bars say them.
          await expect(
            analytics.getByRole('cell', { name: new RegExp(`^≈.+${REMARK[locale].source}`, 'u') }),
          ).toHaveCount(stand.cells.filter((cell) => cell.text.startsWith('≈')).length)

          // The table fits its frame at each desktop width, the change inside it.
          const seen: Record<number, Awaited<ReturnType<typeof fit>>> = {}
          for (const width of [1280, 1440, 1670]) {
            await openReport(page, width, address)
            await page.evaluate(() => document.fonts.ready)
            const at = await fit(page)
            seen[width] = at
            const where = `at ${width}px`
            expect.soft(at.past, `${where}: the table past its frame`).toBeLessThanOrEqual(0.5)
            expect.soft(at.scroll, `${where}: the table scrolls past its frame`).toBe(0)
            expect
              .soft(at.changePast, `${where}: the change past the frame`)
              .toBeLessThanOrEqual(0.5)
          }
          await record(info, `task table unpriced ${locale} ${measure} ${period}`, { stand, seen })
        })
      }
  })
