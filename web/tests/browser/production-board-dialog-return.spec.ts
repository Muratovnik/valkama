/**
 * A command window travels with its board. History may put that board away,
 * leave a work item using it, or bring a new draft back into view.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { finderRow } from './finderRows.ts'
import { globalScope, spaceRef, workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const work = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
const label = 'review-890'
const title = 'Вернуться к выпуску · MAIN-264'
const dialogForTask = (page: Page) => page.getByRole('dialog', { name: 'New task', exact: true })
const taskName = (page: Page) =>
  dialogForTask(page).getByRole('textbox', { name: 'Title', exact: true })

async function board(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await installBackend(page)
  const writes: string[] = []
  for (const endpoint of ['work-items', 'work-item/reviewed-field']) {
    await page.route(`**/api/planning/${endpoint}`, async (route) => {
      writes.push(route.request().url())
      await route.fulfill({
        status: 409,
        json: { error: { code: 'revision_conflict', message: 'no submission expected' } },
      })
    })
  }
  await page.goto(work)
  const start = page.locator('.portfolio-space [data-part="open-space"]')
  await expect(start).toHaveCount(1)
  const before = page.url()
  await start.click()
  const tiles = page.locator('.work-item-board')
  await expect(tiles).toBeVisible()
  await expect(page).not.toHaveURL(before)
  const after = page.url()
  const owner = page.locator('[data-workspace-panel]').filter({ has: tiles })
  return { before, after, owner, tiles, writes }
}

type Visit = Awaited<ReturnType<typeof board>>

async function backToPortfolio(page: Page, path: Visit, dialog: Locator) {
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(path.before)
  await expect(path.owner).toHaveAttribute('inert', '')
  await expect(path.tiles).toBeHidden()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.overlay-host:visible')).toHaveCount(0)
  await expect(page.locator('.portfolio-space [data-part="open-space"]')).toBeVisible()
  expect(path.writes).toEqual([])
}

async function leaveAndReturn(page: Page, path: Visit, dialog: Locator) {
  await backToPortfolio(page, path, dialog)
  await page.goForward()
  await expect(page).toHaveURL(path.after)
  await expect(path.tiles).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect
    .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true)
}

test('Back takes the retained board composer off the screen and Forward returns the draft', async ({
  page,
}) => {
  const path = await board(page, 390)
  await page.getByRole('button', { name: 'New task', exact: true }).first().click()
  const dialog = dialogForTask(page)
  const field = taskName(page)
  await field.fill(title)
  const description = dialog.getByRole('textbox', { name: 'Description', exact: true })
  await description.fill('line one\nследующая строка')
  await leaveAndReturn(page, path, dialog)
  await expect(field).toHaveValue(title)
  await expect(description).toHaveValue('line one\nследующая строка')
  await expect(description).toBeFocused()
  // Closing the retained board first brings its form back for an explicit decision.
  await backToPortfolio(page, path, dialog)
  const close = page.getByRole('button', { name: 'Close Work MAIN', exact: true })
  await close.click()
  await expect(dialog).toBeVisible()
  await expect(field).toHaveValue(title)
  await expect(description).toHaveValue('line one\nследующая строка')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await close.click()
  await expect(path.owner).toHaveCount(0)
  expect(path.writes).toEqual([])
})

test('Back takes the retained bulk edit off the screen and Forward returns the selection', async ({
  page,
}) => {
  const path = await board(page, 1440)
  const start = page.getByRole('button', { name: 'Bulk edit tasks…', exact: true })
  await start.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Bulk edit tasks', exact: true })
  const pick = path.tiles.getByRole('checkbox', { name: /Select MAIN-265 /u })
  const actions = page.getByRole('region', { name: 'Bulk edit tasks', exact: true })
  await pick.check()
  await expect(actions.getByRole('status')).toContainText('Selected: 1')
  const act = actions.getByRole('button', { name: 'Choose action (1)' })
  await act.press('Enter')
  const field = dialog.getByRole('combobox', { name: 'Add labels', exact: true })
  await field.fill(label)
  await leaveAndReturn(page, path, dialog)
  await expect(dialog.getByRole('button', { name: `Remove label ${label}` })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Preview (1)', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Edit selection' }).click()
  await expect(dialog).toBeHidden()
  await expect(pick).toBeChecked()
  await expect(act).toBeFocused()
  expect(path.writes).toEqual([])
  await page.keyboard.press('Escape')
  await expect(actions).toBeHidden()
  await expect(pick).toHaveCount(0)
  await expect(start).toBeFocused()
})

async function choose(page: Page, query: string) {
  await page.keyboard.press('Control+k')
  const finder = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
  const search = finder.getByRole('combobox')
  await search.fill(query)
  await expect(finder.getByRole('option')).toHaveCount(1)
  await expect(finder.getByRole('option')).toBeEnabled()
  await search.press('Enter')
  await expect(finder).toBeHidden()
}

test('New from the finder above the selected card still opens the composer of its hidden board', async ({
  page,
}) => {
  const path = await board(page, 390)
  await page.locator('[data-reference="MAIN-264"] .tile-open').click()
  const card = visibleCard(page)
  await expect(card.locator('.head-reference')).toHaveText('MAIN-264')
  await expect(path.owner).toHaveAttribute('inert', '')
  await expect(path.tiles).toBeHidden()
  const comment = card.locator('.discussion-form').getByRole('textbox')
  await comment.fill('existing unsent comment')
  await choose(page, '>create')
  await expect(dialogForTask(page)).toBeVisible()
  await taskName(page).fill(title)
  await expect(taskName(page)).toHaveValue(title)
  await page.keyboard.press('Escape')
  await expect(dialogForTask(page)).toBeHidden()
  await expect(comment).toHaveValue('existing unsent comment')
  await expect(comment).toBeFocused()
  await expect(card.locator('.head-reference')).toHaveText('MAIN-264')
  expect(path.writes).toEqual([])
})

test('Finding a card on the same board leaves a previous task draft on its own tab', async ({
  page,
}) => {
  const path = await board(page, 390)
  await page.getByRole('button', { name: 'New task', exact: true }).first().click()
  await taskName(page).fill(title)
  await backToPortfolio(page, path, dialogForTask(page))

  const { reference } = workItem
  const hit = finderRow({ reference, title: workItem.title, writable: true }, 1)
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: reference,
        limit: 50,
        has_more: false,
        next_cursor: null,
        items: [{ ...hit, item: { ...hit.item, work_item_id: workItem.work_item_id } }],
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
      },
    }),
  )
  await choose(page, reference)
  const card = visibleCard(page)
  await expect(card.locator('.head-reference')).toHaveText(reference)
  await expect(path.tiles).toBeHidden()
  await expect(path.owner).toHaveAttribute('inert', '')
  await expect(dialogForTask(page)).toBeHidden()
  await expect(page.locator('.overlay-host:visible')).toHaveCount(0)
  const comment = card.locator('.discussion-form').getByRole('textbox')
  await comment.fill('continue on the chosen card')
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  await tabs.getByRole('tab', { name: /Work.*MAIN/ }).click()
  await expect(path.tiles).toBeVisible()
  await expect(dialogForTask(page)).toBeVisible()
  await expect(taskName(page)).toHaveValue(title)
  expect(path.writes).toEqual([])
})
