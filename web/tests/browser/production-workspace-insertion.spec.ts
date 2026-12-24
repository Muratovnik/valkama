import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { shot } from './boardPage.ts'
import { installLiveStreams, unfoldConversations } from './liveWorkPage.ts'
import { identity, spaceRef } from './planningFixtures.ts'
import { serveTitles } from './sessionNamesRoute.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { firstSpace, serveTwoSpaces } from './twoSpaces.ts'

async function openTabs(page: Page) {
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page, { sendOnOpen: true })
  await transcriptFixture(page, true)
  await page.goto(firstSpace())
  const titles = ['Notes', 'Plans', 'Charts']
  const sessions = titles.map((title, i) => liveSession(identity(101 + i), { title }))
  await serveTitles(page, titles, (i) => identity(101 + i))
  await streams.live(liveFrame([liveSpace(spaceRef.space_key, [], { sessions })]))
  await unfoldConversations(page, spaceRef.space_key)
  const strip = page.locator('[data-workspace-tabs]')
  for (const [i, title] of titles.entries()) {
    await page.locator(`[data-nav-session="${identity(101 + i)}"]`).press('Enter')
    await expect(strip.getByRole('tab', { selected: true })).toContainText(title)
  }
  const tabs = strip.getByRole('tab')
  await expect(tabs).toHaveCount(4)
  return { strip, tabs }
}

async function point(tab: Locator, fraction = 0.3) {
  const box = await tab.boundingBox()
  if (!box) throw new Error('Missing tab')
  return { x: box.x + box.width * fraction, y: box.y + box.height / 2 }
}

async function insert(source: Locator, to: Locator, fraction: number) {
  const { mouse } = source.page()
  const from = await point(source)
  const end = await point(to, fraction)
  await mouse.move(from.x, from.y)
  await mouse.down()
  await mouse.move(end.x, end.y, { steps: 6 })
  const mark = source.page().locator('[data-workspace-drop="order"]')
  await expect(mark).toBeVisible()
  await expect(source.page().locator('[data-workspace-drop]')).toHaveCount(1)
  const at = await mark.boundingBox()
  const original = await source.boundingBox()
  expect(at?.width).toBeCloseTo(original?.width ?? 0, 0)
  await mouse.move(end.x, end.y)
  expect(await mark.boundingBox()).toEqual(at)
  return mark
}

for (const [width, height, locale, colorScheme] of [
  [1280, 720, 'en-US', 'light'],
  [1458, 480, 'ru-RU', 'dark'],
  [1920, 960, 'en-US', 'dark'],
] as const) {
  test.describe(`tab insertion at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height }, locale, colorScheme })

    test('cancel leaves the strip in place and release applies the indicated order', async ({
      page,
    }, info) => {
      const { tabs } = await openTabs(page)
      const before = await point(tabs.nth(1))
      const mark = await insert(tabs.last(), tabs.nth(1), 0.75)
      await expect(mark).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await page.screenshot(shot(info, `insert-${width}.png`))
      expect(await point(tabs.nth(1))).toEqual(before)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await expect(mark).toHaveCount(0)
      expect(await point(tabs.nth(1))).toEqual(before)
      await expect(tabs.last()).toBeFocused()
      await page.keyboard.press('Alt+Shift+ArrowRight')
      await expect(tabs.last()).toContainText('Charts')
      await insert(tabs.last(), tabs.first(), 0.25)
      await page.mouse.up()
      await expect(tabs.first()).toContainText('Charts')
      await page.keyboard.press('Alt+Shift+ArrowLeft')
      await expect(tabs.first()).toContainText('Charts')
      await insert(tabs.first(), tabs.last(), 0.75)
      await page.mouse.up()
      await expect(tabs.last()).toContainText('Charts')
      await insert(tabs.nth(1), tabs.nth(2), 0.75)
      await page.mouse.up()
      await expect(tabs.nth(2)).toContainText('Notes')
      await expect(tabs.nth(1)).toContainText('Plans')
    })
  })
}

test('moving the last tab projects the space reclaimed from its old group', async ({ page }) => {
  const { strip, tabs } = await openTabs(page)
  const zones = page.locator('[data-workspace-zone]')
  const { mouse } = page
  const from = await point(tabs.last())
  const area = await point(zones, 0.9)
  await mouse.move(from.x, from.y)
  await mouse.down()
  await mouse.move(area.x, area.y, { steps: 6 })
  await expect(page.locator('[data-workspace-drop="right"]')).toBeVisible()
  await mouse.up()
  await expect(strip).toHaveCount(2)
  const left = strip.first().getByRole('tab')
  const right = strip.last().getByRole('tab')
  await insert(left.nth(1), right.first(), 0.25)
  await mouse.up()
  await expect(right.first()).toContainText('Notes')
  await insert(left.last(), right.last(), 0.75)
  await mouse.up()
  await expect(right.last()).toContainText('Plans')
  await insert(right.first(), left.first(), 0.75)
  await mouse.up()
  await expect(left.last()).toContainText('Notes')
  await insert(right.last(), left.last(), 0.25)
  await mouse.up()
  await expect(left.nth(1)).toContainText('Plans')
  await expect(right).toHaveCount(1)
  const only = await point(right)
  const edge = await point(zones.last(), 0.95)
  await mouse.move(only.x, only.y)
  await mouse.down()
  await mouse.move(edge.x, edge.y, { steps: 6 })
  await expect(zones.locator('[data-workspace-drop]')).toHaveCount(0)
  const top = await point(zones.first(), 0.5)
  await mouse.move(top.x, only.y + 55)
  const landing = page.locator('[data-workspace-drop="top"]')
  await expect(landing).toBeVisible()
  const predicted = await landing.boundingBox()
  await mouse.up()
  await expect(strip.first().getByRole('tab')).toContainText('Charts')
  expect(await zones.first().boundingBox()).toEqual(predicted)
})

test('a finger can leave a narrow strip and return to it without a split', async ({ page }) => {
  const { tabs } = await openTabs(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(tabs.last()).toBeInViewport({ ratio: 0.99 })
  await expect(tabs.nth(2)).toBeInViewport({ ratio: 0.9 })
  const from = await point(tabs.last())
  const to = await point(tabs.nth(2), 0.35)
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: from.x, y: from.y + 60 }],
  })
  await expect(page.locator('[data-workspace-ghost]')).toBeVisible()
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
  await expect(page.locator('[data-workspace-drop="order"]')).toBeVisible()
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await session.detach()
  await expect(tabs.nth(2)).toContainText('Charts')
  await expect(page.locator('[data-workspace-tabs]')).toHaveCount(1)
})
