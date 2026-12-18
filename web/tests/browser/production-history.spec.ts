import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { sixtyEvents } from './served/cardParts.ts'
import { test } from './test.ts'

async function openCard(page: Page) {
  await installBackend(page, { events: sixtyEvents() })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  return page.locator('.drawer')
}

async function choose(field: Locator, query: string, label: string) {
  await field.click()
  await field.fill(query)
  await expect(field.page().getByRole('option')).toHaveText([label])
  await field.press('Enter')
  await expect(field).toHaveValue(label)
}

test('History searches options independently of the records and clears each choice', async ({
  page,
}) => {
  const card = await openCard(page)
  await card.getByRole('tab', { name: 'History', exact: true }).click()
  const search = card.getByRole('textbox', { name: 'Search', exact: true })
  const author = card.getByRole('combobox', { name: 'Author', exact: true })
  const category = card.getByRole('combobox', { name: 'Record category' })
  const events = card.locator('[data-kind="event"]')
  await search.fill('agent-4')
  await expect(events).toHaveCount(11)
  await choose(author, '47', 'agent-47')
  await expect(events).toHaveCount(1)
  await expect(events).toContainText('agent-47')
  await choose(category, 'evidence', 'Attached evidence')
  await expect(card.getByText('No matching records')).toBeVisible()
  await choose(category, 'events', 'System events')
  await expect(events).toHaveCount(1)
  await choose(author, '48', 'agent-48')
  await expect(events).toContainText('agent-48')
  await choose(category, 'all', 'All records')
  await expect(events).toHaveCount(1)
  await choose(author, 'all', 'All authors')
  await expect(search).toHaveValue('agent-4')
  await expect(events).toHaveCount(11)
})

test('in a narrow card the History filters leave room for each other', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  const card = await openCard(page)
  await card.getByRole('tab', { name: 'История', exact: true }).click()
  const category = card.getByRole('combobox', { name: 'Категория записи' })
  const author = card.getByRole('combobox', { name: 'Автор', exact: true })
  await expect(author).toBeVisible()
  expect(await author.evaluate((node) => node.getBoundingClientRect().top)).toBeGreaterThan(
    await category.evaluate((node) => node.getBoundingClientRect().bottom),
  )
})
