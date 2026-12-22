import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningSpaceEntity, planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { boardRoute, cell, drag, shot } from './boardPage.ts'
import { conversations, openFirstConversation } from './conversationReading.ts'
import { installDocuments } from './documentBackend.ts'
import { box } from './editorPage.ts'
import { installLiveStreams, unfoldConversations } from './liveWorkPage.ts'
import { openCard } from './openSessionPage.ts'
import { blockedWorkItem, identity, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { planningReadFor } from './planningReadFixture.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { firstSpace, serveTwoSpaces } from './twoSpaces.ts'
import { paneCommand, visibleCard } from './workspacePage.ts'

const title = 'Check the import plan'
const session = 'ac848f44-7286-429c-8dca-3a93aa4b34eb'
const strip = (page: Page) => page.getByRole('tablist', { name: 'Open tabs' })
const filter = (page: Page) => page.getByRole('combobox', { name: 'Filter work' })

async function start(page: Page, previous = 0) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: [
          ...Array.from({ length: previous }, (_, index) => ({
            id: `entry-${String(index)}`,
            kind: 'user',
            text: `Previous message ${String(index)}`,
          })),
          { id: 'one', kind: 'user', text: 'Which fields should we import?' },
          {
            id: 'two',
            kind: 'assistant',
            text: 'Start with the item and description. See docs/plan.md.',
          },
        ],
      },
    }),
  )
  await page.goto(firstSpace())
  await expect(filter(page)).toBeVisible()
  await streams.live(
    liveFrame([liveSpace(spaceRef.space_key, [], { sessions: [liveSession(session, { title })] })]),
  )
  await unfoldConversations(page, spaceRef.space_key)
  return page.locator(`[data-nav-session="${session}"]`)
}

test('a session keeps its distinguishing digits and its close button as the strip narrows', async ({
  page,
}) => {
  const setup = conversations[0]
  await openCard(page, { ...setup, width: 390 })
  await transcriptFixture(page)
  await openFirstConversation(page, setup)
  const tabs = page.locator('[data-workspace-tabs]')
  const reader = strip(page).getByRole('tab', { name: /6f1c2a8e…0001/u })
  const close = tabs.getByRole('button', { name: /6f1c2a8e…0001/u })
  const ending = reader.getByText('…0001', { exact: true })
  for (const width of [390, 320, 360, 340]) {
    await page.setViewportSize({ width, height: 810 })
    await expect(reader).toBeInViewport({ ratio: 0.99 })
    await expect(close).toBeInViewport({ ratio: 0.99 })
    await expect
      .poll(() => ending.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1)
  }
  await close.click()
  await expect(reader).toHaveCount(0)
})

test('spaces, conversation and a filtered board share one resizable workspace', async ({
  page,
}, info) => {
  const conversation = await start(page)
  const chat = page.getByText('Which fields should we import?')
  const board = strip(page).getByRole('tab', { name: /MAIN/ })
  const reader = strip(page).getByRole('tab', { name: title })
  const main = page.locator('[data-nav-space="MAIN"]')
  const fold = main.getByRole('button', { name: /Conversations in/ })
  await expect(conversation).toBeVisible()
  await fold.click()
  await expect(conversation).toBeHidden()
  await expect(board).toHaveAttribute('aria-selected', 'true')
  await fold.click()
  await filter(page).fill(workItemRef.reference)
  const live = page
    .locator('.nav-row')
    .filter({ hasText: title })
    .getByRole('button', { name: /Read transcript/u })
  await live.click()
  await expect(chat).toBeVisible()
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  await conversation.click()
  await live.click()
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  await expect(strip(page).getByRole('tab')).toHaveCount(2)
  await board.click()
  await expect(filter(page)).toHaveValue(workItemRef.reference)
  await page.getByRole('button', { name: 'Arrange the selected tab' }).click()
  await page.getByRole('menuitem', { name: `Show ${title} on the right` }).click()
  await expect(chat).toBeVisible()
  const edge = page.getByRole('separator', { name: /Left pane width/ })
  await expect(edge).toBeVisible()
  const initial = Number(await edge.getAttribute('aria-valuenow'))
  await edge.press('ArrowRight')
  await expect(edge).toHaveAttribute('aria-valuenow', String(initial + 16))
  const scope = page.getByRole('button', { name: 'Space and project' })
  const selectors = page.locator('[data-scope-choice="space"]')
  await expect(scope).toBeVisible()
  await expect(selectors).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Work', level: 1, exact: true })).toBeHidden()
  await page.screenshot(shot(info, 'board-and-conversation.png'))
  await scope.click()
  const choices = page.getByRole('dialog', { name: 'Space and project' })
  await expect(choices.locator('[data-scope-choice="space"]')).toContainText('MAIN')
  await expect(choices.getByRole('button', { name: /Configure space/ })).toBeVisible()
  await choices.getByRole('combobox').click()
  const second = page.getByRole('option', { name: /NEXT/ })
  await expect(second).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(second).toBeHidden()
  await expect(choices).toBeVisible()
  await page.screenshot(shot(info, 'board-scope.png'))
  await page.keyboard.press('Escape')
  await expect(scope).toBeFocused()
  await scope.click()
  await choices.getByRole('button', { name: /Configure space/ }).click()
  const settings = page.getByRole('dialog', { name: /Space (?:.+ \(MAIN\)|MAIN)$/u })
  await expect(settings).toBeVisible()
  await expect(choices).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(scope).toBeFocused()
  await expect(filter(page)).toHaveValue(workItemRef.reference)
  await paneCommand(page, 'Swap panes')
  await expect(board).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-workspace-side="left"]')).toContainText(
    'Which fields should we import?',
  )
  await reader.click()
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(chat).toBeVisible()
  await expect(edge).toBeHidden()
  await expect(reader).toBeInViewport({ ratio: 0.99 })
  await expect(page.getByRole('button', { name: `Close ${title}` })).toBeInViewport({ ratio: 0.99 })
  await page.screenshot(shot(info, 'phone-conversation.png'))
  const cut = await box(board)
  const row = await box(page.locator('[data-workspace-tabs] [data-choice-strip]'))
  expect(cut.x).toBeLessThan(row.x)
  expect(cut.x + cut.width).toBeGreaterThan(row.x + 12)
  const closeBoard = page.getByRole('button', { name: 'Close Work MAIN', exact: true })
  await expect(closeBoard).toBeHidden()
  // Hit the remnant where the close button used to outlive the label.
  await page.mouse.click(row.x + 12, cut.y + cut.height / 2)
  await expect(board).toHaveAttribute('aria-selected', 'true')
  await expect(closeBoard).toBeInViewport({ ratio: 0.99 })
  await expect(reader).toBeVisible()
  await expect(scope).toBeInViewport()
  await expect(selectors).toBeHidden()
  await scope.click()
  await expect(selectors).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(scope).toBeFocused()
  await expect(filter(page)).toHaveValue(workItemRef.reference)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(edge).toBeVisible()
  await paneCommand(page, 'Show one pane')
  await expect(chat).toBeHidden()
  await reader.click()
  await page.getByRole('button', { name: `Close ${title}` }).click()
  await expect(reader).toHaveCount(0)
  await expect(filter(page)).toHaveValue(workItemRef.reference)
})

test('space names switch between open boards without losing the first board', async ({ page }) => {
  await start(page)
  await filter(page).fill(workItemRef.reference)
  await page.locator('[data-nav-space="NEXT"]').getByRole('link').click()
  await expect(strip(page).getByRole('tab', { name: /NEXT/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.locator('[data-nav-space="MAIN"]').getByRole('link').click()
  await expect(filter(page)).toHaveValue(workItemRef.reference)
  await expect(strip(page).getByRole('tab')).toHaveCount(2)
})

test('closing a background board leaves the reader open and its own close returns to work', async ({
  page,
}) => {
  const conversation = await start(page)
  await conversation.click()
  const reader = strip(page).getByRole('tab', { name: title })
  const board = strip(page).getByRole('tab', { name: /Work.*MAIN/ })
  await expect(board).toBeVisible()
  await page.getByRole('button', { name: 'Close Work MAIN', exact: true }).click()
  await expect(board).toHaveCount(0)
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  await expect(reader).toBeFocused()
  await page.getByRole('button', { name: `Close ${title}` }).click()
  await expect(board).toHaveAttribute('aria-selected', 'true')
  await expect(board).toBeFocused()
  await expect(filter(page)).toBeVisible()
})

test('following a related task preserves the source draft and leaves no self-referencing Back', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const card = visibleCard(page)
  const draft = card.locator('.discussion-form').getByRole('textbox')
  await draft.fill('Check this after reading')
  const link = card.locator(`[data-open-reference="${blockedWorkItem.reference}"]`).first()
  await link.click()
  await expect(card.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  await expect(page.locator('.confirm-strip')).toHaveCount(0)
  await expect(card.locator('.head-back')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect(card.locator('.head-back')).toHaveCount(0)
  await expect(link).toBeFocused()
  await expect(draft).toHaveValue('Check this after reading')
  await page.keyboard.press('Escape')
  await expect(card.locator('.confirm-strip')).toContainText('Unsaved changes will be lost')
})

test('switching tasks keeps a draft until its own tab is closed', async ({ page }) => {
  await start(page)
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const draft = page.locator('.discussion-form').getByRole('textbox')
  await draft.fill('Review the imported rows')
  await strip(page).getByRole('tab', { name: /Work/ }).click()
  await expect(filter(page)).toBeVisible()
  await strip(page)
    .getByRole('tab', { name: /MAIN-264/ })
    .click()
  await expect(draft).toHaveValue('Review the imported rows')
  const close = page.getByRole('button', { name: 'Close MAIN-264' })
  await strip(page).getByRole('tab', { name: /Work/ }).click()
  await expect(filter(page)).toBeVisible()
  await close.click()
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(draft).toHaveValue('Review the imported rows')
  await close.click()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(filter(page)).toBeVisible()
  await expect(strip(page).getByRole('tab')).toHaveCount(1)
})

async function addReviewColumn(page: Page) {
  await page.route('**/api/planning?*', async (request) => {
    const { body, status } = planningReadFor(new URL(request.request().url()).searchParams)
    if ('work_items' in body) {
      const flow = body.workflow
      if (flow) {
        const review = {
          state_id: identity(903),
          key: 'review',
          name: 'Review',
          category: 'review',
          position: 3,
          is_terminal: false,
        }
        Object.assign(body, {
          workflow: {
            ...flow,
            states: [...flow.states, review],
            transitions: [...flow.transitions, { from: identity(901), to: review.state_id }],
          },
        })
      }
    }
    await request.fulfill({ status, json: body })
  })
}

test('a board move requiring input reaches the new card tab exactly once', async ({ page }) => {
  await page.setViewportSize({ width: 1640, height: 900 })
  await installBackend(page)
  await addReviewColumn(page)
  await page.goto(boardRoute())
  const board = page.locator('.work-item-board')
  const from = board.locator('li[data-reference="MAIN-264"]')
  await expect(from).toBeVisible()
  await drag(page, { from, to: cell(board, 'review'), where: 'bottom' })
  const prompt = page.locator('.state-move-prompt').getByRole('textbox')
  await expect(prompt).toBeVisible()
  await prompt.fill('Check the import')
  await strip(page).getByRole('tab', { name: /Work/ }).click()
  await strip(page)
    .getByRole('tab', { name: /MAIN-264/ })
    .click()
  await expect(prompt).toHaveValue('Check the import')
})

async function failFirstLookup(page: Page) {
  await installDocuments(page)
  let lookups = 0
  await page.route('**/api/session?*', (route) => {
    lookups += 1
    if (lookups === 1) return route.fulfill({ status: 503 })
    return route.fulfill({
      json: {
        kind: 'session',
        resolved: true,
        session,
        value: session,
        client_family: 'claude',
        work_item: workItemRef.reference,
        space_root: { resource_ref: planningSpaceEntity(spaceRef) },
      },
    })
  })
  return () => lookups
}

test('returning to a visible reader restores failed links without losing its place', async ({
  page,
}, info) => {
  const conversation = await start(page, 36)
  const lookups = await failFirstLookup(page)
  await conversation.click()
  const feed = page.locator('.transcript-feed')
  await expect(feed.getByText('Previous message 10', { exact: true })).toBeAttached()
  await expect.poll(lookups).toBe(1)
  const link = feed.getByRole('link', { name: /docs\/plan\.md/ })
  await expect(link).toHaveCount(0)
  await page.getByRole('button', { name: 'Arrange the selected tab' }).click()
  await page.getByRole('menuitem', { name: /Show Work .* on the right/ }).click()
  await expect(filter(page)).toBeVisible()
  await page.screenshot(shot(info, 'unresolved-link.png'))
  await feed.evaluate((node) => node.scrollTo({ top: 320 }))
  await expect.poll(() => feed.evaluate((node) => node.scrollTop)).toBe(320)
  await strip(page).getByRole('tab', { name: /MAIN/ }).click()
  await expect(feed).toBeVisible()
  await conversation.click()
  await expect(link).toBeAttached()
  await expect(filter(page)).toBeVisible()
  await expect(strip(page).getByRole('tab')).toHaveCount(2)
  await expect.poll(() => feed.evaluate((node) => node.scrollTop)).toBe(320)
  await feed.focus()
  await page.keyboard.press('F6')
  await expect(page.locator('[data-workspace-panel]:focus-within .work-item-board')).toBeVisible()
  await page.keyboard.press('Shift+F6')
  await expect(feed).toBeFocused()
  await expect.poll(() => feed.evaluate((node) => node.scrollTop)).toBe(320)
  expect(lookups()).toBe(2)
})

test('a document from a conversation stays available alongside the board and reports', async ({
  page,
}) => {
  const conversation = await start(page)
  await failFirstLookup(page)
  const failed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/session' && response.status() === 503,
  )
  await conversation.click()
  await failed
  const link = page.getByRole('link', { name: /docs\/plan\.md/ })
  await expect(page.getByText('Which fields should we import?')).toBeVisible()
  await expect(link).toHaveCount(0)
  await strip(page).getByRole('tab', { name: /MAIN/ }).click()
  await conversation.click()
  await expect(strip(page).getByRole('tab')).toHaveCount(2)
  await link.click()
  const plan = strip(page).getByRole('tab', { name: /docs\/plan\.md/ })
  await expect(plan).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('The migration plan', { exact: true }).first()).toBeVisible()
  await page.locator('.nav-item.module-analytics').click()
  await expect(strip(page).getByRole('tab', { name: /Analytics/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await plan.click()
  await expect(page.getByText('The migration plan', { exact: true }).first()).toBeVisible()
  await expect(strip(page).getByRole('tab')).toHaveCount(4)
})
