import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { shot } from './boardPage.ts'
import { drawnBox } from './edges.ts'
import { openCard } from './editorPage.ts'
import { test } from './test.ts'
import { reply, root } from './threadFixtures.ts'

const size = (part: Locator) =>
  part.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))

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
const body = [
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

for (const setup of [
  { locale: 'en-US', expand: 'Show all', collapse: 'Show less' },
  { locale: 'ru-RU', expand: 'Показать полностью', collapse: 'Свернуть' },
]) {
  test.describe(setup.locale, () => {
    test.use({ locale: setup.locale })
    for (const width of [390, 1280]) {
      test(`an expanded measurement keeps commands and columns readable at ${width}`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height: 900 })
        const { backend, drawer } = await openCard(page)
        backend.item.comments.push(root(40, body), reply(41, 40, 'Confirmed the baseline.'))
        await page.reload()
        const thread = drawer
          .getByRole('article')
          .filter({ hasText: 'Measurements with the controls' })
        const more = thread.getByRole('button', { name: setup.expand, exact: true })
        await expect(more).toHaveAttribute('aria-expanded', 'false')
        await more.click()
        const frame = thread.getByRole('region', { name: /Check, Result/u })
        await expect(frame).toHaveAttribute('tabindex', '0')
        expect(
          await frame.evaluate((element) => element.scrollWidth - element.clientWidth),
        ).toBeGreaterThan(0)
        expect(
          await drawer.evaluate((element) => element.scrollWidth - element.clientWidth),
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
        const words = thread.getByText(`Pass ${flag}.`, { exact: true })
        const code = thread.getByRole('code').filter({ hasText: flag })
        await code.scrollIntoViewIfNeeded()
        await page.screenshot(shot(info, `reading-${setup.locale}-${width}.png`))
        expect(await selection(words)).toBe(`Pass ${flag}.`)
        expect(await selection(code)).toBe(command)
        for (const part of [words, code]) {
          const option = part.getByText(flag, { exact: true })
          const offset = (await firstLetterTop(option)) - (await firstLetterTop(part))
          expect(Math.abs(offset)).toBeLessThanOrEqual(1)
          const line = await option.evaluate((el) =>
            Number.parseFloat(getComputedStyle(el).lineHeight),
          )
          const box = await drawnBox(option)
          expect(box.bottom - box.top).toBeLessThanOrEqual(line + 1)
        }
        const author = thread.getByText('worker-a', { exact: false }).first()
        const conclusion = thread
          .getByText('Measurements with the controls', { exact: false })
          .first()

        expect(await size(author)).toBeLessThan(await size(conclusion))
        const response = thread.getByText('Confirmed the baseline.')
        const answer = await drawnBox(response)
        const table = await drawnBox(frame)
        expect(answer.top).toBeGreaterThan(table.bottom)
        await thread.getByRole('button', { name: setup.collapse, exact: true }).click()
        await expect(more).toHaveAttribute('aria-expanded', 'false')
      })
    }
  })
}
