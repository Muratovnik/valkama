import { expect } from '@playwright/test'
import type { Locator, TestInfo } from '@playwright/test'

import { shot } from './boardPage.ts'
import { drawnBox } from './edges.ts'

const firstLetterTop = (part: Locator) =>
  part.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let letter = walker.nextNode()
    while (letter && !letter.textContent) letter = walker.nextNode()
    if (!letter) throw new Error('Expected command text')
    const range = document.createRange()
    range.setStart(letter, 0)
    range.setEnd(letter, 1)
    return range.getBoundingClientRect().top
  })

const selection = (part: Locator) =>
  part.evaluate((element) => {
    const selected = window.getSelection()
    if (!selected) throw new Error('Selection unavailable')
    selected.selectAllChildren(element)
    const text = selected.toString()
    selected.removeAllRanges()
    return text
  })

const flag = '--include-test-output'
const command = `run  ${flag}  "sample  data"`
const sample = 'sample'.repeat(28)
const label = 'comparison-without-background-processes'
const lines = Array.from({ length: 14 }, (_, index) => `Measurement ${index + 1}: 12 ms.`)
export const measurement = [
  'Measurements with the controls',
  ...lines,
  '',
  `Pass ${flag}.`,
  '',
  `\`${command}\``,
  '',
  '| Check | Result |',
  '| --- | --- |',
  '| Baseline | 15 ms |',
  '| `local-only-comparison-across-all-samples` | 18 ms |',
  `| ${label} | ${sample} |`,
].join('\n')

export async function expectExpandedMeasurement(
  message: Locator,
  surface: Locator,
  info: TestInfo,
  image: string,
) {
  const frame = message.getByRole('region', { name: /Check, Result/u })
  await expect(frame).toHaveAttribute('tabindex', '0')
  expect(
    await frame.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeGreaterThan(0)
  expect(
    await surface.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1)
  await expect(frame.getByRole('cell', { name: sample })).toHaveText(sample)
  for (const name of ['Baseline', 'local-only-comparison-across-all-samples', label]) {
    const cell = frame.getByRole('cell', { name, exact: true })
    const box = await drawnBox(cell)
    const line = await cell.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).lineHeight),
    )
    expect(box.bottom - box.top).toBeLessThanOrEqual(line + 1)
  }
  const words = message.getByText(`Pass ${flag}.`, { exact: true })
  const code = message.getByRole('code').filter({ hasText: flag })
  await code.scrollIntoViewIfNeeded()
  await message.page().screenshot(shot(info, image))
  expect(await selection(words)).toBe(`Pass ${flag}.`)
  expect(await selection(code)).toBe(command)
  for (const part of [words, code]) {
    const option = part.getByText(flag, { exact: true })
    const offset = (await firstLetterTop(option)) - (await firstLetterTop(part))
    expect(Math.abs(offset)).toBeLessThanOrEqual(1)
    const line = await option.evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight))
    const box = await drawnBox(option)
    expect(box.bottom - box.top).toBeLessThanOrEqual(line + 1)
  }
  // Read the far end of the last cell, after scrolling only the table.
  await frame.evaluate((region) => {
    region.scrollLeft = region.scrollWidth
  })
  const last = frame.getByRole('cell', { name: sample, exact: true })
  await last.scrollIntoViewIfNeeded()
  const edge = await frame.evaluate((region) => region.getBoundingClientRect().right)
  const right = await last.evaluate((cell) => {
    const range = document.createRange()
    range.selectNodeContents(cell)
    return range.getBoundingClientRect().right
  })
  expect(right).toBeLessThanOrEqual(edge + 1)
  return frame
}
