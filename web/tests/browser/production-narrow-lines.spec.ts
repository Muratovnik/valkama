/**
 * What reads as one thing keeps to one line on a phone, in Russian, whose words are longer: in the
 * overview's «what changed» the amount goes to the next line whole, never its sign over its hours,
 * and a range of days written close is not parted at its dash; the filters' panel keeps its three
 * actions in one row.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { pageAt, serve } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { openBoard, serve as serveBoard } from './boardPage.ts'
import { openOverview, WORLD } from './overviewPage.ts'
import { test } from './test.ts'

test.use({ locale: 'ru-RU' })

/** The lines the text matching `pattern` in `where` stands on: the tops its letters take. */
const linesOf = (where: Locator, pattern: RegExp) =>
  where.evaluate((root, source) => {
    const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const tops = new Set<number>()
    let found = ''
    for (let node = text.nextNode(); node; node = text.nextNode()) {
      const match = new RegExp(source, 'u').exec(node.textContent ?? '')
      if (!match) continue
      found = match[0]
      for (let at = match.index; at < match.index + found.length; at += 1) {
        const letter = document.createRange()
        letter.setStart(node, at)
        letter.setEnd(node, at + 1)
        const { top, width } = letter.getBoundingClientRect()
        if (width) tops.add(Math.round(top))
      }
    }
    return { found, lines: tops.size }
  }, pattern.source)

for (const width of [390, 360, 320])
  test(`the change's amount and its days each stand on one line at ${width}px`, async ({
    page,
  }) => {
    await serve(page, WORLD)
    const panel = await openOverview(page, width, 844, pageAt({ open: 'section' }))
    const heading = panel.getByRole('heading', { name: /изменение к периоду/u })
    const amount = await linesOf(heading, /\+.*$/u)
    expect(amount).toEqual({ found: expect.stringMatching(/^\+\s45\sмин$/u), lines: 1 })
    const days = await linesOf(heading, /2–\S*4\sнояб\./u)
    expect(days.found).not.toBe('')
    expect(days.lines).toBe(1)
  })

test('the filters’ actions stand in one row at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await serveBoard(page)
  await openBoard(page)
  await page.getByRole('button', { name: /^Фильтры/u }).click()
  const actions = page.getByRole('dialog').locator('footer').getByRole('button')
  await expect(actions).toHaveText(['Сбросить фильтры', 'Отмена', 'Применить'])
  const tops = await actions.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top))
  expect(new Set(tops).size).toBe(1)
})
