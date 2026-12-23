/**
 * The hint a reader holds open on the period chart outlives a live period's own refresh, in the
 * real app over the browser double: under a pointer that rests and under focus a key brought, it
 * stays up on its step and says the new figures.
 *
 * The refresh changes how many tasks there are, so the legend and the table grow or shrink: the
 * chart moves from under the pointer, or the panel, with less to scroll, moves by itself. The
 * pointer's own next move is answered as ever.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { TimedStretch } from '../fixtures/analytics.ts'
import { openReport, pageAt } from './analyticsPage.ts'
import { NOW, serveLive, settled, watchPage } from './liveDouble.ts'
import { FIVE_TASKS, ONE_TASK } from './served/analyticsLiveHint.ts'
import { test } from './test.ts'

/** The step the work stands in: 14:11 of «Now», which starts at 13:31, and 14:00 of «Today». */
const STEPS = { now: 40, today: 14 } as const
const WAYS = { grows: [ONE_TASK, FIVE_TASKS], shrinks: [FIVE_TASKS, ONE_TASK] } as const

/** Brings up the hint of `slot` as the reader would. */
const RAISE = {
  pointer: async (page: Page, slot: Locator) => {
    const stack = await slot.locator('[data-hint-mark]').boundingBox()
    if (!stack) throw new Error('no stack')
    // Near the stack's top, from where a chart that moves leaves the pointer off it.
    await page.mouse.move(stack.x + stack.width / 2, stack.y + 4)
  },
  focus: async (page: Page, slot: Locator) => {
    await slot.getByRole('button').first().focus()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowRight')
  },
} as const

async function openLive(page: Page, period: 'now' | 'today', width: number, work: TimedStretch[]) {
  await page.clock.install({ time: NOW })
  const { count } = await watchPage(page)
  const double = await serveLive(page, work)
  // The page's time stops before it opens, so a slow open cannot move the pause into the past.
  await page.clock.pauseAt(new Date(NOW.getTime() + 10_000))
  const address = pageAt({ period, by: 'work_item', measure: 'tokens' })
  const analytics = await openReport(page, width, address)
  await settled(count, double)
  const slot = analytics.locator('.spending-days .period-slot').nth(STEPS[period])
  await slot.evaluate((step) => step.scrollIntoView({ block: 'center', inline: 'nearest' }))
  await page.clock.runFor(1000)
  /** The interval ends, and the page has read `next` and drawn it. */
  const refresh = async (next: TimedStretch[]) => {
    const asked = double.asked.length
    double.world = next
    await page.clock.runFor(30_000)
    await expect.poll(() => double.asked.length).toBeGreaterThan(asked)
    await settled(count, double)
    // Past the grace a hint is given once the pointer has left its step.
    await page.clock.runFor(1000)
  }
  return { refresh, slot }
}

for (const [by, period, way, width] of [
  ['pointer', 'today', 'grows', 1280],
  ['pointer', 'today', 'shrinks', 1280],
  ['pointer', 'now', 'grows', 1280],
  ['pointer', 'now', 'shrinks', 1280],
  ['pointer', 'today', 'grows', 390],
  ['pointer', 'today', 'shrinks', 390],
  ['focus', 'today', 'grows', 1280],
  ['focus', 'today', 'shrinks', 1280],
] as const)
  test(`the hint the ${by} holds on «${period}» stays as the page ${way}, at ${width}px`, async ({
    page,
  }) => {
    const [before, after] = WAYS[way]
    const { refresh, slot } = await openLive(page, period, width, before)
    await RAISE[by](page, slot)
    await page.clock.runFor(1000)
    const hint = page.locator('[data-hint-surface]')
    await expect(hint).toBeVisible()
    await expect(hint.locator('[data-row]')).toHaveCount(before.length)

    await refresh(after)
    await expect(hint).toBeVisible()
    await expect(hint.locator('[data-row]')).toHaveCount(after.length)
  })

test('the pointer’s own move is answered after a refresh moved the chart from under it', async ({
  page,
}) => {
  const { refresh, slot } = await openLive(page, 'today', 1280, ONE_TASK)
  await RAISE.pointer(page, slot)
  await page.clock.runFor(1000)
  const hint = page.locator('[data-hint-surface]')
  await expect(hint).toBeVisible()
  await refresh(FIVE_TASKS)
  await expect(hint).toBeVisible()

  await page.mouse.move(1, 1)
  await page.clock.runFor(1000)
  await expect(hint).toHaveCount(0)
})
