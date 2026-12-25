/**
 * Where the board stands in its panel and its lanes' headings on their line, in the built
 * application at a desk's width and a phone's.
 *
 * The board scrolled inside the page's inset, so a column that went on past the window was cut
 * 44px before the panel's edge, with open ground beyond the cut. The board runs from edge to edge
 * now and keeps the inset inside it: at rest its first column starts where the toolbar does, and
 * scrolled to its end the last one ends where the toolbar does. Grouped, each lane says under the
 * strip of a folded column how many of its tasks that column holds, and the counts of a heading
 * stand on one line with its title.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { boardRoute } from './boardPage.ts'
import { serve } from './columnFoldFixture.ts'
import { stillFrames } from './longSpace.ts'
import { test } from './test.ts'

const sides = (where: Locator) =>
  where.evaluate((node) => {
    const { left, right } = node.getBoundingClientRect()
    return { left: Math.round(left), right: Math.round(right) }
  })

/** The y the first words of an element stand on. */
const lineOf = (where: Locator) =>
  where.evaluate((node) => {
    const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    const text = words.nextNode() as Text
    const mark = document.createElement('span')
    mark.style.cssText = 'display: inline-block; inline-size: 0; block-size: 0'
    text.before(mark)
    const { bottom } = mark.getBoundingClientRect()
    mark.remove()
    return bottom
  })

const panel = (page: Page) => page.locator('.workspace-panel:not([inert])')
const bar = (page: Page) => page.locator('.workspace-head')

for (const width of [1440, 390])
  for (const group of ['none', 'goal'])
    test(`the board runs to the panel's edges, its columns to the toolbar's (${group}, ${width}px)`, async ({
      page,
    }) => {
      await serve(page, 'en', width)
      await page.goto(boardRoute(group === 'none' ? {} : { group }))
      const scroller = page.locator(group === 'none' ? '.work-item-board' : '.work-item-lanes')
      const columns = page.locator('[data-column-track]')
      await expect(columns.first()).toBeVisible()
      await stillFrames(page)
      const around = await sides(panel(page))
      const tools = await sides(bar(page))
      expect(await sides(scroller)).toEqual(around)
      const first = await sides(columns.first())
      expect(first.left).toBe(tools.left)
      expect(tools.left - around.left).toBe(around.right - tools.right)

      await scroller.evaluate((node) => node.scrollTo({ left: node.scrollWidth }))
      await stillFrames(page)
      const last = await sides(columns.last())
      expect(last.right).toBe(tools.right)
      expect(last.left).toBeGreaterThanOrEqual(around.left)
    })

test('a lane says what a folded column holds of it, and its counts stand on the line of its title', async ({
  page,
}) => {
  await serve(page, 'en', 1440)
  await page.goto(boardRoute({ group: 'goal' }))
  const lanes = page.locator('.board-lane')
  await expect(lanes.first()).toBeVisible()
  await stillFrames(page)
  const strip = page.locator('.lanes-head .column-fold')
  const total = Number(await strip.locator('.fold-count').textContent())
  expect(total).toBeGreaterThan(0)
  const folded = page.locator('.lane-folded:not(:empty)')
  const said = await folded.locator('[aria-hidden]').allTextContents()
  expect(said.reduce((sum, count) => sum + Number(count), 0)).toBe(total)
  expect(await sides(folded.first())).toEqual(await sides(strip))

  const heading = lanes.filter({ has: page.locator('.lane-actions') }).first()
  const [title, counts] = await Promise.all([
    lineOf(heading.locator('.lane-title')),
    lineOf(heading.locator('.lane-counts')),
  ])
  expect(Math.abs(title - counts)).toBeLessThanOrEqual(0.5)
})
