import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openPanel, openReport, pageAt, serve } from './analyticsPage.ts'
import { WORLD } from './served/analyticsActions.ts'
import { test } from './test.ts'

const path = (page: Page) => page.url().slice(new URL(page.url()).origin.length)

const at = (state: Record<string, string>) => pageAt({ ...state, open: 'section' })

test.describe('Chart summary touch', () => {
  test.use({ hasTouch: true })

  for (const width of [320, 390])
    test(`the chart summary and the marks act separately at ${width}px`, async ({ page }) => {
      await serve(page, WORLD)
      const report = at({ by: 'model' })
      const analytics = await openReport(page, width, report)
      const multiples = analytics.locator('.spending-multiples')
      const multipleSummary = multiples.getByRole('button', { name: 'Chart summary' })
      await multipleSummary.tap()
      const multipleBody = multiples.locator('.chart-touch-summary-body')
      await multipleBody.getByRole('combobox', { name: 'Period' }).tap()
      await page.getByRole('option', { name: /10 Tue/u }).tap()
      await expect(multipleBody).toContainText('model-a')
      await expect(multipleBody).toContainText('2 h')
      await expect.poll(() => path(page)).toBe(report)
      await multipleSummary.tap()

      const days = analytics.locator('.spending-days')
      await days.getByRole('radio', { name: 'Chart', exact: true }).tap()

      const summary = days.getByRole('button', { name: 'Chart summary' })
      await summary.tap()
      await expect(summary).toHaveAttribute('aria-expanded', 'true')
      const body = days.locator('.chart-touch-summary-body')
      await expect(body.locator('.tooltip-body')).toBeVisible()
      await expect.poll(() => path(page)).toBe(report)
      await body.getByRole('combobox', { name: 'Period' }).tap()
      await page.getByRole('option', { name: /Tuesday, November 10/u }).tap()
      await expect(body.locator('.tooltip-body-head')).toContainText('Tuesday, November 10')
      await expect(body).toContainText('model-a')
      expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
      await expect.poll(() => path(page)).toBe(report)
      await summary.tap()
      await expect(summary).toHaveAttribute('aria-expanded', 'false')

      const tuesday = days.locator('.period-slot').nth(1)
      await tuesday.locator('.period-segment').first().tap()
      const details = at({ by: 'model', detail: '{"by":"model","value":"model-a"}' })
      await expect.poll(() => path(page)).toBe(details)
      await page.goBack()
      await expect.poll(() => path(page)).toBe(report)
      await expect(summary).toHaveAttribute('aria-expanded', 'false')

      await tuesday.locator('.period-column').tap({ position: { x: 5, y: 2 } })
      const day = at({
        period: 'custom',
        from: '2026-11-10',
        to: '2026-11-10',
        by: 'work_item',
      })
      await expect.poll(() => path(page)).toBe(day)
      await page.goBack()
      await expect.poll(() => path(page)).toBe(report)
      await expect(summary).toHaveAttribute('aria-expanded', 'false')
    })

  for (const width of [320, 390])
    test(`the quota line opens a reading summary at ${width}px`, async ({ page }) => {
      await serve(page)
      await page.setViewportSize({ width, height: 1000 })
      const analytics = await openPanel(page, at({ by: 'quota_five_hour' }))
      const line = analytics.locator('.quota-panel .step-line').first()
      await expect(line.locator('[data-reading]').first()).toBeVisible()
      const address = path(page)
      const toggle = line.getByRole('button', { name: 'Chart summary' })
      await toggle.tap()
      const summary = line.locator('.chart-touch-summary-body')
      await expect(summary.locator('.tooltip-body')).toBeVisible()
      await summary.getByRole('combobox', { name: 'Moment' }).tap()
      await page.getByRole('option').first().tap()
      await expect(summary.locator('.tooltip-body-head')).toContainText('%')
      expect(await summary.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
      await expect.poll(() => path(page)).toBe(address)
      await toggle.tap()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })
})
