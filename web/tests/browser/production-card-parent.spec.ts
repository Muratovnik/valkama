import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { identity, ITEMS, spaceFramesRead } from './served/graphSpaceFrames.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const DESTINATION = 'MAIN-1005'
const PARENT = 'MAIN-1001'

async function openMove(page: Page, width: number, newer = false) {
  await page.setViewportSize({ width, height: 900 })
  let revision = workItem.revision
  let parent = PARENT
  let parentId = identity(1001)
  const sent: unknown[] = []
  const items = ITEMS.map((item) => ({ ...item, planning_space_id: workItem.planning_space_id }))
  await installBackend(page, {
    card: (card) => ({ ...card, parent, parent_id: parentId, revision }),
  })
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, spaceFramesRead(items))),
  )
  await page.route('**/api/planning/work-item/update', async (route) => {
    sent.push(route.request().postDataJSON())
    revision += 1
    if (newer) {
      await route.fulfill({
        status: 409,
        json: { error: { code: 'revision_conflict', message: 'A newer revision exists' } },
      })
      return
    }
    parent = DESTINATION
    parentId = identity(1005)
    await route.fulfill({ json: { ...workItem, parent_id: parentId, revision } })
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const more = page.locator('.drawer').getByRole('button', { name: 'More', exact: true })
  await more.click()
  await page.getByRole('menuitem', { name: 'Move to goal or stage…', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Move to goal or stage' })
  return {
    dialog,
    more,
    sent,
    destination: dialog.getByRole('combobox', { name: 'New goal or stage' }),
    move: dialog.getByRole('button', { name: 'Move', exact: true }),
  }
}

for (const width of [320, 390]) {
  test(`moves a task to a nested stage from a card at ${width} px`, async ({ page }) => {
    const ui = await openMove(page, width)
    await expect(ui.move).toBeDisabled()
    await ui.destination.fill('ALPHA-42')
    await expect(page.getByText('No matching goal or stage')).toBeVisible()
    await ui.destination.fill(DESTINATION)
    const stage = page.getByRole('option', { name: 'MAIN-1005 · Stage 1005' })
    await expect(stage).toContainText('MAIN-1001 › MAIN-1002 › MAIN-1003 › MAIN-1004')
    await stage.click()
    await ui.move.click()
    await expect(ui.dialog).toHaveCount(0)
    expect(ui.sent).toEqual([
      {
        author: 'user',
        id: workItemRef.reference,
        parent: DESTINATION,
        expected_revision: workItem.revision,
      },
    ])
    await expect(ui.more).toBeFocused()
  })
}

test('keeps the selected stage after a newer revision refuses the move', async ({ page }) => {
  const ui = await openMove(page, 1280, true)
  await ui.destination.fill(DESTINATION)
  await page.getByRole('option', { name: 'MAIN-1005 · Stage 1005' }).click()
  await ui.move.click()
  await expect(ui.dialog).toContainText('This card changed.')
  await expect(ui.destination).toHaveValue(/MAIN-1005/u)
  await expect(ui.move).toBeDisabled()
  expect(ui.sent).toHaveLength(1)
})
