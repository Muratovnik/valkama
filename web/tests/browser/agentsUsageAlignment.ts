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
 * The first reading and the first action align with the breakdown below them.
 */
const starts = (head: Element) =>
  [
    '[data-fact="time"]',
    '[data-card-analytics="timeline"]',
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

/** Related actions share a line where they fit and return to the same edge when wrapped. */
export async function expectReportAlignment(section: Locator, left: number) {
  const timeline = await box(section.locator('[data-card-analytics="timeline"]'))
  const report = await box(section.locator('[data-card-analytics="report"]'))
  expect(Math.abs(timeline.x - left)).toBeLessThanOrEqual(1)
  if (report.y >= timeline.y + timeline.height) {
    expect(Math.abs(report.x - left)).toBeLessThanOrEqual(1)
  } else {
    expect(Math.abs(report.y - timeline.y)).toBeLessThanOrEqual(1)
    expect(report.x - timeline.x - timeline.width).toBeGreaterThanOrEqual(16)
  }
}
