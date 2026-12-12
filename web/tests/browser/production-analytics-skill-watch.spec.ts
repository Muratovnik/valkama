import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { contextAnswer, noContext } from '../fixtures/contextSection.ts'
import { openPanel, pageScroll, record, serve } from './analyticsPage.ts'
import { ADDRESS, LOCALES, panelOf, serveContext, speak, words } from './contextPanel.ts'
import { test } from './test.ts'

const TAIL = `zz-pack:proof-${'long-skill-name-'.repeat(10)}end`
const WINDOW_ONLY = 'zz-pack:window-only'
const LISTED_WINDOW = 'zz-pack:listed-window'
const UNKNOWN_LOAD_COUNT = 'zz-pack:unknown-count'
const WIDTHS = [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
] as const

function manySkills() {
  const answer = contextAnswer()
  const [sample] = answer.usage.listing
  const [window] = answer.usage.skill_windows
  const load = answer.usage.rows.find((row) => row.group.context_source.subject === 'release-notes')
  if (!sample || !window || !load) throw new Error('The made-up context needs all three measures')
  const extra = Array.from({ length: 14 }, (_, index) => `extra-tool-${index}`)
  for (const [index, share] of [0.4822, 0.3208, 0.1614].entries()) {
    const row = answer.usage.listing[index]
    if (row) row.share = share
  }
  for (const skill of [...extra, TAIL, LISTED_WINDOW, UNKNOWN_LOAD_COUNT]) {
    answer.usage.listing.push({
      ...sample,
      skill,
      share: 0.0021,
      tokens: { ...sample.tokens, input: 1, cached_read: 0, cache_write_5m: 0 },
      estimated_api_cost_usd: 0.003,
      unpriced_tokens: skill === TAIL ? 1 : 0,
    })
  }
  for (const skill of [WINDOW_ONLY, LISTED_WINDOW])
    answer.usage.skill_windows.push({ ...window, skill })
  answer.usage.rows.push({
    ...load,
    calls: null,
    group: {
      context_source: {
        ...load.group.context_source,
        id: `skill/${UNKNOWN_LOAD_COUNT}`,
        subject: UNKNOWN_LOAD_COUNT,
      },
    },
  })
  return answer
}

for (const locale of LOCALES) {
  const subCent = locale === 'ru' ? '< 0,01 $' : '< $0.01'
  for (const viewport of WIDTHS) {
    test(`${locale} skill watch at ${viewport.width}×${viewport.height}`, async ({
      page,
    }, info) => {
      await speak(page, locale)
      await serve(page)
      await serveContext(page, manySkills())
      await page.setViewportSize(viewport)
      await openPanel(page, ADDRESS)
      const said = words(locale).watch
      const panel = panelOf(page)
      const disclosure = panel.getByRole('button', { name: said.title, exact: true })
      const search = panel.getByRole('searchbox', { name: said.search })
      const results = panel.getByRole('list', { name: said.results })
      const rows = results.getByRole('listitem')
      const listing = rows.locator('[data-figure="listing"]')
      const load = rows.locator('[data-figure="load"]')
      const window = rows.locator('[data-figure="window"]')
      const partialPrice = said.partialCost.replace('{cost}', subCent)
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
      await expect(search).toHaveCount(0)
      await disclosure.press('Enter')
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
      await disclosure.press('Tab')
      await expect(search).toBeFocused()
      await expect(rows).toHaveCount(12)
      await expect(results.getByText(TAIL, { exact: true })).toHaveCount(0)
      await expect(panel.getByText(said.partial)).toBeVisible()
      await panel.getByRole('button', { name: said.more }).press('Enter')
      await expect(rows).toHaveCount(21)
      await expect(rows.nth(12).getByRole('button')).toBeFocused()
      await expect(results.getByText(TAIL, { exact: true })).toBeVisible()

      await search.fill('release-notes')
      await expect(rows).toHaveCount(1)
      await expect(rows.getByText(said.listing, { exact: true })).toBeVisible()
      await expect(rows.getByText(said.load, { exact: true })).toBeVisible()
      await expect(rows.getByText(said.window, { exact: true })).toBeVisible()
      await expect(listing).toContainText(/^48\s*% · 230\s/u)
      await expect(listing).toContainText(subCent)
      await expect(listing).not.toContainText(partialPrice)
      await expect(load).toContainText(/1 · .*240/u)
      await expect(window).toContainText(/^3 · /u)
      const filter = panel.getByRole('button', { name: said.onlyUnloaded })
      await filter.press('Space')
      await expect(filter).toHaveAttribute('aria-pressed', 'true')
      await expect(rows).toHaveCount(0)
      await expect(panel.getByText(said.noMatches)).toBeVisible()

      await search.fill('zz-pack:')
      await expect(rows).toHaveCount(1)
      await expect(rows.getByText(TAIL, { exact: true })).toBeVisible()

      await search.fill('ZZ-PACK:PROOF')
      await expect(rows).toHaveCount(1)
      await expect(results.getByText(TAIL, { exact: true })).toBeVisible()
      await expect(rows.getByText(said.unobserved, { exact: true })).toHaveCount(2)
      await expect(listing).toContainText(partialPrice)
      await expect(listing).toContainText(locale === 'ru' ? '1 токен ·' : '1 token ·')
      const pin = results.getByRole('button', { name: said.pin, exact: false })
      await pin.press('Enter')
      const unpin = results.getByRole('button', { name: said.unpin, exact: false })
      await expect(unpin).toBeFocused()
      await expect(unpin).toHaveAccessibleName(said.unpinName.replace('{name}', TAIL))

      await page.evaluate(() => document.fonts.ready)
      const measured = {
        pageOverflow: await pageScroll(page),
        resultsOverflow: await results.evaluate((list) => list.scrollWidth - list.clientWidth),
      }
      await record(info, `skill-watch-${locale}-${viewport.width}`, measured)
      expect(measured.pageOverflow).toBe(0)
      expect(measured.resultsOverflow).toBe(0)
      await info.attach(`skill-watch-${locale}-${viewport.width}.png`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.reload()
      await disclosure.click()
      await expect(unpin).toBeVisible()
      await expect(unpin).toHaveAccessibleName(said.unpinName.replace('{name}', TAIL))
      await search.fill('zz-pack:')
      await expect(rows).toHaveCount(4)
      await expect(rows.getByText(LISTED_WINDOW, { exact: true })).toBeVisible()
      await expect(rows.getByText(UNKNOWN_LOAD_COUNT, { exact: true })).toBeVisible()
      await search.fill(WINDOW_ONLY)
      await expect(rows).toHaveCount(1)
      await expect(rows.getByText(said.unobserved, { exact: true })).toHaveCount(2)
      await expect(rows).toContainText(/3 · /u)
    })
  }
}

test('refresh and period transitions keep pins available without carrying metrics to the next view', async ({
  page,
}) => {
  await speak(page, 'en')
  await serve(page)
  const answer = await serveContext(page, 'hold')
  await openPanel(page, ADDRESS)
  const said = words('en').watch
  const panel = panelOf(page)
  await panel.getByRole('button', { name: said.title }).click()
  await expect(panel.getByText(said.loading)).toBeVisible()
  const refresh = page.locator('.analytics-refresh')
  answer(contextAnswer())
  await refresh.click()
  const pin = panel.getByRole('button', { name: 'Pin release-notes', exact: true })
  await pin.click()
  const unpin = panel.getByRole('button', { name: 'Unpin release-notes', exact: true })
  const pinnedWindow = panel
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: 'Unpin release-notes', exact: true }) })
    .locator('[data-figure="window"]')
  await expect(unpin).toBeVisible()
  await expect(pinnedWindow).toContainText(/^3 · /u)

  answer('hold')
  await refresh.click()
  await expect(panel.getByText(said.refreshing)).toBeVisible()
  await expect(pinnedWindow).toContainText(/^3 · /u)
  answer('failed')
  await refresh.click()
  await expect(panel.getByText(said.stale)).toBeVisible()
  await expect(pinnedWindow).toContainText(/^3 · /u)

  answer('hold')
  await page.getByRole('radio', { name: 'Today', exact: true }).click()
  await expect(panel.getByText(said.loading)).toBeVisible()
  await expect(unpin).toBeVisible()
  await expect(pinnedWindow).toHaveCount(0)
  const filter = panel.getByRole('button', { name: said.onlyUnloaded })
  await filter.click()
  await expect(unpin).toHaveCount(0)
  await expect(panel.getByText(said.noMatches)).toHaveCount(0)
  answer(noContext())
  await refresh.click()
  await expect(panel.getByText(said.noObserved)).toBeVisible()
  await expect(panel.getByText(said.noMatches)).toBeVisible()
  await filter.click()
  await expect(panel.getByText(said.notInView)).toBeVisible()
  await expect(unpin).toBeVisible()
  await unpin.press('Enter')
  await expect(unpin).toHaveCount(0)
  await expect(panel.getByRole('searchbox', { name: said.search })).toBeFocused()
})

async function blockWatchWrites(page: Page) {
  await page.addInitScript(() => {
    const write = Reflect.get(Storage.prototype, 'setItem') as Storage['setItem']
    Storage.prototype.setItem = function (key, value) {
      if (key === 'valkama-context-skill-watch')
        throw new DOMException('Storage full', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
}

test('a refused storage write leaves the pin usable until the page is left', async ({ page }) => {
  await speak(page, 'en')
  await blockWatchWrites(page)
  await serve(page)
  await serveContext(page, contextAnswer())
  await openPanel(page, ADDRESS)
  const said = words('en').watch
  const panel = panelOf(page)
  await panel.getByRole('button', { name: said.title }).click()
  const pin = panel.getByRole('button', { name: 'Pin release-notes', exact: true })
  await expect(pin).toBeVisible()
  await expect(panel.getByText(said.storageFailed)).toHaveCount(0)
  await pin.click()
  await expect(panel.getByText(said.storageFailed)).toBeVisible()
  await panel.getByRole('button', { name: 'Unpin release-notes', exact: true }).click()
  await expect(pin).toBeVisible()
})
