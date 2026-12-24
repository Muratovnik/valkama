import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningSpaceEntity, planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { answersTap } from './commentListBackend.ts'
import { workspaceConversation } from './conversationReading.ts'
import { installDocuments } from './documentBackend.ts'
import { settledBox } from './editorPage.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { inSightClear } from './heldWrite.ts'
import { firstOnShow, openRequests, requestsSection } from './inboxPage.ts'
import { installInputRequestBackend } from './inputRequestBackend.ts'
import {
  heldCard,
  IN_VSCODE,
  openPlanFor,
  reviewNotes,
  threeAgents,
} from './openSessionFixtures.ts'
import { now, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

const hash = `f123a456${'a'.repeat(32)}`
const commit = {
  hash,
  repository: 'demo',
  display_name: 'Demo',
  subject: 'Count the imported rows',
  committed_at: now,
  session: '',
  agent: '',
  attached_by: 'server',
  label: '',
}

const questionsPanel = (page: Page) =>
  requestsSection(page).getByRole('tabpanel', { name: /^Answer/u })

async function openReader(page: Page, width: number) {
  await page.setViewportSize({ width, height: 840 })
  await enableExecutionTab(page)
  await installBackend(page, {
    agents: threeAgents,
    card: (read) => ({
      ...heldCard(read),
      description: `Discussed in ${IN_VSCODE}`,
      commits: [commit],
    }),
    openPlan: openPlanFor,
    sessionNames: [reviewNotes],
  })
  const { entry } = await installInputRequestBackend(page)
  entry.request.author_session = { client: 'claude', session_id: IN_VSCODE }
  entry.request.session_id = IN_VSCODE
  await installDocuments(page)
  await page.route('**/api/session?*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id')
    return route.fulfill({
      json: {
        kind: 'session',
        resolved: true,
        session: id,
        value: id,
        client_family: 'claude',
        work_item: workItemRef.reference,
        space_root: { resource_ref: planningSpaceEntity(spaceRef) },
      },
    })
  })
  await page.route('**/api/commit?*', (route) =>
    route.fulfill({ json: { base: '', files: ['src/demo.ts'], truncated: false } }),
  )
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: [
          ...Array.from({ length: 18 }, (_, index) => ({
            id: String(index),
            kind: 'user',
            text: `Question ${index}${' on the review of the proposed plan. '.repeat(5)}`,
          })),
          {
            id: 'links',
            kind: 'assistant',
            text: 'See docs/plan.md and docs/broken.md for f123a456. Ignore d9999999.',
          },
        ],
      },
    }),
  )
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  await firstOnShow(await openRequests(page))
  const questions = questionsPanel(page)
  await questions.getByRole('radio', { name: 'No', exact: true }).check()
  await questions.getByRole('button', { name: 'Conversation actions' }).click()
  await page.getByRole('menuitem', { name: 'Preview conversation' }).click()
  return page.getByRole('dialog', { name: 'Session transcript', exact: true })
}

for (const width of [390, 1280]) {
  test(`opening the preview in a tab preserves the answer and returns focus at ${width}px`, async ({
    page,
  }) => {
    const preview = await openReader(page, width)
    const address = page.url()
    const questions = questionsPanel(page)
    const workspace = workspaceConversation(page, 'Session transcript')
    const feed = workspace.getByRole('region', { name: 'Conversation', exact: true })
    await preview.getByRole('button', { name: 'Open conversation in a tab' }).click()
    await expect(questions).toBeHidden()
    await expect(preview).toBeHidden()
    await expect(feed).toBeFocused()
    await expect(page).toHaveURL(address)
    await workspace.getByRole('button', { name: 'Back to questions' }).click()
    await expect(questions.getByRole('radio', { name: 'No', exact: true })).toBeChecked()
    const author = questions.getByRole('button', { name: /Review notes/ })
    await author.click()
    await expect(feed).toBeFocused()
    await expect(questions).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(author).toBeFocused()
    await expect(questions.getByRole('radio', { name: 'No', exact: true })).toBeChecked()
  })
}

const edge = async (target: Locator, side: 'left' | 'right' | 'width' | 'top') =>
  target.evaluate((element, property) => element.getBoundingClientRect()[property], side)

test('a narrow reader keeps each header and linked tab target separate', async ({ page }) => {
  const panel = await openReader(page, 390)
  const link = panel.locator('[data-transcript-entry]').getByRole('button', { name: /f123a456/ })
  await expect(link).toBeVisible()
  await link.click()
  await expect(panel.getByText(commit.subject, { exact: true })).toBeVisible()
  const tools = panel.locator('.reader-tools > button')
  await expect(tools).toHaveCount(3)
  for (const tool of await tools.all())
    expect.soft(await answersTap(tool), (await tool.getAttribute('aria-label')) ?? '').toBe(true)
  await panel.getByRole('button', { name: 'Back to conversation' }).click()
  await expect(link).toBeFocused()
  const actions = panel.locator('.overlay-header-actions button:visible')
  await expect(actions.nth(1)).toBeVisible()
  for (const action of await actions.all())
    expect
      .soft(await answersTap(action), (await action.getAttribute('aria-label')) ?? '')
      .toBe(true)
})

test('a reader keeps its title and session visible when the command row wraps', async ({
  page,
}) => {
  const panel = await openReader(page, 320)
  const head = panel.locator('.overlay-header')
  const copy = head.locator('.session-copy')
  await expect(copy).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const context = head.locator('.overlay-header-context')
  const title = head.locator('.overlay-header-name')
  const close = head.locator('.overlay-header-close')
  const box = await settledBox(context)
  expect(await edge(copy, 'top')).toBeGreaterThan(box.y + box.height)
  for (const width of [320, 370, 380, 389, 390, 720, 1280]) {
    await page.setViewportSize({ width, height: 840 })
    for (const line of [title, context, head])
      expect(await line.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    expect(await edge(close, 'top')).toBeLessThan(await edge(title, 'top'))
    for (const action of await head.locator('button:visible').all()) {
      expect(await answersTap(action)).toBe(true)
      expect(await edge(action, 'width')).toBe(await edge(close, 'width'))
    }
  }
})

test('a pinned document stays open while a commit is inspected, dragged and resized', async ({
  page,
}, info) => {
  const panel = await openReader(page, 1280)
  const plan = panel.getByRole('link', { name: /docs\/plan\.md/ })
  const conversation = panel.getByRole('region', { name: 'Conversation', exact: true }).last()
  const commitLink = panel.getByRole('button', { name: /f123a456/ })
  await expect(commitLink).toBeVisible()
  await expect(panel.getByText('Ignore d9999999.', { exact: false })).toBeVisible()
  await expect(panel.getByRole('button', { name: /d9999999/ })).toHaveCount(0)
  await plan.click()
  const reading = panel.getByRole('region', { name: 'docs/plan.md' })
  const title = reading.getByRole('heading', { name: 'The migration plan', exact: true }).first()
  await expect(title).toBeVisible()
  const split = panel.getByRole('separator', { name: 'Linked pane width' })
  await expect(split).toBeInViewport()
  await expect
    .poll(async () => (await edge(reading, 'left')) - (await edge(conversation, 'right')))
    .toBeGreaterThan(0)
  const first = Number(await split.getAttribute('aria-valuenow'))
  expect(first).toBeGreaterThan(16)
  await expect.poll(async () => edge(reading, 'width')).toBe(first)
  await split.press('ArrowRight')
  await expect(split).toHaveAttribute('aria-valuenow', String(first - 16))
  await expect.poll(async () => edge(reading, 'width')).toBe(first - 16)
  await page.keyboard.press('F6')
  await expect(plan).toBeFocused()
  await page.keyboard.press('Shift+F6')
  await expect(reading.locator(':focus')).toHaveCount(1)
  await reading.getByRole('button', { name: 'Pin this tab' }).click()
  await commitLink.click()
  await expect(panel.getByText(commit.subject, { exact: true })).toBeInViewport()
  await expect(panel.getByText('src/demo.ts', { exact: true })).toBeInViewport()
  const grip = panel.getByRole('button', { name: 'Move pane to the left' })
  const handle = await settledBox(grip)
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(160, 120, { steps: 10 })
  await page.mouse.up()
  const other = panel.getByRole('button', { name: 'Move pane to the right' })
  await expect(other).toBeInViewport()
  expect(await edge(other, 'right')).toBeLessThan(await edge(conversation, 'left'))
  await other.press('Enter')
  await expect(grip).toBeInViewport()
  expect(await edge(grip, 'left')).toBeGreaterThan(await edge(conversation, 'right'))
  await page.screenshot(shot(info, 'linked-commit-1280.png'))
  await panel.getByRole('tab', { name: 'docs/plan.md', exact: true }).click()
  await expect(reading.getByRole('button', { name: 'Unpin this tab' })).toBeVisible()
  await expect(title).toBeVisible()
  await page.setViewportSize({ width: 390, height: 840 })
  await expect(split).toBeHidden()
  await expect(title).toBeInViewport()
  await panel.getByRole('button', { name: 'Back to conversation' }).click()
  await expect(plan).toBeFocused()
  await expect(title).toBeHidden()
  await panel.getByRole('button', { name: 'docs/plan.md', exact: true }).click()
  await expect(title).toBeInViewport()
  await expect(reading.getByRole('button', { name: 'Unpin this tab' })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 840 })
  await expect(split).toBeVisible()
  await expect(split).toHaveAttribute('aria-valuenow', String(first - 16))
  expect(await edge(reading, 'width')).toBe(first - 16)
  await reading.getByRole('button', { name: 'Close docs/plan.md' }).click()
  await expect(title).toBeHidden()
  await expect(panel.getByText(commit.subject, { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: /^Close .*f123a45/u }).click()
  await expect(commitLink).toBeFocused()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(panel).toBeHidden()
})

for (const width of [390, 720]) {
  test(`a failed linked read returns to the same conversation at ${width}px`, async ({
    page,
  }, info) => {
    const panel = await openReader(page, width)
    const address = page.url()
    const link = panel.getByRole('link', { name: /docs\/broken\.md/ })
    await expect(link).toBeInViewport()
    const before = await settledBox(link)
    await link.press('Enter')
    const error = panel.getByText('Could not read the document', { exact: true })
    await expect(error).toBeInViewport()
    const back = panel.getByRole('button', { name: 'Back to conversation' })
    await expect(back).toBeInViewport()
    expect(await edge(back, 'right')).toBeLessThanOrEqual(width)
    await page.screenshot(shot(info, `linked-failure-${width}.png`))
    await page.goBack()
    await expect(error).toBeHidden()
    await expect(link).toBeFocused()
    await expect(link).toBeInViewport()
    expect(Math.abs((await edge(link, 'top')) - before.y)).toBeLessThan(2)
    await expect(page).toHaveURL(address)
  })
}

test('return from a branch distinguishes questions from the parent on a phone', async ({
  page,
}, info) => {
  const preview = await openReader(page, 320)
  await transcriptFixture(page)
  await preview.getByRole('button', { name: 'Open conversation in a tab' }).click()
  const panel = workspaceConversation(page, 'Session transcript')
  await panel.getByRole('button', { name: /Read subagent transcript/u }).click()
  await expect(panel.getByText('Fictional child response')).toBeVisible()
  const parent = panel.getByRole('button', { name: 'Back to parent conversation' })
  const questions = panel.getByRole('button', { name: 'Back to questions' })
  await page.setViewportSize({ width: 320, height: 540 })
  await page.screenshot(shot(info, 'return-options.png'))
  expect(await inSightClear(parent)).toBe(true)
  expect(await inSightClear(questions)).toBe(true)
  await expect(questions).toHaveText('Questions')
  await questions.press('Enter')
  await expect(questionsPanel(page).getByRole('radio', { name: 'No', exact: true })).toBeChecked()
})
