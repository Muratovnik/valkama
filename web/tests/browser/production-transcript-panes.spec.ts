import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningSpaceEntity, planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { workspaceConversation } from './conversationReading.ts'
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
import { spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

const questionsPanel = (page: Page) =>
  requestsSection(page).getByRole('tabpanel', { name: /^Answer/u })

/** The name of the conversation that asked, in the question's own head. */
const authorOf = (questions: Locator) =>
  questions.locator('.request-card').getByRole('button', { name: 'Review notes' }).first()

/** The conversation that asked, opened from the question by its name; `prepare` serves its text. */
async function openReader(page: Page, width: number, prepare?: () => Promise<unknown>) {
  await page.setViewportSize({ width, height: 840 })
  await enableExecutionTab(page)
  await installBackend(page, {
    agents: threeAgents,
    card: heldCard,
    openPlan: openPlanFor,
    sessionNames: [reviewNotes],
  })
  const { entry } = await installInputRequestBackend(page)
  entry.request.author_session = { client: 'claude', session_id: IN_VSCODE }
  entry.request.session_id = IN_VSCODE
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
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: Array.from({ length: 18 }, (_, index) => ({
          id: String(index),
          kind: 'user',
          text: `Question ${index}${' on the review of the proposed plan. '.repeat(5)}`,
        })),
      },
    }),
  )
  await prepare?.()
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
  const address = page.url()
  await authorOf(questions).click()
  await expect(page, 'the question keeps its address').toHaveURL(address)
  return workspaceConversation(page, 'Conversation')
}

/** What the conversation is read in: it takes focus, so that the keys that scroll move it. */
const conversation = (page: Page) => page.locator('[data-conversation-feed]:visible')

for (const width of [390, 1280]) {
  test(`reading the conversation that asked preserves the answer and returns focus at ${width}px`, async ({
    page,
  }) => {
    const workspace = await openReader(page, width)
    const questions = questionsPanel(page)
    await expect(questions).toBeHidden()
    await expect(conversation(page)).toBeFocused()
    await workspace.getByRole('button', { name: 'Back to questions' }).click()
    await expect(questions.getByRole('radio', { name: 'No', exact: true })).toBeChecked()
    const author = authorOf(questions)
    await author.click()
    await expect(conversation(page)).toBeFocused()
    await expect(questions).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(author).toBeFocused()
    await expect(questions.getByRole('radio', { name: 'No', exact: true })).toBeChecked()
  })
}

test('the conversation of an agent keeps the way to the questions on a phone', async ({
  page,
}, info) => {
  const panel = await openReader(page, 320, () => transcriptFixture(page))
  await panel.getByRole('button', { name: /Open the agent’s conversation/u }).click()
  await expect(panel.getByText('Fictional child response')).toBeVisible()
  const close = panel.getByRole('button', { name: 'Close agents' })
  const questions = panel.getByRole('button', { name: 'Back to questions' })
  await page.setViewportSize({ width: 320, height: 540 })
  await page.screenshot(shot(info, 'return-options.png'))
  expect(await inSightClear(close)).toBe(true)
  expect(await inSightClear(questions)).toBe(true)
  await expect(questions).toHaveText('Questions')
  await questions.press('Enter')
  await expect(questionsPanel(page).getByRole('radio', { name: 'No', exact: true })).toBeChecked()
})
