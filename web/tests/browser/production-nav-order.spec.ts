import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { centre } from './boardPage.ts'
import { installLiveStreams, unfoldConversations } from './liveWorkPage.ts'
import { globalScope, identity, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { serveTwoSpaces } from './twoSpaces.ts'
import { visibleCard } from './workspacePage.ts'

const settings = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const overview = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
const task = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const main = (page: Page) => page.locator('[data-nav-space="MAIN"]')
const next = (page: Page) => page.locator('[data-nav-space="NEXT"]')
const frame = liveFrame([
  liveSpace('MAIN', [], {
    sessions: ['First', 'Second', 'Third'].map((title, i) =>
      liveSession(identity(101 + i), { title }),
    ),
  }),
])

async function open(page: Page, route = settings) {
  await page.setViewportSize({ width: 1280, height: 720 })
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  async function publish() {
    await expect.poll(() => streams.open()).not.toHaveLength(0)
    await streams.live(frame)
    await expect(main(page).locator('[data-nav-session]')).toHaveCount(3)
  }
  await page.goto(route)
  await publish()
  await unfoldConversations(page, 'MAIN')
  return publish
}

async function startDrag(page: Page, from: Locator, to: Locator) {
  const start = await centre(from)
  const end = await centre(to)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
}

async function reset(page: Page, grip: Locator) {
  await grip.click()
  await page.getByRole('menuitem', { name: 'Restore default order' }).click()
  await expect(grip).toBeFocused()
}

test('drag crosses destinations, Escape cancels and a finger can reorder in the phone menu', async ({
  page,
}) => {
  await open(page)
  const source = button(page, 'Move Analytics')
  const target = button(page, 'Move Volumes')
  const below = () => precedes(target, source)
  const row = page.locator('[data-order-row]').filter({ has: source })
  const ghost = page.locator('[data-drag-ghost]')
  const before = await row.boundingBox()
  const visible = () =>
    source.evaluate((button) => button.checkVisibility({ opacityProperty: true }))
  await expect.poll(visible).toBe(false)
  await button(page, 'Analytics').hover()
  await expect.poll(visible).toBe(true)
  expect(await row.boundingBox()).toEqual(before)
  await startDrag(page, source, target)
  await expect(ghost).toContainText('Analytics')
  await expect(ghost).toHaveAttribute('aria-hidden', 'true')
  await expect(ghost).toHaveCSS('pointer-events', 'none')
  const copied = await ghost.boundingBox()
  expect(copied?.width).toBeCloseTo(before?.width ?? 0)
  const copy = await centre(ghost)
  const at = await centre(target)
  await page.mouse.move(at.x - 6, at.y - 7)
  const after = await centre(ghost)
  expect(after.y).toBeCloseTo(copy.y - 7)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await below()).toBe(false)
  await source.dragTo(target)
  await expect.poll(below).toBe(true)
  await expect(page).toHaveURL(settings)
  await page.reload()
  await expect(source).toBeVisible()
  await expect.poll(below).toBe(true)
  await reset(page, source)
  await expect.poll(below).toBe(false)
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Sections').click()
  await expect(target).toBeInViewport()
  await source.click({ trial: true })
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [await centre(source)],
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [await centre(target)],
  })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await session.detach()
  await expect.poll(below).toBe(true)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await reset(page, source)
  await expect.poll(below).toBe(false)
})

test('sections, spaces and recent conversations each keep and reset their own order', async ({
  page,
}) => {
  const publish = await open(page)
  await page.setViewportSize({ width: 1458, height: 1000 })
  const queue = button(page, 'Move Live queue')
  const spaces = button(page, 'Move Chats')
  const space = button(page, 'Space actions · MAIN')
  const chat = button(page, 'Move First')
  const chats = main(page).locator('[data-nav-session]')
  const groups = page.locator('[data-nav-space]')
  const above = () => precedes(queue, spaces)
  await expect(chats).toHaveText(['First', 'Second', 'Third'])
  await expect(groups.first()).toHaveAttribute('data-nav-space', 'MAIN')
  await chat.dragTo(next(page).getByRole('link'))
  await expect(chats).toHaveText(['First', 'Second', 'Third'])
  await chat.dragTo(button(page, 'Move Third'))
  await expect(chats).toHaveText(['Second', 'Third', 'First'])
  await space.dragTo(next(page).getByRole('link'))
  await expect(groups.first()).toHaveAttribute('data-nav-space', 'NEXT')
  await queue.dragTo(spaces)
  await expect.poll(above).toBe(false)
  await expect(page).toHaveURL(settings)
  await page.reload()
  await publish()
  await expect.poll(above).toBe(false)
  await expect(groups.first()).toHaveAttribute('data-nav-space', 'NEXT')
  await expect(chats).toHaveText(['Second', 'Third', 'First'])
  // The space the reader unfolded stands unfolded after the reload too, and a search starts from it.
  await expect(chats.first()).toBeVisible()
  await button(page, 'Find a conversation').click()
  const search = page.getByRole('searchbox', { name: 'Find a conversation' })
  await search.fill('third')
  await expect(chats).toHaveText(['Third'])
  await search.press('Escape')
  await expect(chats).toHaveText(['Second', 'Third', 'First'])
  await search.press('Escape')
  await reset(page, queue)
  await expect.poll(above).toBe(true)
  await reset(page, space)
  await expect(groups.first()).toHaveAttribute('data-nav-space', 'MAIN')
  await reset(page, chat)
  await expect(chats).toHaveText(['First', 'Second', 'Third'])
})

test('the heading folds the conversations, and a space opens its board from its name', async ({
  page,
}) => {
  await open(page, task)
  await expect(visibleCard(page)).toBeVisible()
  await expect(next(page).getByRole('button', { name: /Conversations in/ })).toHaveCount(0)
  const chats = button(page, 'Chats')
  await expect(chats).toHaveAccessibleDescription('Hide spaces and conversations')
  await chats.press('Enter')
  await expect(main(page)).toBeHidden()
  await expect(visibleCard(page)).toBeVisible()
  await expect(chats).toHaveAccessibleDescription('Show spaces and conversations')
  await chats.press('Enter')
  await next(page).getByRole('link').click()
  await expect(page).toHaveURL(/\/NEXT(?:\?|$)/u)
  await page.getByRole('navigation').getByRole('button', { name: 'Spaces', exact: true }).click()
  await expect(page).toHaveURL(overview)
})

async function precedes(first: Locator, second: Locator) {
  const [a, b] = await Promise.all([centre(first), centre(second)])
  return a.y < b.y
}

test('a task can open a recent conversation without switching boards', async ({ page }) => {
  await open(page, task)
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: [{ id: 'one', kind: 'user', text: 'Which files do we need?' }],
      },
    }),
  )
  await expect(visibleCard(page)).toBeVisible()
  const recent = main(page).getByRole('button', { name: /Conversations in/ })
  const chat = main(page).getByRole('button', { name: 'Second', exact: true })
  await recent.press('Space')
  await expect(chat).toBeHidden()
  await expect(visibleCard(page)).toBeVisible()
  await recent.press('Space')
  await chat.press('Enter')
  await expect(page.getByText('Which files do we need?')).toBeVisible()
  await expect(chat).toHaveAttribute('aria-current', 'page')
})
