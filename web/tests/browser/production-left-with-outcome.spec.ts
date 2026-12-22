/**
 * An open task nobody holds whose outcome is already written, in the built application, in
 * English and in Russian, at a desk's width and a phone's: its tile says so on the first line,
 * beside why the queue holds it back where it does, and stands no taller for it; its list row
 * says the same words; and the address of «Has an outcome» keeps those tasks alone.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { boardRoute, shot } from './boardPage.ts'
import { serve, WORDS } from './columnFoldFixture.ts'
import { test } from './test.ts'

const LEFT = 'MAIN-612'
const LEFT_ASKED = 'MAIN-613'
const UNTOUCHED = 'MAIN-606'

const tile = (page: Page, reference: string) =>
  page.locator(`.work-item-board li[data-reference="${reference}"]`)
const outcome = (page: Page, reference: string) =>
  tile(page, reference).locator('[data-facet="outcome"]')
const drawnWord = '.facet-word[aria-hidden="true"]'
const lineHeight = (page: Page, reference: string) =>
  tile(page, reference)
    .locator('.tile-line')
    .evaluate((node) => node.getBoundingClientRect().height)
/** Whether a mark's word stands whole on its line; a folded one is wrapped below it, out of sight. */
const wordInSight = (page: Page, reference: string, facet: 'outcome' | 'readiness') =>
  tile(page, reference)
    .locator(`[data-facet="${facet}"]`)
    .evaluate((mark, selector) => {
      const word = mark.querySelector(selector)
      if (!word) throw new Error('the mark draws no word')
      const [line, drawn] = [mark.getBoundingClientRect(), word.getBoundingClientRect()]
      return drawn.top < line.bottom - 1 && word.scrollWidth <= word.clientWidth
    }, drawnWord)

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 390]) {
    const words = WORDS[locale]

    test(`the tile says it on its first line and grows by nothing (${locale}, ${width}px)`, async ({
      page,
    }, info) => {
      await serve(page, locale, width)
      await page.goto(boardRoute())
      await tile(page, LEFT).scrollIntoViewIfNeeded()
      await expect(tile(page, UNTOUCHED)).toHaveCount(1)
      await expect(outcome(page, UNTOUCHED)).toHaveCount(0)
      const untouched = await lineHeight(page, UNTOUCHED)
      for (const reference of [LEFT, LEFT_ASKED]) {
        await expect(outcome(page, reference).locator('svg')).toBeVisible()
        await expect(outcome(page, reference).locator(drawnWord)).toHaveText(words.summarized)
        await expect(tile(page, reference).locator('.tile-open')).toHaveAccessibleDescription(
          new RegExp(words.summarizedWhole, 'u'),
        )
        expect(await lineHeight(page, reference)).toBe(untouched)
      }
      // Alone on its line the words stand whole. Beside the queue's reason they
      // give way first, so the reason keeps its own.
      expect(await wordInSight(page, LEFT, 'outcome')).toBe(true)
      expect(await wordInSight(page, LEFT_ASKED, 'readiness')).toBe(true)
      // The queue still gives the task, so it is not muted.
      await expect(tile(page, LEFT).locator('.work-item-tile')).not.toHaveClass(/withheld/u)
      await expect(tile(page, LEFT_ASKED).locator('.work-item-tile')).toHaveClass(/withheld/u)
      await page.screenshot(shot(info, `left-with-outcome-board-${width}-${locale}.png`))
    })

    test(`the list row says it, and the filter keeps those tasks alone (${locale}, ${width}px)`, async ({
      page,
    }, info) => {
      await serve(page, locale, width)
      await page.goto(boardRoute({ view: 'list', summarized: true }))
      const rows = page.locator('tbody .list-open')
      await expect(rows).toHaveCount(2)
      const kept = await rows.evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLElement).dataset.reference ?? ''),
      )
      expect(kept.toSorted()).toEqual([LEFT, LEFT_ASKED])
      const marks = page.locator('tbody [data-facet="outcome"]')
      await expect(marks).toHaveCount(2)
      for (const mark of await marks.all())
        await expect(mark.locator(drawnWord)).toHaveText(words.summarized)
      await page.screenshot(shot(info, `left-with-outcome-list-${width}-${locale}.png`))
    })
  }
