import { expect } from '@playwright/test'

import { openCard } from './editorPage.ts'
import { test } from './test.ts'
import { root } from './threadFixtures.ts'

test('a long measurement comment keeps its table scroll local and its text selectable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const { backend, drawer } = await openCard(page)
  const flag = '--include-test-output'
  const sample = 'sample'.repeat(28)
  const lines = Array.from({ length: 14 }, (_, index) => `Measurement ${index + 1}: 12 ms.`)
  const body = [
    'Measurements with the controls',
    ...lines,
    '',
    `Pass ${flag}.`,
    '',
    '| Check | Result |',
    '| --- | --- |',
    `| Baseline | ${sample} |`,
  ].join('\n')
  backend.item.comments.push(root(40, body))
  await page.reload()
  const thread = drawer
    .locator('.thread-entry')
    .filter({ hasText: 'Measurements with the controls' })
  const more = thread.getByRole('button', { name: 'Show all', exact: true })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  const frame = thread.getByRole('region', { name: /Check, Result/u })
  const cell = frame.getByRole('cell', { name: 'Baseline' })
  expect(
    await cell.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element.querySelector('.rich-cell-words') ?? element)
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
    }),
  ).toBe(1)
  await expect(frame).toHaveAttribute('tabindex', '0')
  expect(
    await frame.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeGreaterThan(0)
  expect(
    await drawer.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1)
  await expect(frame.getByRole('cell', { name: sample })).toHaveText(sample)
  const words = thread.getByText(`Pass ${flag}.`, { exact: true })
  expect(
    await words.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.toString()
    }),
  ).toBe(`Pass ${flag}.`)
  await expect(words.locator('.whole-word')).toHaveText(flag)
  await thread.getByRole('button', { name: 'Show less', exact: true }).click()
  await expect(more).toHaveAttribute('aria-expanded', 'false')
})
