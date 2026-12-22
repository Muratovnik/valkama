/**
 * What the Analytics page does not know, said where a person looks first (DESIGN.md § Analytics):
 * on the week's tile the account no source read, with its part of the agents' time, and under the
 * ring of a window's models the model with no price, with its tokens. Both stand whole on the first
 * screen at 1440 by 900 pixels in both languages, and neither where everything is known.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { messages } from '@/shared/i18n/index.ts'

import { value } from '../fixtures/analytics.ts'
import { quotaAt } from '../fixtures/quota.ts'
import { SPENT_WORLD, WORK_GROUP } from '../fixtures/quotaSpent.ts'
import { NOW, openPanel, pageAt, serve, serveQuota } from './analyticsPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'

const UNPRICED = {
  at: new Date(2026, 10, 11, 13),
  group: { ...WORK_GROUP, model: value('m-unpriced') },
  spend: { seconds: 60, tokens: 10, unpriced: 27_100_000 },
}

const SAID = {
  en: {
    note: '1 more account without data (99% of agent time)',
    model: /m-unpriced\s*27\.1M tokens without a price/u,
  },
  ru: {
    note: /^ещё 1\s+аккаунт без данных \(99\s%\sвремени агентов\)$/u,
    model: /m-unpriced\s*27,1\sмлн\sтокенов без цены/u,
  },
} as const

const weekNote = (page: Page) =>
  page.locator('.analytics-rail [data-section="quota_week"] [data-rail-note]')
const absent = (page: Page) => page.locator('.window-spend .donut-note[data-absent]')

/** Opens the breakdown of the first window of the week by model, on its ring. */
async function openModels(page: Page, lang: 'en' | 'ru') {
  const words = messages[lang].analytics.quota.spent
  await openPanel(page, pageAt({ by: 'quota_week' }))
  await page.locator('.quota-window[data-window="week"] [data-spend]').first().click()
  const spend = page.locator('.window-spend')
  await expect(spend).toHaveAttribute('data-state', 'spent')
  await spend.getByText(words.breakdowns.model, { exact: true }).click()
  await expect(spend.locator('.donut-sector')).toHaveCount(2)
}

for (const lang of ['en', 'ru'] as const) {
  test(`in ${lang} the unread account and the model with no price are both on the first screen`, async ({
    page,
  }) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), lang)
    await page.setViewportSize({ width: 1440, height: 900 })
    await serve(page, [...SPENT_WORLD, UNPRICED])
    await serveQuota(page, quotaAt(NOW))
    await page.goto(pageAt())
    await expect(weekNote(page)).toHaveText(SAID[lang].note)
    await expect(weekNote(page)).toBeInViewport({ ratio: 1 })
    await expectNoSilentClipping(page, `rail in ${lang}`, '.analytics-rail')

    await openModels(page, lang)
    await expect(absent(page)).toHaveCount(1)
    await expect(absent(page)).toHaveText(SAID[lang].model)
    await expect(absent(page)).toBeInViewport({ ratio: 1 })
    await expectNoSilentClipping(page, `ring in ${lang}`, '.window-spend')
  })
}

test('with every account read and every model priced neither line stands', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const quota = quotaAt(NOW)
  await serve(page, SPENT_WORLD)
  await serveQuota(page, {
    ...quota,
    accounts: quota.accounts.filter((account) => !account.no_source),
  })
  await openModels(page, 'en')
  await expect(page.locator('.analytics-rail [data-section="quota_week"]')).toContainText(
    '88% used',
  )
  await expect(weekNote(page)).toHaveCount(0)
  await expect(absent(page)).toHaveCount(0)
})
