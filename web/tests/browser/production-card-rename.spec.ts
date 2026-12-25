import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const RENAMED = 'Reproduce the restore on a fresh checkout'
const OTHER_TITLE = 'The current name from another edit'

async function openRename(page: Page, width: number, newer = false) {
  await page.setViewportSize({ width, height: 900 })
  let title = workItem.title
  let revision = workItem.revision
  const sent: unknown[] = []
  await installBackend(page, { card: (card) => ({ ...card, title, revision }) })
  await page.route('**/api/planning/work-item/update', async (route) => {
    sent.push(route.request().postDataJSON())
    revision += 1
    if (newer) {
      title = OTHER_TITLE
      await route.fulfill({
        status: 409,
        json: { error: { code: 'revision_conflict', message: 'A newer revision exists' } },
      })
      return
    }
    const input = sent.at(-1) as { title: string }
    title = input.title
    await route.fulfill({ json: { ...workItem, title, revision } })
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const card = page.locator('.drawer')
  const trigger = card.getByRole('button', { name: 'Rename work item', exact: true })
  await trigger.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Rename work item' })
  return {
    card,
    dialog,
    trigger,
    sent,
    title: dialog.getByRole('textbox', { name: 'Title' }),
    save: dialog.getByRole('button', { name: 'Save', exact: true }),
  }
}

test('renaming from the card commits only its title at the revision originally read', async ({
  page,
}) => {
  const ui = await openRename(page, 390)
  await expect(ui.title).toHaveValue(workItem.title)
  await expect(ui.save).toBeDisabled()
  await ui.title.fill('   ')
  await expect(ui.save).toBeDisabled()
  await ui.title.fill(`  ${RENAMED}  `)
  await ui.title.press('Enter')
  await expect(ui.dialog).toHaveCount(0)
  expect(ui.sent).toEqual([
    {
      author: 'user',
      id: workItemRef.reference,
      title: RENAMED,
      expected_revision: workItem.revision,
    },
  ])
  await expect(ui.card.getByRole('heading', { name: RENAMED, exact: true })).toBeVisible()
  await expect(ui.trigger).toBeFocused()
})

test('a concurrent rename keeps the draft and prevents overwriting the newer title', async ({
  page,
}) => {
  const ui = await openRename(page, 1280, true)
  await ui.title.fill(RENAMED)
  await ui.save.click()
  await expect(ui.title).toHaveValue(RENAMED)
  await expect(ui.dialog).toContainText(OTHER_TITLE)
  await expect(ui.save).toBeDisabled()
  expect(ui.sent).toHaveLength(1)
})

test('Escape over a typed name asks before it goes, and over an untouched one leaves at once', async ({
  page,
}) => {
  const ui = await openRename(page, 1280)
  await expect(ui.title).toBeFocused()
  await ui.title.fill(RENAMED)
  await ui.title.press('Escape')
  const leaving = ui.dialog.locator('[data-part="leaving"]')
  await expect(leaving.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await expect(ui.save).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(leaving).toHaveCount(0)
  await expect(ui.title).toBeFocused()
  await expect(ui.title).toHaveValue(RENAMED)

  await ui.title.press('Escape')
  await leaving.getByRole('button', { name: 'Discard' }).press('Enter')
  await expect(ui.dialog).toHaveCount(0)
  await expect(ui.trigger).toBeFocused()
  await ui.trigger.press('Enter')
  await expect(ui.title).toHaveValue(workItem.title)
  await ui.title.press('Escape')
  await expect(ui.dialog).toHaveCount(0)
  expect(ui.sent).toEqual([])
})

test('a title longer than the field stands whole in it and stays one line of text', async ({
  page,
}) => {
  const ui = await openRename(page, 390)
  const height = () => ui.title.evaluate((node) => node.getBoundingClientRect().height)
  await ui.title.fill('Short')
  const oneRow = await height()
  await ui.title.fill(`${RENAMED}, with the export of every space and the settings of the owner`)
  expect(await height()).toBeGreaterThan(oneRow)
  expect(await ui.title.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0)
  await ui.title.fill('Copied over\n two lines')
  await expect(ui.title).toHaveValue('Copied over two lines')
})
