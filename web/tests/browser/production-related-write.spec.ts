/** A saved task and its link have separate receipts. Only the missing effect may be retried. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { deferred } from '../fixtures/workItem.ts'
import { openCard } from './editorPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'
import { cardTabClose } from './workspacePage.ts'

async function openNewTask(page: Page) {
  const { backend, drawer } = await openCard(page)
  const saved = {
    ...backend.item,
    work_item_id: '00000000-0000-4000-8000-000000000777',
    reference: 'MAIN-777',
    title: 'Related milestone',
  }
  await drawer.getByRole('tab', { name: 'Relations', exact: true }).click()
  await drawer.getByRole('button', { name: 'Add link', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Related task', exact: true })
  await dialog.getByRole('combobox', { name: 'Task', exact: true }).click()
  await page.getByRole('option', { name: 'New task', exact: true }).click()
  const title = dialog.getByRole('textbox', { name: 'Task title', exact: true })
  return { backend, dialog, drawer, saved, title }
}

test('the draft keeps the new task, relation and direction across dismissal', async ({ page }) => {
  const { dialog, drawer, title } = await openNewTask(page)
  const relation = dialog.getByRole('combobox', { name: 'Relation', exact: true })
  const direction = dialog.getByRole('combobox', { name: 'Direction', exact: true })
  await relation.click()
  await page.getByRole('option', { name: 'Blocks', exact: true }).click()
  await direction.click()
  await page.getByRole('option', { name: 'To this task', exact: true }).click()
  await title.fill('Schedule a rehearsal')
  for (const dismiss of [
    () => page.keyboard.press('Escape'),
    () =>
      page
        .locator('[data-overlay-scrim]')
        .last()
        .click({ position: { x: 4, y: 4 } }),
  ]) {
    await dismiss()
    await expect(dialog).toBeHidden()
    await drawer.getByRole('button', { name: 'Add link', exact: true }).click()
    await expect(title).toHaveValue('Schedule a rehearsal')
    await expect(relation).toContainText('Blocks')
    await expect(direction).toContainText('To this task')
  }
})

test('finding a saved task writes nothing, and a failed link retries only the link at 390px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { backend, dialog, drawer, saved, title } = await openNewTask(page)
  const tasks: Record<string, unknown>[] = []
  const links: Record<string, unknown>[] = []
  await page.route('**/api/planning/work-items', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    tasks.push(body)
    return tasks.length === 1 ? route.abort('connectionclosed') : route.fulfill({ json: saved })
  })
  await page.route('**/api/planning/work-item/link', (route) => {
    links.push(route.request().postDataJSON() as Record<string, unknown>)
    if (links.length === 1)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'revision_conflict', message: 'Review the link.' } },
      })
    if (links.length === 2) return route.fulfill({ json: {} })
    return route.fulfill({
      json: {
        from: backend.item.reference,
        to: saved.reference,
        kind: 'relates-to',
        removed: false,
      },
    })
  })
  // A reader can check the card before continuing the interrupted submission.
  async function revisit() {
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toBeHidden()
    await drawer.getByRole('tab', { name: 'Overview', exact: true }).click()
    await cardTabClose(page).click()
    await expect(drawer).toContainText(tasks.length === 1 ? 'may already exist' : 'will stay saved')
    await expect(
      page.getByRole('button', { name: 'Keep drafts in this tab and leave' }),
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await drawer.getByRole('tab', { name: 'Relations', exact: true }).click()
    await drawer.getByRole('button', { name: 'Add link', exact: true }).click()
    await expect(dialog).toBeVisible()
  }
  await title.fill(saved.title)
  await dialog.getByRole('button', { name: 'Create and link' }).click()
  await expect(title).toHaveValue(saved.title)
  await expect(title).toBeDisabled()
  await expectNoSilentClipping(page, 'related task awaiting a submission check')
  await revisit()
  await expect(title).toHaveValue(saved.title)
  await dialog.getByRole('button', { name: 'Check submission' }).click()
  await expect(dialog).toContainText('Task MAIN-777 already exists')
  expect(tasks).toEqual([
    expect.objectContaining({ title: saved.title, intent_id: expect.any(String) }),
    { author: 'user', check_intent: tasks[0] },
  ])
  expect(links).toHaveLength(0)
  await dialog.getByRole('button', { name: 'Link', exact: true }).click()
  await expect(dialog).toContainText('The server refused the link')
  await expect(dialog).toContainText('The task changed. Reopen it before trying again.')
  await revisit()
  const retry = dialog.getByRole('button', { name: 'Retry link', exact: true })
  await retry.click()
  await expect(dialog).toContainText('The link is unconfirmed')
  await revisit()
  await expectNoSilentClipping(page, 'related task with an unconfirmed link')
  await retry.click()
  await expect(dialog).toBeHidden()
  const link = {
    author: 'user',
    id: backend.item.work_item_id,
    other: saved.work_item_id,
    kind: 'relates-to',
  }
  expect(links).toEqual([link, link, link])
  expect(tasks).toHaveLength(2)
  await cardTabClose(page).click()
  await expect(drawer).toBeHidden()
})

test('Back hides a pending related task on a single pane and defers its link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { backend, dialog, drawer, saved, title } = await openNewTask(page)
  const hold = deferred<void>()
  let created = 0
  let linked = 0
  await page.route('**/api/planning/work-items', async (route) => {
    created++
    await hold.promise
    await route.fulfill({ json: saved })
  })
  await page.route('**/api/planning/work-item/link', (route) => {
    linked++
    return route.fulfill({
      json: {
        from: backend.item.reference,
        to: saved.reference,
        kind: 'relates-to',
        removed: false,
      },
    })
  })
  await title.fill(saved.title)
  const response = page.waitForResponse('**/api/planning/work-items')
  try {
    await dialog.getByRole('button', { name: 'Create and link' }).click()
    await expect.poll(() => created).toBe(1)
    await page.goBack()
    await expect(drawer).toBeHidden()
    await expect(dialog).toBeHidden()
  } finally {
    hold.resolve()
  }
  await response
  await page.goForward()
  await drawer.getByRole('button', { name: 'Add link', exact: true }).click()
  await expect(dialog).toContainText('Task MAIN-777 already exists')
  expect(linked).toBe(0)
  await dialog.getByRole('button', { name: 'Link', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(created).toBe(1)
  expect(linked).toBe(1)
})
