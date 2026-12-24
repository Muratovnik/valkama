/**
 * Where a session meets its work item, against the whole built app: an exact session link
 * opens the task it worked on, a session with none is attached by a person, and the card's
 * Memory offers what its provider can do.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { workspaceConversation } from './conversationReading.ts'
import { launchedSessionId } from './executionFixtures.ts'
import { globalScope, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

test('the memory section offers exactly what the provider says it can do', async ({ page }) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  await page.locator('.work-item-list .list-open').first().click()
  const drawer = visibleCard(page)
  await drawer.getByRole('tab', { name: /^Memory$/i }).click()

  await drawer.getByLabel(/Search knowledge/i).fill('ratchet')
  await drawer.getByRole('button', { name: /^Search$/i }).click()

  await expect(drawer.getByText('A ratchet only tightens.')).toBeVisible()
  const path = drawer.getByText('Searches C:/projects/sample/docs')
  await expect(path).toBeHidden()
  await drawer.getByRole('button', { name: 'Technical details' }).click()
  await expect(path).toBeVisible()
  const provider = drawer.getByText(/markdown-knowledge/u)
  await expect(provider).toBeVisible()
  await expect(provider).toContainText('memory.search')
  await expect(provider).not.toContainText('memory.write')
  await expect(drawer).toContainText('Store decision')
})

test('an old exact session link opens the task the session worked on', async ({ page }) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'sessions',
      scope: globalScope,
      entity: { kind: 'session', session_id: launchedSessionId, client_family: 'codex' },
    }),
  )
  const drawer = visibleCard(page)
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText(workItemRef.reference)
  await expect(page).toHaveURL(/modules\/planning/)
})

test('an unlinked exact session is attached by a person naming the item', async ({ page }) => {
  const { attachCommands } = await installBackend(page)
  const id = '99999999-8888-4777-8666-555555555555'
  await page.goto(
    serializePlatformRoute({
      module_id: 'sessions',
      scope: globalScope,
      entity: { kind: 'session', session_id: id, client_family: 'claude' },
    }),
  )
  const reader = workspaceConversation(page, 'Conversation')
  await expect(reader.getByRole('region', { name: 'Conversation' })).toBeVisible()
  await reader.getByRole('button', { name: 'Session details' }).click()
  const context = page.getByRole('dialog', { name: 'Session details', exact: true })
  await expect(context).toBeVisible()
  const field = context.getByRole('textbox', { name: 'Work item', exact: true })
  const confirm = context.getByRole('button', { name: 'Attach', exact: true })
  await field.fill('nonsense')
  await expect(confirm).toBeDisabled()
  await field.fill(workItemRef.reference.toLowerCase())
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect.poll(() => attachCommands.length).toBe(1)
  expect(attachCommands[0]).toEqual({ work_item: workItemRef.reference, session_id: id })
})
