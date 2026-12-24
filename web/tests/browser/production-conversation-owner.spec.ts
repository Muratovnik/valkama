import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { openFirstConversation } from './conversationReading.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { heldCard, heldSessions, openPlanFor, threeAgents } from './openSessionFixtures.ts'
import { openedLinks } from './openSessionPage.ts'
import { workItem } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { currentWorkspaceTab, viewButton } from './workspacePage.ts'

async function returnToBoard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await enableExecutionTab(page)
  await installBackend(page, {
    agents: threeAgents,
    card: heldCard,
    openPlan: openPlanFor,
    sessionNames: heldSessions(),
  })
  await transcriptFixture(page)
  await page.goto(boardRoute())
  const tile = page.locator(`li[data-reference="${workItem.reference}"]`)
  await expect(tile).toBeVisible()
  const board = page.url()
  await tile.click()
  await expect(page).not.toHaveURL(board)
  const reader = await openFirstConversation(page)
  const owner = page.locator('[data-workspace-panel]').filter({
    has: page.locator('[data-transcript-entry]'),
  })
  await expect(owner).toBeVisible()
  const open = reader.getByRole('button', { name: 'Open in VS Code', exact: true })
  await expect(open).toBeVisible()
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Open session' })
  const first = dialog.getByRole('button', { name: 'Open the project window in VS Code' })
  await expect(first).toBeFocused()
  expect(await openedLinks(page)).toEqual([])
  // The conversation and the card under it are a step each.
  await page.goBack()
  await expect(currentWorkspaceTab(page)).toHaveAccessibleName(new RegExp(workItem.reference, 'u'))
  await page.goBack()
  await expect(page).toHaveURL(board)
  await expect(viewButton(page)).toBeVisible()
  return { owner, dialog, first, open }
}

test('Back hides the session choices with the conversation on a narrow board', async ({ page }) => {
  const { owner, dialog } = await returnToBoard(page, 390)
  await expect(owner).toHaveAttribute('inert', '')
  await expect(owner).toBeHidden()
  await expect(dialog).toBeHidden()
  await page.keyboard.press('/')
  await expect(page.getByRole('combobox', { name: 'Filter work' })).toBeFocused()
  expect(await openedLinks(page)).toEqual([])
})

test('Back keeps the choices in the conversation still visible beside the board', async ({
  page,
}) => {
  const { owner, dialog, first, open } = await returnToBoard(page, 1440)
  await expect(owner).toHaveAttribute('data-workspace-side', 'right')
  await expect(owner).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(first).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(open).toBeFocused()
  expect(await openedLinks(page)).toEqual([])
})
