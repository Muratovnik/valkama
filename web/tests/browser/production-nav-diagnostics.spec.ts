/**
 * A remark of diagnostics nobody has looked at is said at Settings, on the rail and on the
 * button that stands for it on a phone, until diagnostics is opened; a different remark is said
 * again.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { doctorReport } from './doctorFixtures.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

const ANALYTICS = serializePlatformRoute({ module_id: 'analytics', scope: globalScope })
const WORDS = /^New remarks in diagnostics: \d+$/u
const settingsItem = (page: Page) => page.locator('.nav-item.module-settings')

/** The served report, each made later than the last, with one more remark when `later`. */
async function serveReport(page: Page) {
  const served = { asked: 0, later: false }
  await page.route('**/api/doctor', async (route) => {
    served.asked += 1
    const report = structuredClone(doctorReport)
    report.checked_at = new Date(
      Date.parse(doctorReport.checked_at) + served.asked * 1000,
    ).toISOString()
    if (served.later) {
      // The check that passed asks for attention now.
      report.levels[0].status = 'warn'
      report.levels[0].checks[0].status = 'warn'
      report.summary = { ...report.summary, ok: 0, warn: 2 }
    }
    await route.fulfill({ json: report })
  })
  return served
}

test('a new remark is said at Settings until diagnostics is opened', async ({ page }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 1280, height: 800 })
  await installBackend(page)
  const served = await serveReport(page)
  await page.goto(ANALYTICS)
  await expect(settingsItem(page)).toBeVisible()
  await expect(page.locator('.nav-item-signal')).toHaveCount(0)

  await page.clock.runFor(61_000)
  await expect(settingsItem(page).locator('.nav-item-signal')).toBeVisible()
  expect(served.asked).toBe(1)
  await expect(settingsItem(page)).toHaveAccessibleDescription(WORDS)
  await settingsItem(page).hover()
  await page.clock.runFor(1000)
  await expect(page.getByRole('tooltip')).toContainText('New remarks in diagnostics')

  await settingsItem(page).click()
  const tab = page
    .getByRole('tablist', { name: 'Settings section' })
    .getByRole('tab', { name: 'Diagnostics' })
  await expect(tab).toHaveAccessibleDescription(WORDS)
  await tab.click()
  await page.clock.runFor(2000)
  await expect(page.locator('.health-finding').first()).toBeVisible()
  await expect(page.locator('.nav-item-signal')).toHaveCount(0)
  await expect(tab).toHaveAccessibleDescription('')

  // Looked at, it stays quiet on the next visit; six hours on, only another remark is said.
  await page.goto(ANALYTICS)
  await expect(settingsItem(page)).toBeVisible()
  await expect(page.locator('.nav-item-signal')).toHaveCount(0)
  const asked = served.asked
  served.later = true
  await page.clock.fastForward('06:02:00')
  await expect.poll(() => served.asked).toBe(asked + 1)
  await expect(settingsItem(page)).toHaveAccessibleDescription('New remarks in diagnostics: 1')
})

test('on a phone the button that opens the sections says it', async ({ page }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await serveReport(page)
  await page.goto(ANALYTICS)
  const sections = page.locator('.nav-destinations')
  await expect(sections).toBeVisible()
  await expect(sections).toHaveAccessibleDescription('')
  await page.clock.runFor(61_000)
  // Its hint is its description: the button's name, then what the dot stands for.
  await expect(sections).toHaveAccessibleDescription('Sections New remarks in diagnostics: 2')
})
