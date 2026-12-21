/**
 * The table of the section «Context composition»: how it stands as rows open and close, how its
 * names sort, what stands under a skill's name and how its cost's heading breaks, over the
 * made-up store's answer at the scale of a heavy week (`heavyContext`).
 *
 * Every check runs with scrollbars drawn, as on the desktop. Opening rows past the frame's height brings its
 * scrollbar, and no figure column moves for it, at 1280 and 1024 in both languages; nor does the
 * table scroll sideways by a sliver, more than nothing and less than the least target. The names'
 * heading sorts the rows by name A to Z, then Z to A, each level among its own, with «Not
 * attributed» last and the total in the foot. A skill's window and the row's own calls stand on
 * lines of their own, the window on four at most at 1280 in Russian. «≈» in the cost's heading
 * never stands alone on a line, at any width.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { heavyContext } from '../fixtures/contextSection.ts'
import { openPanel, record, serve } from './analyticsPage.ts'
import {
  ADDRESS,
  CLASSES,
  LOCALES,
  openAll,
  panelOf,
  rowsOf,
  serveContext,
  speak,
  words,
} from './contextPanel.ts'
import type { Locale } from './contextPanel.ts'
import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'

/** The six columns' headings, the names' first. */
const COLUMNS = 6

/** The least sideways scroll that brings anything into reach (`chartTableGive.ts`). */
const LEAST_SCROLL = 24

const tableFrame = (page: Page) => panelOf(page).locator('[data-region="table-frame"]')

/** The table's frame: its columns' left edges, and how far it scrolls each way. */
function framed(page: Page) {
  return tableFrame(page).evaluate((frame) => ({
    heads: [...frame.querySelectorAll('thead th')].map(
      (head) => Math.round(head.getBoundingClientRect().left * 10) / 10,
    ),
    sideways: frame.scrollWidth - frame.clientWidth,
    down: frame.scrollHeight - frame.clientHeight,
  }))
}

/** Closes every class a reader opened. */
async function closeAll(page: Page) {
  const open = panelOf(page).locator(
    'tbody tr[data-role="class"][aria-expanded="true"] .tree-toggle',
  )
  while ((await open.count()) > 0) await open.first().click()
  await expect(rowsOf(page, 'source')).toHaveCount(0)
}

/** Whether a table scrolls sideways by nothing, or by enough to bring something into reach. */
const noSliver = (sideways: number) => sideways === 0 || sideways >= LEAST_SCROLL

// Headless Chromium hides scrollbars and gives them no width; drawn, as on the desktop, the
// frame's own scrollbar comes once the rows opened are taller than the frame.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

for (const locale of LOCALES)
  test(`${locale}: opening and closing rows moves no column, and the table scrolls sideways by no sliver`, async ({
    page,
  }, info) => {
    await speak(page, locale)
    await serve(page)
    await serveContext(page, heavyContext())
    const seen: Record<number, unknown> = {}
    for (const width of [1280, 1024]) {
      await page.setViewportSize({ width, height: 800 })
      await openPanel(page, ADDRESS)
      await expect(rowsOf(page, 'class')).toHaveCount(CLASSES.length)
      await page.evaluate(() => document.fonts.ready)
      const folded = await framed(page)
      await openAll(page)
      const opened = await framed(page)
      await closeAll(page)
      const closed = await framed(page)
      seen[width] = { folded, opened, closed }

      // Each width and state is read whole, so a run names every column that moved.
      // The control: the rows opened are taller than the frame, so its scrollbar is drawn.
      expect(folded.down, `folded at ${width}px`).toBe(0)
      expect(closed.down, `closed at ${width}px`).toBe(0)
      expect(opened.down, `opened at ${width}px`).toBeGreaterThan(0)
      expect(folded.heads).toHaveLength(COLUMNS)
      for (const [at, left] of folded.heads.entries()) {
        const where = `column ${at} at ${width}px`
        expect.soft(Math.abs((opened.heads[at] ?? 0) - left), `${where}, opened`).toBeLessThan(0.6)
        expect.soft(Math.abs((closed.heads[at] ?? 0) - left), `${where}, closed`).toBeLessThan(0.6)
      }
      for (const [state, { sideways }] of Object.entries({ folded, opened, closed }))
        expect
          .soft(noSliver(sideways), `${sideways}px sideways, ${state}, at ${width}px`)
          .toBe(true)
    }
    await record(info, `context-table-${locale}`, seen)
  })

/**
 * The window narrowed a pixel at a time from 1024 to 930, the frame's widths around those where
 * the table stops fitting it: at each, how far the table scrolls sideways.
 */
async function sweep(page: Page) {
  const seen: { sideways: number; width: number }[] = []
  const table = tableFrame(page)
  for (let width = 1024; width >= 930; width -= 1) {
    await page.setViewportSize({ width, height: 800 })
    // Two frames: the table's step and its headings' give are measured before a paint.
    const sideways = await table.evaluate(async (frame) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      if (!frame.isConnected) throw new Error('Table frame detached during resize')
      return frame.scrollWidth - frame.clientWidth
    })
    seen.push({ width, sideways })
  }
  return seen
}

for (const locale of LOCALES)
  test(`${locale}: at no width from 1024 to 930 does the table scroll sideways by a sliver, folded or opened`, async ({
    page,
  }, info) => {
    // Both 95-step sweeps resize the same page. Allow for 380 frames under load
    // while keeping the usual timeout for each action and assertion.
    test.setTimeout(90_000)
    await speak(page, locale)
    await serve(page)
    await serveContext(page, heavyContext())
    await page.setViewportSize({ width: 1024, height: 800 })
    await openPanel(page, ADDRESS)
    await expect(rowsOf(page, 'class')).toHaveCount(CLASSES.length)
    await page.evaluate(() => document.fonts.ready)
    const folded = await sweep(page)
    await page.setViewportSize({ width: 1024, height: 800 })
    await openAll(page)
    const opened = await sweep(page)
    await record(info, `context-table-sweep-${locale}`, { folded, opened })

    for (const [state, widths] of Object.entries({ folded, opened })) {
      expect(widths, state).toHaveLength(95)
      // The control: the sweep crosses from a table that fits its frame to one that scrolls.
      expect(
        widths.some(({ sideways }) => sideways === 0),
        `${state}: fits`,
      ).toBe(true)
      expect(
        widths.some(({ sideways }) => sideways >= LEAST_SCROLL),
        `${state}: scrolls`,
      ).toBe(true)
      expect(
        widths.filter(({ sideways }) => !noSliver(sideways)),
        `${state}: the widths where it scrolls by a sliver`,
      ).toEqual([])
    }
  })

/** The words of the store's classes and of the tools' sources, as a page of `locale` sorts them. */
function sortedNames(locale: Locale) {
  const said = words(locale)
  const byName = new Intl.Collator(locale).compare
  return {
    classes: CLASSES.map((klass) => said.classes[klass]).toSorted(byName),
    tools: ['Bash', 'Read', 'mcp:valkama/get_work_item'].toSorted(byName),
  }
}

for (const locale of LOCALES)
  test(`${locale}: the names' heading sorts the rows by name, each level among its own, both ways`, async ({
    page,
  }) => {
    await speak(page, locale)
    await serve(page)
    await page.setViewportSize({ width: 1280, height: 1000 })
    await openPanel(page, ADDRESS)
    await expect(rowsOf(page, 'class')).toHaveCount(CLASSES.length)
    await rowsOf(page, 'class')
      .and(page.locator('[data-klass="tool"]'))
      .locator('.tree-toggle')
      .click()
    const expected = sortedNames(locale)
    const heading = panelOf(page).getByRole('columnheader', { name: words(locale).heads.source })
    const classes = rowsOf(page, 'class').locator('[data-part="name"]')
    const tools = rowsOf(page, 'source').locator('[data-part="name"]')

    await heading.getByRole('button').click()
    await expect(heading).toHaveAttribute('aria-sort', 'ascending')
    await expect(classes).toHaveText(expected.classes)
    await expect(tools).toHaveText(expected.tools)

    await heading.getByRole('button').click()
    await expect(heading).toHaveAttribute('aria-sort', 'descending')
    await expect(classes).toHaveText(expected.classes.toReversed())
    await expect(tools).toHaveText(expected.tools.toReversed())

    // «Not attributed» closes the rows and the total stands in the foot, whatever the order.
    await expect(panelOf(page).locator('tbody tr').last()).toHaveAttribute(
      'data-role',
      'unattributed',
    )
    await expect(panelOf(page).locator('tfoot tr')).toHaveAttribute('data-role', 'total')
  })

/** Each element's text and the tops of the lines its characters stand on. */
function linesOf(page: Page, selector: string) {
  return panelOf(page)
    .locator(selector)
    .evaluateAll((parts) =>
      parts.map((part) => {
        const range = document.createRange()
        range.selectNodeContents(part)
        const tops = [...range.getClientRects()]
          .filter((rect) => rect.width > 0.5)
          .map((rect) => Math.round(rect.top))
        return { text: part.textContent, tops: [...new Set(tops)] }
      }),
    )
}

test('a skill’s window and the row’s own calls stand on lines of their own, the window on four at most (ru, 1280px)', async ({
  page,
}) => {
  await speak(page, 'ru')
  await serve(page)
  await serveContext(page, heavyContext())
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPanel(page, ADDRESS)
  await openAll(page)
  await page.evaluate(() => document.fonts.ready)
  const said = words('ru')
  const during = said.window.split('{tokens}')[0] ?? ''
  const calls = said.calls.split('{count}')[0] ?? ''
  const skill = 'tbody tr[data-role="source"][data-klass="skill"]'
  const windows = await linesOf(page, `${skill} [data-part="window"]`)
  const own = await linesOf(page, `${skill} [data-part="detail"]`)
  expect(windows).toHaveLength(1)
  expect(own).toHaveLength(1)
  const [window] = windows
  const [figures] = own
  expect(window?.text).toContain(during)
  expect(window?.text).not.toContain(calls)
  expect(figures?.text).toContain(said.calls.replace('{count}', '77'))
  expect(figures?.text).not.toContain(during)
  // Lines of their own: no line holds the words of both.
  expect(window?.tops.filter((top) => figures?.tops.includes(top))).toEqual([])
  expect(window?.tops.length).toBeGreaterThan(0)
  expect(window?.tops.length).toBeLessThanOrEqual(4)
  await requestedShot(panelOf(page), 'ru-1280-window')
})

/** Whether «≈» stands on the line of the word after it in the cost's heading. */
function approximateJoined(page: Page) {
  return panelOf(page)
    .getByRole('columnheader')
    .nth(1)
    .evaluate((head) => {
      const text = document.createTreeWalker(head, NodeFilter.SHOW_TEXT).nextNode() as Text
      const sign = text.data.indexOf('≈')
      const word = text.data.slice(sign + 1).search(/\p{L}/u) + sign + 1
      const topOf = (at: number) => {
        const range = document.createRange()
        range.setStart(text, at)
        range.setEnd(text, at + 1)
        return Math.round(range.getBoundingClientRect().top)
      }
      return { found: sign >= 0 && word > sign, joined: topOf(sign) === topOf(word) }
    })
}

for (const locale of LOCALES)
  test(`${locale}: «≈» in the cost's heading never stands alone on a line`, async ({ page }) => {
    await speak(page, locale)
    await serve(page)
    await serveContext(page, heavyContext())
    for (const width of [1280, 1024, 760, 620, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await openPanel(page, ADDRESS)
      await expect(rowsOf(page, 'class')).toHaveCount(CLASSES.length)
      await page.evaluate(() => document.fonts.ready)
      expect(await approximateJoined(page), `at ${width}px`).toEqual({ found: true, joined: true })
    }
  })
