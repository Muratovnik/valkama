import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { box } from './editorPage.ts'

export async function expectPriceNote(line: Locator, text: string) {
  const cost = line.locator('[data-fact="cost"]')
  const note = cost.getByText(text, { exact: true })
  await expect(note).toBeVisible()
  const amount = await box(cost.locator('.metric-value'))
  const detail = await box(note)
  expect(detail.x).toBeCloseTo(amount.x, 0)
  expect(detail.y - amount.y - amount.height).toBeCloseTo(4, 0)
}

/**
 * Where the text of each line of the head starts: the first figure, the link, the line under them
 * when there is one, the caption and the first row's name. One column: they start at one edge.
 */
const starts = (head: Element) =>
  [
    '.work-usage-figures button',
    '.work-usage-analytics',
    '.work-usage-note',
    '.work-usage-caption',
    '.work-usage-name',
  ].flatMap((selector) => {
    const element = head.querySelector(selector)
    if (!element) return []
    const text = document.createRange()
    text.selectNodeContents(element)
    return [Math.round(text.getBoundingClientRect().left * 10) / 10]
  })

export async function expectUsageAlignment(head: Locator, count: number) {
  const lefts = await head.evaluate(starts)
  expect(lefts, `the head's lines start at ${lefts.join(', ')}`).toHaveLength(count)
  expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1)
}
