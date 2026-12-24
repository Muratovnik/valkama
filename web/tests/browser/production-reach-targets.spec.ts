/**
 * Where a finger presses — a phone-sized touch screen, or touch at a laptop's width — every icon
 * that draws its sign alone answers a press across 44px, whichever way its host takes the target
 * from `reach.css`: a reach past the drawing (the board's «+»), or an inline icon that grows its
 * own box (an entry's actions, the editor's tools, a review point's comment). Under a mouse at
 * 1280 each keeps the box it draws and answers no further. A review point's own variant stayed
 * 28×28 under a finger, beside a comment press of 44, because an inline icon does not reach and
 * nothing grew it. A point's chevron is no icon of its own any more: it opens the point with the
 * label, one press as wide as the label.
 *
 * So does the sign of each view a chart is switched to, 36×32 in its track. A name in a spending
 * table answers over and under its letters as a table's press says (`chartTable.css`); the line
 * that cuts it short once cut that to 16px.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { REVIEW_PROMPT, reviewFields } from '../support/reviewQuestion.ts'
import { pageAt, serve as serveAnalytics, WORLD } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { openBoard, serve } from './boardPage.ts'
import { answersTap } from './commentListBackend.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { expectReach } from './reach.ts'
import { test } from './test.ts'
import { talkedOn } from './threadFixtures.ts'

/** The places measured, each with the box a mouse leaves it: a token's name. */
const PLACES = [
  ['an entry’s icon action', '.entry-actions button.icon-only', '--size-control-inline'],
  ['an editor’s tool', '.discussion-form .markdown-toolbar > button', '--size-control-inline'],
  ['a review point’s comment', '.request-point .request-note-toggle', '--size-control-inline'],
] as const

/** A card whose thread holds the 18-point review and a discussion, with the composer under it. */
async function openThread(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  const opened = await openQuestion(page, [
    asked({ prompt: REVIEW_PROMPT, fields: reviewFields, title: 'Review of the checks' }),
  ])
  opened.backend.item.comments.push(...talkedOn())
  await page.reload()
  const { drawer } = opened
  await expect(drawer.locator('.request-point')).toHaveCount(18)
  await expect(drawer.locator('.thread-entry').first()).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await page.evaluate(async () => document.fonts.ready)
  await page.mouse.move(0, 0)
  return drawer
}

/** Every control a selector finds, each with its drawn box and whether a 44px tap reaches it. */
async function measured(scope: Locator, selector: string) {
  const controls = await scope.locator(selector).all()
  expect(controls.length, selector).toBeGreaterThan(0)
  const found = []
  for (const control of controls) {
    const tap = await answersTap(control)
    const size = await control.evaluate((node) => {
      const { width, height } = node.getBoundingClientRect()
      return { width, height }
    })
    found.push({ tap, ...size })
  }
  return found
}

const tokenOf = (page: Page, name: string) =>
  page.evaluate(
    (token) =>
      Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(token)),
    name,
  )

test.describe('where a finger presses', () => {
  test.use({ hasTouch: true })

  for (const width of [390, 1280]) {
    test(`at ${width} every icon answers a tap across 44px`, async ({ page }) => {
      const drawer = await openThread(page, width)
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
      for (const [place, selector] of PLACES) {
        const controls = await measured(drawer, selector)
        expect(
          controls.filter(({ tap }) => !tap),
          `${place} at ${width}`,
        ).toEqual([])
      }
    })
  }

  test('at 390 the board’s «+» reaches past what it draws', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await installBackend(page)
    await serve(page)
    await openBoard(page)
    const add = page.locator('.workspace-head').getByRole('button', { name: 'New task' })
    await expect(add).toBeVisible()
    await expectReach(add, 44, 18)
  })

  test('at 390 each view a chart is switched to answers across 44px, and none covers the next', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await serveAnalytics(page, WORLD)
    await page.goto(pageAt({ by: 'project', open: 'section' }))
    const views = page.locator('.analytics-panel .segmented-icon')
    await expect(views.first()).toBeVisible()
    const all = await views.all()
    expect(all.length).toBeGreaterThan(3)
    for (const view of all) await expectReach(view, 44)
  })

  test('at 390 a task’s name in a table answers over and under its letters', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await serveAnalytics(page, WORLD)
    await page.goto(pageAt({ by: 'work_item', open: 'section' }))
    const name = page.locator('.spending-table tbody th a.chart-press').first()
    await expect(name).toBeVisible()
    // The press stands 8px past its letters on each side; the row's own height holds it.
    await expectReach(name, 30)
  })
})

test('under a mouse at 1280 each icon keeps the box it draws and answers no further', async ({
  page,
}) => {
  const drawer = await openThread(page, 1280)
  for (const [place, selector, token] of PLACES) {
    const side = await tokenOf(page, token)
    for (const control of await measured(drawer, selector))
      expect(control, `${place} under a mouse`).toEqual({ tap: false, width: side, height: side })
  }
})
