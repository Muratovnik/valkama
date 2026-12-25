/**
 * A strip with a day's cards on it. The oracle is DESIGN.md («The workspace keeps…»): a card's
 * tab says the number and the title's beginning, and the board the cards stand on stays at the
 * strip's start while they scroll under it, wherever there is room for it beside a card.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { spaceRef, spaceScope } from './planningFixtures.ts'
import { CARDS, openTabs, serveSections } from './returnPage.ts'
import { test } from './test.ts'
import { firstSpace } from './twoSpaces.ts'

const cardRoute = (reference: string) =>
  serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    entity: planningWorkItemEntity({ space_ref: spaceRef, reference }),
  })

/** The desktop shell's way in opens a card in the page that is up, as a press on a row does. */
async function handOver(page: Page, reference: string) {
  await page.evaluate((route) => {
    ;(window as unknown as { handOver: (route: string) => void }).handOver(route)
  }, cardRoute(reference))
}

async function openPage(page: Page, address: string) {
  await page.addInitScript(() => {
    const desktop = window as unknown as Window & { handOver: (route: string) => void }
    window.valkamaDesktop = {
      onOpenRoute(listener: (route: string) => void) {
        desktop.handOver = listener
      },
    } as unknown as typeof window.valkamaDesktop
  })
  await serveSections(page)
  await page.goto(address)
  await expect(openTabs(page)).toHaveCount(1)
}

async function openEveryCard(page: Page) {
  await openPage(page, firstSpace())
  for (const [index, { reference }] of CARDS.entries()) {
    await handOver(page, reference)
    await expect(openTabs(page)).toHaveCount(index + 2)
    await expect(openTabs(page).nth(index + 1)).toContainText(reference)
  }
}

/** Where a tab lies in the strip's own window, and what stands at its middle. */
const lies = (page: Page, index: number) =>
  openTabs(page)
    .nth(index)
    .evaluate((tab) => {
      const box = tab.getBoundingClientRect()
      const strip = tab.closest('[data-choice-strip]')?.getBoundingClientRect() ?? new DOMRect()
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return {
        inside: box.left >= strip.left - 1 && box.right <= strip.right + 1,
        reached: tab.contains(top),
        width: Math.round(box.width),
      }
    })

test('twelve cards leave their board in reach, and each says its number and its name', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEveryCard(page)
  const board = openTabs(page).first()
  const last = openTabs(page).last()
  await expect(last).toHaveAttribute('aria-selected', 'true')
  await expect(last).toHaveAccessibleName(/^MAIN-911 · Part 12 of the import plan/u)
  await expect.poll(() => lies(page, 12)).toMatchObject({ inside: true, reached: true })
  await expect.poll(() => lies(page, 0)).toMatchObject({ inside: true, reached: true })

  await board.click()
  await expect(board).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(firstSpace())
  // The row stays as it was read, and a card on it is wide enough for the start of its name.
  const nearest = await lies(page, 12)
  expect(nearest).toMatchObject({ inside: true, reached: true })
  expect(nearest.width).toBeGreaterThanOrEqual(180)

  await page.reload()
  await expect(openTabs(page)).toHaveCount(13)
  await expect(last).toContainText('Part 12 of the import plan')
})

/** Scrolls the strip by `by` and says of the tab its start runs through how much of it is seen. */
const cutBy = (page: Page, by: number) =>
  page.locator('[data-workspace-tabs] [data-choice-strip]').evaluate(async (strip, step) => {
    strip.scrollLeft += step
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
    const [board, ...tabs] = [...strip.querySelectorAll('[role="tab"]')]
    const start = board.getBoundingClientRect().right
    const tab = tabs.find((one) => one.getBoundingClientRect().right > start)
    const words = tab?.querySelector('[data-workspace-tab]') ?? board
    const drawn = words.getBoundingClientRect()
    return {
      seen: Math.round((tab ?? board).getBoundingClientRect().right - start),
      shown: getComputedStyle(words).opacity === '1',
      wordsAt: Math.round(drawn.left - start),
      wordsWide: Math.round(drawn.width),
    }
  }, by)

test('a tab the row’s start runs through never shows the end of a name alone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEveryCard(page)
  const seen: Awaited<ReturnType<typeof cutBy>>[] = []
  for (let step = 0; step < 8; step += 1) seen.push(await cutBy(page, -31))
  const cut = seen.filter(({ wordsAt, seen: room }) => room < 240 && wordsAt < 60)
  expect(cut.length).toBeGreaterThan(3)
  const legible = seen.filter(({ shown }) => shown)
  // Its words begin where it comes into sight, and what is left of it holds its number.
  for (const { wordsAt } of legible) expect(wordsAt).toBeGreaterThanOrEqual(0)
  for (const { wordsWide } of legible) expect(wordsWide).toBeGreaterThan(60)
  expect(seen.filter(({ shown }) => !shown).every(({ seen: room }) => room < 160)).toBe(true)
  expect(legible.length).toBeLessThan(seen.length)
})

test('on a phone the strip belongs to the card being read, and the board is a scroll away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openEveryCard(page)
  await expect.poll(() => lies(page, 12)).toMatchObject({ inside: true, reached: true })
  const board = openTabs(page).first()
  await board.click()
  await expect(board).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => lies(page, 0)).toMatchObject({ inside: true, reached: true })
})

test('the board closes from its own end while another tab stands before it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openPage(page, '/modules/planning/global')
  await handOver(page, 'MAIN-900')
  await expect(openTabs(page)).toHaveCount(3)
  const board = openTabs(page).nth(1)
  await expect(board).toHaveAccessibleName('Work MAIN')
  const tab = (await board.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }
  // The press goes to what a person sees at the tab's end, not to where the button claims to be.
  await page.mouse.click(tab.x + tab.width - 18, tab.y + tab.height / 2)
  await expect(openTabs(page)).toHaveCount(2)
  await expect(openTabs(page).first()).toHaveAccessibleName('Home')
  await expect(openTabs(page).last()).toContainText('MAIN-900')
})
