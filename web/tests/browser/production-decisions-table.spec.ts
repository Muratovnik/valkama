/**
 * The table of Agent decisions at every width the shell takes a form at, in both languages.
 * The oracle is DESIGN.md (Rows and tables): wherever its columns do not fit the frame, at any
 * width, a decision stands as one block whose every part is in the table's frame, when, the card,
 * what was decided and the session one under another, and one compact choice of the order stands
 * in the headings' place; at no width is a cell past the frame. Stacked by a phone's width alone,
 * the table left «What was decided» past it at 1024 and 760.
 * Each run prints what it measured and keeps a picture of each state.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { record } from './analyticsPage.ts'
import { EVERY, openPage, shoot, withSought, WORDS } from './decisionsPage.ts'
import { expectReach } from './reach.ts'
import { test } from './test.ts'

/** The widths the shell takes a form at, where the table must stand in its frame. */
const FIT_SIZES = [1280, 1024, 760, 620, 390, 320].flatMap((width) =>
  (['en', 'ru'] as const).map((lang) => ({ lang, width, height: width < 600 ? 844 : 800 })),
)

// Playwright hides scrollbars, and one that arrives narrows the frame on a real screen.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

test('stacked, one choice of a tap’s height orders the table and turns it over', async ({
  page,
}) => {
  await openPage(page, { lang: 'en', width: 390, height: 844 }, withSought(), EVERY)
  const buttons = page.locator('.decisions-table .table-sort')
  await expect(buttons).toHaveCount(4)
  await expect(buttons.filter({ visible: true })).toHaveCount(0)
  const choice = page.locator('.decisions-table thead').getByRole('combobox', { name: 'Sort by' })
  await expect(choice).toHaveText('When')
  await expectReach(choice, 44)
  const first = page.locator('.decisions-table thead th').first()
  await expect(first).toHaveAttribute('aria-sort', 'descending')
  await choice.click()
  await expect(page.getByRole('option')).toHaveText([
    'When',
    'Task',
    'Decision and reason',
    'Session',
    'Sort ascending',
  ])
  await page.getByRole('option', { name: 'Sort ascending' }).click()
  await expect(first).toHaveAttribute('aria-sort', 'ascending')
  await expect(choice).toBeFocused()
  const title = page.locator('[data-section-name]')
  await expect(title).toHaveCount(1)
  const height = await title.evaluate((node) => node.getBoundingClientRect().height)
  expect(height).toBeLessThanOrEqual(1)
  await expect(page.locator('[data-scope-choice="section"]')).toBeInViewport()
})

/**
 * Puts the table in the order of a heading: a press on it, or over blocks the same name in the
 * one choice, whose order in force is turned over by an option of its own.
 */
async function orderBy(
  page: Page,
  stacked: boolean,
  { heading, option = heading }: { heading: string; option?: string },
) {
  const head = page.locator('.decisions-table thead')
  if (!stacked) return head.getByRole('button', { name: heading }).click()
  await head.getByRole('combobox').click()
  return page.getByRole('option', { name: option, exact: true }).click()
}

for (const size of FIT_SIZES) {
  const words = WORDS[size.lang]
  const tag = `${size.lang} ${size.width}`

  test.describe(`Agent decisions' table, ${tag}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('every part of a decision stands in the frame, stacked where its columns do not fit', async ({
      page,
    }, info) => {
      // A single unbroken executor name must not push the sort headings off screen.
      const session = 'integration'.repeat(8)
      const records = withSought().map((row, i) =>
        size.width < 620 && i === 4 ? { ...row, session } : row,
      )
      await openPage(page, size, records, EVERY)
      const rows = page.locator('.decisions-table tbody tr[data-event]')
      await expect(rows).toHaveCount(30)
      await page.evaluate(() => document.fonts.ready)
      const frame = page.locator('.decisions-table [data-region="table-frame"]')
      const measured = await frame.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const past = (one: Element) => {
          const own = one.getBoundingClientRect()
          return Math.max(box.left - own.left, own.right - box.right, 0)
        }
        const top = (selector: string) =>
          element.querySelector(`tbody tr[data-event] ${selector}`)?.getBoundingClientRect().top ??
          Number.NaN
        const pastRows = [...element.querySelectorAll('tbody tr[data-event]')].map((row) =>
          Math.max(...[...row.children].map((one) => past(one))),
        )
        const fit = element.closest<HTMLElement>('.decisions-table')?.dataset.fit
        // Stacked, the four parts stand one under another; as columns they share a line.
        const tops = ['.decisions-at', '.decisions-item', '.decisions-what', '.decisions-session']
        return {
          fit,
          sideways: element.scrollWidth - element.clientWidth,
          cells: Math.max(...pastRows),
          headings: [...element.querySelectorAll('thead th')]
            .filter((one) => one.checkVisibility())
            .map((one) => past(one)),
          sortLabel: element.querySelector<HTMLElement>('thead')?.dataset.stackSort ?? null,
          lines: new Set(tops.map((part) => Math.round(top(part)))).size,
          inOrder: tops.every((part, at) => at === 0 || top(part) >= top(tops[at - 1] ?? '') - 1),
          // The kind of the decision stands over its reason.
          kindOver: top('[data-part="point"]') - top('.decisions-what'),
        }
      })
      await record(info, `decisions fit ${tag}`, measured)
      // Every cell of every row and every heading in the frame, nothing to scroll sideways: over
      // blocks one heading stands, with the choice of the order in it.
      expect(measured.headings).toHaveLength(measured.fit === 'stack' ? 1 : 4)
      for (const past of [measured.cells, ...measured.headings])
        expect.soft(past).toBeLessThanOrEqual(0.5)
      expect(measured.sideways).toBeLessThanOrEqual(0)
      expect.soft(measured.lines).toBe(measured.fit === 'stack' ? 4 : 1)
      expect.soft(measured.inOrder).toBe(true)
      expect.soft(measured.kindOver).toBeLessThanOrEqual(12)
      // A phone's frame has no room for four columns of words.
      expect.soft(size.width >= 600 || measured.fit === 'stack', 'stacked on a phone').toBe(true)
      expect(measured.sortLabel).toBe(measured.fit === 'stack' ? words.sort : null)
      const date = rows.first().locator('.decisions-at')
      const marker = () => date.evaluate((node) => getComputedStyle(node, '::after').content)
      expect(await marker()).not.toBe('none')
      const gap = await date.evaluate((cell) => {
        const dot = getComputedStyle(cell, '::after')
        const anchor = getComputedStyle(cell).position === 'static' ? cell.parentElement : cell
        const time = cell.querySelector('time')
        if (!anchor || !time) throw new Error('Missing decision date')
        const edge =
          anchor.getBoundingClientRect().left +
          Number.parseFloat(dot.left) +
          Number.parseFloat(dot.width) / 2
        const text = time.getBoundingClientRect()
        const centre =
          anchor.getBoundingClientRect().top +
          Number.parseFloat(dot.top) +
          Number.parseFloat(dot.height) / 2
        return { inline: text.left - edge, vertical: Math.abs(text.top + text.height / 2 - centre) }
      })
      expect(gap.inline).toBeGreaterThanOrEqual(8)
      expect(gap.vertical).toBeLessThanOrEqual(2)
      await rows.first().locator('[data-part="point"]').hover()
      const grounds = await rows
        .first()
        .evaluate((row) => [...row.children].map((node) => getComputedStyle(node).backgroundColor))
      expect(new Set(grounds).size).toBe(1)
      expect(grounds[0]).not.toBe('rgba(0, 0, 0, 0)')
      // The order still changes, by a heading or by the one choice over blocks: the oldest first.
      const stacked = measured.fit === 'stack'
      await orderBy(page, stacked, { heading: words.when, option: words.ascending })
      await expect(page.locator('.decisions-table thead th').first()).toHaveAttribute(
        'aria-sort',
        'ascending',
      )
      await shoot(page, info, `fit-${tag}`)
      expect(await marker()).not.toBe('none')
      await orderBy(page, stacked, { heading: words.item })
      await expect.poll(marker).toBe('none')
      await orderBy(page, stacked, { heading: words.session })
      const last = frame.locator('thead th').last()
      await expect(last).toHaveAttribute('aria-sort', 'ascending')
      expect(await frame.evaluate((el) => el.scrollLeft)).toBe(0)
    })

    if (size.width === 620) {
      test('refresh shares its row with the filter by kind of decision', async ({ page }) => {
        await openPage(page, size, withSought())
        const bar = page.locator('.decisions-bar')
        await expect
          .poll(async () => {
            const point = await bar.getByRole('combobox', { name: words.point }).boundingBox()
            const refresh = await bar.getByRole('button', { name: words.refresh }).boundingBox()
            return point && refresh
              ? Math.abs(point.y + point.height / 2 - refresh.y - refresh.height / 2)
              : Number.POSITIVE_INFINITY
          })
          .toBeLessThanOrEqual(1)
      })
    }
  })
}
