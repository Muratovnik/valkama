/**
 * The week's tile represents the window that runs out before reset, ahead of a more spent
 * window that lasts. The account and measured share stand on the tile, while its bar's hint
 * and the account panel say the forecast through the afternoon of 13 November.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { Quota } from '@/shared/api/analyticsApi.ts'

import { nightName, quotaAt, share } from '../fixtures/quota.ts'
import { present } from '../support/present.ts'
import { NOW, pageAt, record, serve, serveQuota } from './analyticsPage.ts'
import { hint } from './hintFramesPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** The four accounts, «Work»'s week at 72 % that lasts, the unnamed account's at 6 % that runs out. */
function atRisk(): Quota {
  const quota = quotaAt(NOW)
  const moment = NOW.getTime()
  const [work, night] = quota.accounts
  if (!work || !night) throw new Error('«Work» first, the unnamed account second')
  const window = (shape: Parameters<typeof share>[2]) => share(moment, quota.utc_offset, shape)
  const weekOf = (windows: typeof work.windows) =>
    windows.findIndex((one) => one.kind === 'week' && one.model === null)
  work.windows[weekOf(work.windows)] = window({
    kind: 'week',
    left: 12 * HOUR,
    source: 'poll',
    readings: [
      [2 * HOUR, 70],
      [2 * MINUTE, 72],
    ],
    forecast: { low_percent: 78, high_percent: 81 },
  })
  night.windows[weekOf(night.windows)] = window({
    kind: 'week',
    left: 96 * HOUR,
    source: 'statusline',
    readings: [
      [HOUR, 2],
      [3 * MINUTE, 6],
    ],
    forecast: { low_percent: 194, high_percent: 210 },
  })
  return quota
}

const SAID = {
  en: {
    account: 'Account',
    chart: 'Chart',
    used: /^6\s?% used$/u,
    bar: 'Forecast · Limit runs out before the reset, by the afternoon of Nov 13',
  },
  ru: {
    account: 'Аккаунт',
    chart: 'График',
    used: /^Расход 6\s?%$/u,
    bar: 'Прогноз · Лимит закончится до сброса, примерно к середине дня 13 нояб.',
  },
} as const

/** The week's entry on the rail, once its figures have come and its font is laid out. */
async function weekEntry(page: Page) {
  const entry = page.locator('.analytics-rail [data-section="quota_week"]')
  await expect(entry).toContainText('7e6d5c4b')
  await page.evaluate(() => document.fonts.ready)
  return entry
}

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`at ${width}px in ${lang} the week's tile names the window that runs out before its reset, not the most spent`, async ({
      page,
    }, info) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), lang)
      await serve(page)
      await page.setViewportSize({ width, height: 1000 })
      // The same page with the four accounts as they are, its week's tile saying its state.
      await page.goto(pageAt())
      const first = await weekEntry(page)
      const before = present(await first.boundingBox(), 'the entry before')

      await serveQuota(page, atRisk())
      await page.reload()
      const said = SAID[lang]
      const entry = await weekEntry(page)
      const account = entry.locator('[data-rail-account="true"]')
      const used = entry.getByText(said.used)
      await expect(account).toHaveText(`${said.account} ${nightName(lang)}`)
      await expect(used).toBeVisible()
      const meter = entry.locator('[data-mark="track"]')
      await expect(meter).toHaveAttribute('data-used', '6')
      const label = await meter.getAttribute('aria-label')
      expect(label, 'the bar explains the forecast for this account').toContain(said.bar)
      await meter.hover()
      await expect(hint(page)).toContainText(said.bar)
      await page.mouse.move(0, 0)
      await expect(hint(page)).toHaveCount(0)

      const box = present(await entry.boundingBox(), 'the week’s entry')
      const name = present(await account.boundingBox(), 'the account')
      const spent = present(await used.boundingBox(), 'the share spent')
      await record(info, `risk-tile-${lang}-${width}`, { box, before, name, spent, label })
      expect(Math.abs(box.width - before.width), 'the rail as wide as before').toBeLessThan(1)
      expect(Math.abs(box.height - before.height), 'the tile keeps its height').toBeLessThan(1)
      expect(spent.y, 'the share under the account').toBeGreaterThanOrEqual(name.y + name.height)
      expect(spent.y - name.y - name.height, 'the share follows the name').toBeLessThanOrEqual(4)
      expect(name.x, 'the account starts inside the entry').toBeGreaterThanOrEqual(box.x)
      expect(spent.x + spent.width, 'the share ends inside the entry').toBeLessThanOrEqual(
        box.x + box.width,
      )
      await expectNoSilentClipping(page, `rail at ${width}px in ${lang}`, '.analytics-rail')

      await entry.click()
      const panel = page.locator('.quota-panel')
      await panel.getByRole('radio', { name: said.chart }).check()
      const details = panel.locator('[data-account^="7e6d5c4b"]')
      await expect(details.locator('[data-fact="forecast"]')).toHaveText(said.bar)
    })
