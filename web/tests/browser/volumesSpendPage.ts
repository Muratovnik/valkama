/** Time and tokens have to read as two measures even far below the column headings. */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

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
    await expect(parts).toHaveCount(2)
    expect
      .soft(await parts.last().textContent())
      .toContain(language === 'ru' ? 'токенов' : 'tokens')
    const layout = await parts.evaluateAll(([time, tokens]) => {
      if (!time || !tokens) throw new Error('Missing a measure')
      const first = time.getBoundingClientRect()
      const second = tokens.getBoundingClientRect()
      const stacked = second.top >= first.bottom
      return {
        separated: stacked
          ? second.top - first.bottom >= 4
          : Boolean(tokens.querySelector('.volumes-figure-joint')?.getClientRects().length),
        fits: [time, tokens].every((part) => part.scrollWidth <= part.clientWidth),
      }
    })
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
