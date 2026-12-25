import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { CARD } from './agentsUsagePage.ts'
import { installBackend } from './backend.ts'
import { box } from './editorPage.ts'
import { installLiveStreams, rowName, sessionRow } from './liveWorkPage.ts'
import { identity, spaceRef, workItem } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { firstSpace, serveTwoSpaces } from './twoSpaces.ts'
import { visibleCard } from './workspacePage.ts'

function ground(region: Locator) {
  return region.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return document
      .elementsFromPoint(rect.left + 3, rect.top + rect.height / 2)
      .map((item) => getComputedStyle(item).backgroundColor)
      .find((color) => color !== 'rgba(0, 0, 0, 0)')
  })
}

test('the board, conversation and card share the workspace ground', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page, { sendOnOpen: true })
  await transcriptFixture(page, true)
  await page.goto(firstSpace())
  const tile = page.locator(`[data-board-tile="${workItem.reference}"]`)
  await expect(tile).toBeVisible()
  const pane = page.locator('[data-workspace-panel]:visible')
  const board = await ground(pane)
  expect(board).toBeTruthy()
  // Whether the browser lays the board out: a tab left behind takes no part in a resize.
  const laidOut = () => tile.evaluate((node) => node.checkVisibility())
  expect(await laidOut()).toBe(true)
  await tile.click()
  await expect(visibleCard(page)).toBeVisible()
  expect(await laidOut()).toBe(false)
  // A short section leaves no strip of the card outside what scrolls.
  await visibleCard(page)
    .getByRole('tab', { name: /^Memory/u })
    .click()
  const scroller = visibleCard(page).locator('[data-overlay-scroller]')
  const [body, panel] = [await box(scroller), await box(pane)]
  expect(body.y + body.height).toBeCloseTo(panel.y + panel.height, 0)
  const card = await ground(pane)
  const id = identity(101)
  await streams.live(
    liveFrame([
      liveSpace(spaceRef.space_key, [], { sessions: [liveSession(id, { title: 'Check import' })] }),
    ]),
  )
  await rowName(sessionRow(page, id), 'Check import').press('Enter')
  // The part of the pane a conversation is, and in it the messages: two names for two regions.
  const conversation = page.getByRole('region', { name: 'Conversation', exact: true })
  await expect(conversation).toHaveCount(1)
  await expect(conversation.getByRole('region', { name: 'Messages', exact: true })).toBeVisible()
  expect({ card, conversation: await ground(pane) }).toEqual({ card: board, conversation: board })
})

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`returning from history leaves a readable title with ${reducedMotion}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.emulateMedia({ reducedMotion })
    await installBackend(page, { longRead: true })
    await page.goto(CARD)
    const card = visibleCard(page)
    const body = card.locator('[data-overlay-scroller]')
    const title = card.locator('.drawer-frame-name')
    const visibleTitle = async () => {
      const [frame, name] = await Promise.all([box(body), box(title)])
      return name.y >= frame.y - 1 || (await card.locator('.drawer-frame-pinned-title').isVisible())
    }
    await expect(title).toBeVisible()
    expect(await visibleTitle()).toBe(true)
    await body.evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
    await expect(card.locator('.drawer-frame-pinned-title')).toBeVisible()
    await card.getByRole('tab', { name: /History/u }).click()
    await page.clock.install()
    await card.getByRole('tab', { name: 'Overview' }).click()
    await page.clock.runFor(400)
    expect.soft(await visibleTitle()).toBe(true)
    await body.evaluate(async (node) =>
      Promise.all(
        node
          .getAnimations({ subtree: true })
          .filter((a) => a instanceof CSSTransition)
          .map((a) => a.finished),
      ),
    )
    expect(await visibleTitle()).toBe(true)
  })
}

test('a section change keeps the name readable when less than half of it remains, and says it once while most of it shows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 750 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const title =
    'Review the choice of workspace for each pending question and the resulting notification'
  await installBackend(page, { longRead: true, card: (read) => ({ ...read, title }) })
  await page.goto(CARD)
  const card = visibleCard(page)
  const body = card.locator('[data-overlay-scroller]')
  const heading = card.locator('.drawer-frame-name')
  const pinned = card.locator('.drawer-frame-pinned-title')
  const overview = card.getByRole('tab', { name: 'Overview' })
  await expect(heading).toHaveText(title)
  await card.getByRole('tab', { name: /History/u }).click()
  const { height } = await box(heading)
  // Most of the name still shows: the bar over it does not say it again.
  await body.evaluate((el, y) => el.scrollTo({ top: y }), Math.floor(height / 4))
  await overview.focus()
  await page.keyboard.press('Enter')
  await expect(overview).toHaveAttribute('aria-selected', 'true')
  await expect(pinned).toBeHidden()

  await card.getByRole('tab', { name: /History/u }).click()
  await overview.focus()
  // Past the half, as far as the short History lets the head go.
  const top = Math.floor((height * 3) / 5)
  await body.evaluate((el, y) => el.scrollTo({ top: y }), top)
  await expect(body).toHaveJSProperty('scrollTop', top)
  const [frame, name] = await Promise.all([box(body), box(heading)])
  const clipped = frame.y - name.y
  expect(clipped).toBeGreaterThan(0)
  expect(clipped).toBeLessThan(height)
  await expect(pinned).toBeHidden()

  await page.keyboard.press('Enter')
  await expect(overview).toHaveAttribute('aria-selected', 'true')
  await expect(body).toHaveJSProperty('scrollTop', top)
  await expect(pinned).toBeVisible()
  await expect(pinned).toHaveText(title)
  await body.evaluate((el) => el.scrollTo({ top: 0 }))
  await expect(pinned).toBeHidden()
})

test('card and analytics previews cover their headers and cancel without splitting', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await page.goto(CARD)
  await expect(visibleCard(page)).toBeVisible()
  const tabs = page.locator('[data-workspace-tabs]')
  const zone = page.locator('[data-workspace-zone]')
  const preview = page.locator('[data-workspace-drop]')
  const check = async (tab: Locator) => {
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    const area = await box(zone)
    const source = await box(tab)
    await page.mouse.move(source.x + source.width / 3, source.y + source.height / 2)
    await page.mouse.down()
    for (const [edge, x, y] of [
      ['top', 0.5, 0.12],
      ['left', 0.1, 0.5],
    ] as const) {
      await page.mouse.move(area.x + area.width * x, area.y + area.height * y, { steps: 8 })
      await expect(preview).toHaveAttribute('data-workspace-drop', edge)
      const above = await preview.evaluate((node) => {
        if (!(node instanceof HTMLElement)) return false
        const rect = node.getBoundingClientRect()
        node.style.pointerEvents = 'auto'
        const hit = document.elementFromPoint(rect.x + 36, rect.y + 18)
        node.style.removeProperty('pointer-events')
        return hit === node
      })
      expect(above).toBe(true)
      await expect(preview).toHaveCSS(
        'border-top-left-radius',
        await page
          .locator('[data-workspace-panes]')
          .evaluate((node) => getComputedStyle(node).borderTopLeftRadius),
      )
    }
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(preview).toHaveCount(0)
    await expect(tabs).toHaveCount(1)
    await expect(tab).toBeFocused()
  }
  await check(tabs.getByRole('tab', { name: /MAIN-264/u }))
  await page.locator('.nav-item.module-analytics').click()
  await expect(page.locator('.period-bar:visible')).toBeVisible()
  await check(tabs.getByRole('tab', { name: /Analytics/u }))
})

test('the tab menu reveals on hover and keyboard focus and gives focus back on Escape', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(CARD)
  await expect(visibleCard(page)).toBeVisible()
  const tabs = page.locator('[data-workspace-tabs]')
  const menu = tabs.getByRole('button', { name: 'Arrange the selected tab' })
  const visible = () => menu.evaluate((node) => node.checkVisibility({ opacityProperty: true }))
  await page.mouse.move(0, 600)
  await expect.poll(visible).toBe(false)
  await tabs.hover()
  await expect.poll(visible).toBe(true)
  await page.mouse.move(0, 600)
  await expect.poll(visible).toBe(false)
  await tabs.getByRole('tab', { selected: true }).press('Tab')
  await expect(menu).toBeFocused()
  await expect.poll(visible).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
})
