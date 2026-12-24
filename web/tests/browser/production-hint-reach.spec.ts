/**
 * A hint the pointer raised can be reached by the pointer, in the built app, where it stands
 * beside its list past other elements (WCAG 2.2, 1.4.13). At the left panel's narrowest a
 * conversation's row says beside the panel, by the number of the first of its tasks, all of them.
 * The row's menu is on the way from the number to its hint. Passing it keeps the hint, while
 * stopping on the cut name over the number shows the name whole. A tile of the Analytics rail
 * says its meter's detail past the rail's edge; the way there crosses only ground, and a hand
 * that took longer over it than the hint's grace found the hint gone. At 1440 and 1024 pixels.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { pageAt as analyticsAt, record, serve as serveAnalytics } from './analyticsPage.ts'
import { openRail } from './cutRailPage.ts'
import { pass, stroke, wholeText } from './hintFramesPage.ts'
import { test } from './test.ts'

/** A point on `anchor` where the pointer is on the anchor itself, not on an element inside it. */
const ownPoint = (anchor: Locator) =>
  anchor.evaluate((own) => {
    const { left, right, top, bottom } = own.getBoundingClientRect()
    const y = (top + bottom) / 2
    for (let x = left + 1; x < right; x += 2)
      if (document.elementFromPoint(x, y)?.closest('[data-tooltip]') === own) return { x, y }
    throw new Error('no point on the anchor itself')
  })

/** The hints shown now, and how many cut texts lie whole. */
const shownNow = (page: Page) =>
  page.evaluate(() => ({
    hints: [...document.querySelectorAll('.tooltip-hint')].map((hint) => hint.textContent ?? ''),
    wholes: document.querySelectorAll('.whole-text').length,
  }))

/** The words a hint says: its first line, which every hint of the anchor starts with. */
const wordsOf = async (anchor: Locator) =>
  ((await anchor.getAttribute('data-tooltip')) ?? '').split('\n')[0] ?? ''

/**
 * Raises `anchor`'s hint and moves the pointer from the anchor to it in one stroke of small steps,
 * as a hand does, at a pace the page's clock keeps (`stroke`): what the hint shows at every step,
 * and whether it is there at the end.
 */
async function reach(page: Page, anchor: Locator, info: TestInfo, name: string) {
  const words = await wordsOf(anchor)
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  await page.mouse.move(viewport.width - 2, viewport.height - 2)
  await pass(page, 400)
  const from = await ownPoint(anchor)
  await page.mouse.move(from.x, from.y)
  const hint = page.locator('.tooltip-hint')
  await expect(hint).toHaveCount(1)
  await expect(hint).toContainText(words)
  const box = await hint.evaluate((node) => {
    const { left, right, top, bottom } = node.getBoundingClientRect()
    return { left, right, top, bottom }
  })
  // Into the hint by a few pixels, level with its middle, from whichever side it stands on.
  const to = {
    x: box.left >= from.x ? box.left + 6 : box.right - 6,
    y: (box.top + box.bottom) / 2,
  }
  const steps = await stroke(page, from, [{ ...to, steps: 24 }])
  // Resting on the hint, past its grace.
  await pass(page, 400)
  const end = await shownNow(page)
  const onHint = await page.evaluate(
    ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.tooltip-hint')),
    to,
  )
  await record(info, name, { from, to, box, steps, end })
  return { end, onHint, steps, words }
}

/** Every step of the way kept the anchor's own hint, and nothing else. */
function expectWayKept({ steps, words }: Awaited<ReturnType<typeof reach>>) {
  expect(steps.length, 'steps of the way').toBeGreaterThan(20)
  expect(
    steps.filter((step) => step.hints.length !== 1 || !step.hints[0]?.includes(words)),
    'every step: the anchor’s own hint',
  ).toEqual([])
  expect(
    steps.filter((step) => step.wholes > 0),
    'no cut text laid whole on the way',
  ).toEqual([])
}

/** A conversation whose name the panel cuts, on two tasks, and the number whose hint names both. */
async function cutRow(page: Page, width: number) {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'en'))
  const { conversation, conversationTitle: title, number } = await openRail(page, width)
  await conversation.scrollIntoViewIfNeeded()
  await expect(number).toHaveAttribute('data-tooltip', /LONG-2 .*\nLONG-3 /u)
  return { number, title }
}

// The hint's grace runs on this clock, which a stroke stops while it moves (`stroke`), so a
// loaded machine cannot stand the pointer still on the way; until then it keeps the wall's pace.
test.beforeEach(async ({ page }) => {
  await page.clock.install()
})

for (const width of [1440, 1024]) {
  test(`the pointer reaches a conversation’s hint across its row, at ${width}px`, async ({
    page,
  }, info) => {
    const { number } = await cutRow(page, width)
    const reached = await reach(page, number, info, `conversation-${width}`)
    expectWayKept(reached)
    expect(reached.end.hints, 'resting on it: the hint').toHaveLength(1)
    expect(reached.end.hints[0], 'resting on it: its words').toContain(reached.words)
    expect(reached.onHint, 'the pointer is on the hint').toBe(true)
  })

  test(`stopping on the cut name over the number shows it whole, at ${width}px`, async ({
    page,
  }) => {
    const { number, title: name } = await cutRow(page, width)
    const from = await ownPoint(number)
    await page.mouse.move(from.x, from.y)
    await expect(page.locator('.tooltip-hint')).toContainText(await wordsOf(number))
    const title = await name.evaluate((node) => {
      const { left, top, bottom } = node.getBoundingClientRect()
      return { x: left + 6, y: (top + bottom) / 2 }
    })
    await page.mouse.move(title.x, title.y, { steps: 4 })
    await expect(wholeText(page)).toBeVisible()
    await expect(wholeText(page)).toHaveText((await name.textContent()) ?? 'no name')
    await expect(page.locator('.tooltip-hint')).toHaveCount(0)
  })

  test(`the pointer reaches an Analytics rail tile’s hint past the rail, at ${width}px`, async ({
    page,
  }, info) => {
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'en'))
    await page.setViewportSize({ width, height: 900 })
    await serveAnalytics(page)
    await page.goto(analyticsAt())
    // A tile's meter, under its lead: its hint stands past the rail, level with the tile's top.
    const meter = page.locator('.analytics-rail-list .window-bar[data-tooltip]').first()
    await expect(meter).toBeVisible()
    const reached = await reach(page, meter, info, `analytics-rail-${width}`)
    expect(reached.end.hints, 'resting on it: the hint').toHaveLength(1)
    expect(reached.end.hints[0], 'resting on it: its words').toContain(reached.words)
    expect(reached.onHint, 'the pointer is on the hint').toBe(true)
  })
}
