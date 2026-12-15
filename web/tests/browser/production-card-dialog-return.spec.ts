/** Going back can hide a retained card while its form still owns the keyboard in the body. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import type { BackendOptions } from './backend.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { spaceScope } from './planningFixtures.ts'
import { closingSpace, CONDITIONS, conditionsGoal } from './served/closing.ts'
import { goalSpace, placedCard } from './served/dividing.ts'
import { test } from './test.ts'
import { cardTabClose, visibleCard } from './workspacePage.ts'

async function openItem(page: Page, options: BackendOptions = {}) {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page, options)
  const writes: string[] = []
  await page.route(
    /\/api\/(?:execution\/launch|planning\/work-items|planning\/work-item\/(?:defer|apply))$/u,
    (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      writes.push(route.request().url())
      return route.abort()
    },
  )
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  await page.locator('.work-item-list .list-open').first().click()
  const drawer = visibleCard(page)
  await expect(drawer.locator('.card-facts')).toBeVisible()
  return { drawer, writes }
}

async function leaveAndReturn(page: Page, dialog: Locator) {
  await page.goBack()
  await expect(visibleCard(page)).toBeHidden()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.overlay-host:visible')).toHaveCount(0)
  await expect(page.locator('.work-item-list .list-open').first()).toBeVisible()
  await page.goForward()
  await expect(visibleCard(page)).toBeVisible()
  await expect(dialog).toBeVisible()
}

test('a launch belongs to its card and keeps the instruction across Back and Forward', async ({
  page,
}) => {
  await enableExecutionTab(page)
  const { drawer, writes } = await openItem(page)
  await drawer.getByRole('tab', { name: 'Execution', exact: true }).click()
  await drawer.getByRole('button', { name: 'Start an attempt', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Start an attempt', exact: true })
  const task = dialog.getByRole('textbox', { name: 'Task', exact: true })
  const instruction = '- check the card\n  Keep the input unchanged.'
  await task.fill(instruction)
  await leaveAndReturn(page, dialog)
  await expect(task).toHaveValue(instruction)
  await expect(task).toBeFocused()
  // Closing the tab beneath a hidden form brings it back for an explicit choice.
  await page.goBack()
  await expect(dialog).toBeHidden()
  await cardTabClose(page).click()
  await expect(task).toHaveValue(instruction)
  await dialog.getByText('Cancel', { exact: true }).click()
  await expect(dialog).toBeHidden()
  await cardTabClose(page).click()
  await expect(cardTabClose(page)).toHaveCount(0)
  expect(writes).toEqual([])
})

test('a split returns with the same conditions and title', async ({ page }) => {
  const { drawer, writes } = await openItem(page, { space: goalSpace, card: placedCard })
  await drawer
    .locator('.drawer-frame-bar')
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page.getByRole('menuitem', { name: 'Split off a part…', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Split off a part' })
  const title = dialog.getByRole('textbox', { name: 'Title' })
  const step = dialog.getByRole('checkbox').first()
  await step.click()
  await title.fill('Alerts survive restarts')
  await leaveAndReturn(page, dialog)
  await expect(title).toHaveValue('Alerts survive restarts')
  await expect(step).toBeChecked()
  expect(writes).toEqual([])
})

test('a deferral stays off the list and keeps its reason', async ({ page }) => {
  const { drawer, writes } = await openItem(page, { space: closingSpace })
  await drawer.locator('.card-facts .card-state').first().click()
  await page.getByRole('option', { name: 'Later' }).click()
  const dialog = page.getByRole('dialog', { name: 'Put off' })
  const reason = dialog.getByLabel('Why it waits')
  await reason.fill('After release')
  await leaveAndReturn(page, dialog)
  await expect(reason).toHaveValue('After release')
  expect(writes).toEqual([])
})

test('confirming a goal stays with the goal and keeps the checked condition', async ({ page }) => {
  const { drawer, writes } = await openItem(page, { space: closingSpace, card: conditionsGoal })
  await drawer.locator('[data-closing="confirm"]').click()
  const dialog = page.getByRole('dialog', { name: 'Confirm close' })
  const step = dialog.getByRole('checkbox', { name: CONDITIONS[1].text })
  await step.click()
  await leaveAndReturn(page, dialog)
  await expect(step).toBeChecked()
  expect(writes).toEqual([])
})

test('the client popup does not outlive a hidden launch', async ({ page }) => {
  await enableExecutionTab(page)
  const { drawer, writes } = await openItem(page)
  await drawer.getByRole('tab', { name: 'Execution', exact: true }).click()
  await drawer.getByRole('button', { name: 'Start an attempt', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Start an attempt', exact: true })
  await dialog.getByRole('combobox', { name: 'Client', exact: true }).click()
  await expect(page.getByRole('option', { name: /codex/ })).toBeVisible()
  await page.goBack()
  await expect(visibleCard(page)).toBeHidden()
  await expect(page.getByRole('option', { name: /codex/ })).toBeHidden()
  await expect(page.locator('.work-item-list .list-open').first()).toBeEnabled()
  expect(writes).toEqual([])
})

test('the card actions menu also leaves with its card', async ({ page }) => {
  const { drawer, writes } = await openItem(page, { space: goalSpace, card: placedCard })
  await drawer
    .locator('.drawer-frame-bar')
    .getByRole('button', { name: 'More', exact: true })
    .click()
  const item = page.getByRole('menuitem', { name: 'Split off a part…', exact: true })
  await expect(item).toBeVisible()
  await page.goBack()
  await expect(visibleCard(page)).toBeHidden()
  await expect(item).toBeHidden()
  expect(writes).toEqual([])
})
