import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { pageAt } from './analyticsPage.ts'
import { addressState, field, openSpace } from './filterPage.ts'
import { serveLive } from './liveDouble.ts'
import { DAYS } from './served/analyticsBar.ts'
import { test } from './test.ts'

function controls(page: Page) {
  const button = page.getByRole('button', { name: 'Filters', exact: true })
  const panel = page.getByRole('dialog', { name: 'Filters' })
  return { button, panel, apply: panel.getByRole('button', { name: 'Apply', exact: true }) }
}

test('outside the filter drawer a click saves pending work without reaching the board', async ({
  page,
}) => {
  await openSpace(page, { width: 1280, height: 768 })
  const { button, panel, apply } = controls(page)
  const pending = panel.getByRole('button', { name: 'Waiting for my answer', exact: true })
  const before = page.url()
  await button.click()
  await panel.getByRole('button', { name: 'How filters combine' }).click()
  await pending.click()
  await page.keyboard.press('Tab')
  await expect
    .poll(() => panel.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true)
  await page.locator('[data-overlay-scrim]').click({ position: { x: 50, y: 350 } })
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  expect(page.url()).toBe(before)
  await field(page).fill('MAIN')
  await field(page).press('Escape')
  await button.click()
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await apply.click()
  await expect.poll(() => addressState(page)).toMatchObject({ query: 'MAIN', asked: true })
})

test('analytics project choices survive Escape until Cancel or Apply', async ({ page }) => {
  await serveLive(page, DAYS)
  await page.goto(pageAt())
  const { button, panel, apply } = controls(page)
  const project = panel.getByRole('button', { name: 'Project', exact: true })
  const option = panel.getByRole('button', { name: /^alpha/u })
  await button.click()
  await project.click()
  await option.click()
  const before = page.url()
  await page.keyboard.press('Escape')
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  await button.click()
  await project.click()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(button).toBeFocused()
  await expect(button).not.toHaveAccessibleDescription('Unapplied filters')
  expect(page.url()).toBe(before)
  await button.click()
  await project.click()
  await expect(option).toHaveAttribute('aria-pressed', 'false')
  await option.click()
  await apply.click()
  await expect
    .poll(() => addressState(page))
    .toMatchObject({ filters: JSON.stringify({ project: ['alpha'] }) })
})

test('analytics keeps a draft in its section until the reader cancels it', async ({ page }) => {
  await serveLive(page, DAYS)
  await page.goto(pageAt())
  const { button, panel } = controls(page)
  const overview = page.locator('.analytics-rail [data-section="overview"]')
  const model = page.locator('.analytics-rail [data-section="model"]')
  const project = panel.getByRole('button', { name: 'Project', exact: true })
  const option = panel.getByRole('button', { name: /^alpha/u })
  await button.click()
  await project.click()
  await option.click()
  await page.keyboard.press('Escape')
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  await model.click()
  await expect(button).not.toHaveAccessibleDescription('Unapplied filters')
  await overview.click()
  await expect(button).toHaveAccessibleDescription('Unapplied filters')
  await button.click()
  await project.click()
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await model.click()
  await overview.click()
  await expect(button).not.toHaveAccessibleDescription('Unapplied filters')
})
