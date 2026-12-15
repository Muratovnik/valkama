/** A late create belongs to its board even when the reader is already back at the portfolio. */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { heldWrites } from './heldWrite.ts'
import { globalScope, workItem } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

test('creating in the background leaves the portfolio and its focus alone at 390px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const write = await heldWrites(page, '/api/planning/work-items', (route) =>
    route.fulfill({ json: workItem }),
  )
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  const start = page.locator('.portfolio-space [data-part="open-space"]')
  await expect(start).toBeVisible()
  const portfolio = page.url()
  await start.click()
  const board = page.locator('.work-item-board')
  await expect(board).toBeVisible()
  await page.getByRole('button', { name: 'New work item', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New work', exact: true })
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill(workItem.title)
  await dialog.getByRole('button', { name: 'Create work item', exact: true }).click()
  try {
    await expect.poll(() => write.sent.length).toBe(1)
    await page.goBack()
    await expect(page).toHaveURL(portfolio)
    await expect(dialog).toBeHidden()
    await expect(start).toBeVisible()
    await start.focus()
  } finally {
    write.release()
  }
  // Wait for the owner to consume the response and unmount the retained form.
  await expect(page.locator('.overlay-host')).toHaveCount(0)
  expect(page.url()).toBe(portfolio)
  await expect(page.locator('.notice-message')).toHaveText(`Created ${workItem.reference}.`)
  await expect(start).toBeFocused()
  await expect(visibleCard(page)).toBeHidden()
  await page.goForward()
  await expect(board).toBeVisible()
  await expect(
    board.getByRole('button', { name: `${workItem.reference} ${workItem.title}` }),
  ).toBeVisible()
  expect(write.sent).toHaveLength(1)
})
