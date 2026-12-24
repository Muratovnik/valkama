import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { planningReadModel, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { spaceReadOf } from './planningReadFixture.ts'
import { identity, ITEMS, spaceFramesRead } from './served/graphSpaceFrames.ts'
import { spaceModelWith } from './servedAnswers.ts'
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
  const goal = items[0]
  const acceptance = { basis: 'owner', at: '2026-03-01T10:00:00Z' }
  items.push(
    {
      ...goal,
      work_item_id: identity(2000),
      number: 2000,
      reference: 'MAIN-2000',
      acceptance: null,
      container_state: null,
      state: {
        state_id: identity(900),
        is_terminal: false,
        key: 'backlog',
        category: 'triage',
        name: 'Backlog',
      },
    },
    {
      ...goal,
      work_item_id: identity(2001),
      number: 2001,
      reference: 'MAIN-2001',
      kind: 'stage',
      parent_id: identity(2000),
    },
  )
  await installBackend(page, {
    card: (card) => ({ ...card, acceptance, parent, parent_id: parentId, revision }),
  })
  let whole = 0
  await page.route(/\/api\/planning(?:\/space(?:\/parents)?)?\?/u, (route) => {
    const url = route.request().url()
    whole += Number(new URL(url).pathname === '/api/planning')
    const row = { ...planningReadModel.work_items[0], parent_id: parentId, revision }
    const space = spaceModelWith(spaceFramesRead([...items, row]))
    return route.fulfill({ json: spaceReadOf(url, space) })
  })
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
  const card = page.locator('.drawer')
  const trigger = card.getByRole('button', { name: 'More', exact: true })
  await trigger.press('Enter')
  await page.getByRole('menuitem', { name: 'Move to goal or stage', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Move to goal or stage' })
  return {
    dialog,
    /** How many times the space was read with all its items. */
    whole: () => whole,
    trigger,
    sent,
    destination: dialog.getByRole('combobox', { name: 'New goal or stage' }),
    move: dialog.getByRole('button', { name: 'Move', exact: true }),
  }
}

for (const width of [320, 390]) {
  test(`moves a task to a nested stage from a card at ${width} px`, async ({ page }) => {
    const ui = await openMove(page, width)
    await expect(ui.move).toBeDisabled()
    await ui.destination.fill(PARENT)
    await expect(page.getByRole('option', { name: /^MAIN-1002 /u })).toBeVisible()
    // The board under the card read the space once; the choice of a parent needs its goals alone.
    expect(ui.whole()).toBe(1)
    await expect(page.getByRole('option', { name: /^MAIN-1001 /u })).toHaveCount(0)
    for (const excluded of ['MAIN-1006', 'MAIN-2000', 'MAIN-2001', 'ALPHA-42']) {
      await ui.destination.fill(excluded)
      await expect(page.getByText('No matching goal or stage')).toBeVisible()
    }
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
    await expect(ui.trigger).toBeFocused()
    await expect(page.locator('[data-fact="parent"]').getByRole('link')).toHaveText(DESTINATION)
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
  await ui.destination.press('Escape')
  await expect(ui.trigger).toBeFocused()
  await expect(page.locator('[data-fact="parent"]').getByRole('link')).toHaveText(PARENT)
  expect(ui.sent).toHaveLength(1)
})
