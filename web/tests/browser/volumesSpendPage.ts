import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/** The room from the period bar's lowest control to the line over the numbers, and from it to them. */
export const bandsAroundVerdict = (page: Page) =>
  page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll(
        '.period-bar :is([role="radiogroup"], [role="combobox"], button)',
      ),
    ].map((one) => one.getBoundingClientRect().bottom)
    // A part that is not drawn gives no number, which no bound accepts.
    const box = (one: string) =>
      document.querySelector(one)?.getBoundingClientRect() ?? new DOMRect(0, Number.NaN)
    const line = box('[data-region="verdict"]')
    return [line.top - Math.max(...controls), box('[data-count-window]').top - line.bottom]
  })

/** Time, tokens and cost have to read as separate measures even far below the column headings. */
export async function expectGoalMeasures(row: Locator, language: 'en' | 'ru') {
  const headings = await row.evaluate((element) => {
    if (!element.closest('[data-fit="stack"]')) return []
    const table = element.closest('table')
    if (!table?.tHead) throw new Error('Missing sort headings')
    const columns = [...table.tHead.querySelectorAll('th')]
    return [...element.querySelectorAll('td')].flatMap((cell, index) => {
      const heading = columns[index + 1]?.textContent?.trim()
      return heading && getComputedStyle(cell, '::before').content === `"${heading}" / ""`
        ? []
        : [heading]
    })
  })
  expect.soft(headings, 'missing labels next to the figures').toEqual([])
  for (const key of ['spent', 'spent-all', 'remaining']) {
    const cell = row.locator(`[data-figure="${key}"]`)
    const parts = cell.locator('.volumes-figure-part')
    // What is left is an estimate of time and tokens; a spend carries its cost as well.
    await expect(parts).toHaveCount(key === 'remaining' ? 2 : 3)
    expect
      .soft(await parts.nth(1).textContent())
      .toContain(language === 'ru' ? 'токенов' : 'tokens')
    const layout = await parts.evaluateAll((measures) => ({
      separated: measures.slice(1).every((part, index) => {
        const over = measures[index].getBoundingClientRect()
        const own = part.getBoundingClientRect()
        return own.top >= over.bottom
          ? own.top - over.bottom >= 4
          : Boolean(part.querySelector('.volumes-figure-joint')?.getClientRects().length)
      }),
      fits: measures.every((part) => part.scrollWidth <= part.clientWidth),
    }))
    expect.soft(layout, key).toEqual({ separated: true, fits: true })
    // A wide, sticky name can cover the entire number even when the cell itself fits.
    const exposed = await cell.evaluate((element) => {
      element.scrollIntoView({ block: 'center', inline: 'end', behavior: 'instant' })
      return [...element.querySelectorAll('.volumes-figure-part')].every((part) => {
        const range = document.createRange()
        range.selectNodeContents(part)
        const box = range.getBoundingClientRect()
        const middle = box.y + box.height / 2
        return [box.left + 1, box.right - 1].every((x) =>
          element.contains(document.elementFromPoint(x, middle)),
        )
      })
    })
    expect.soft(exposed, `${key} visible at both ends`).toBe(true)
  }
  await row
    .locator('[data-figure="spent-all"]')
    .evaluate((cell) => cell.scrollIntoView({ block: 'center', inline: 'end' }))
}

export async function expectSeparateBars(row: Locator) {
  const bars = row.locator('[data-flow-bar]')
  await expect(bars).toHaveCount(4)
  const boxes = await bars.evaluateAll((all) =>
    all.map((bar) => {
      const { left, right, width } = bar.getBoundingClientRect()
      return { left, right, width }
    }),
  )
  for (const [index, box] of boxes.entries()) {
    expect(box.width).toBeGreaterThan(0)
    const previous = boxes[index - 1]
    if (previous) expect(box.left - previous.right).toBeGreaterThanOrEqual(8)
  }
}
