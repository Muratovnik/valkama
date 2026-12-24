import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { mcpActivityMessages } from '@/shared/i18n/mcpActivityMessages.ts'

import { filterParts, openDimension } from './analyticsFilter.ts'
import { openPanel, pageAt, serve, WORLD } from './analyticsPage.ts'
import { test } from './test.ts'

async function expectPairLayout(pair: Locator, width: number) {
  await expect(pair).toHaveCSS('display', width === 390 ? 'grid' : 'table-row')
  if (width === 390) {
    await expect
      .poll(() =>
        pair.evaluate((row) => {
          const frame = row.closest('[data-region="table-frame"]')
          return frame ? frame.scrollWidth - frame.clientWidth : Infinity
        }),
      )
      .toBeLessThanOrEqual(1)
  }
}

for (const [locale, width] of [
  ['ru', 360],
  ['en', 1280],
] as const) {
  test(`anonymous reads can be found from the empty spending overview in ${locale} at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await serve(page, [])
    const requests: URL[] = []
    await page.route('**/api/analytics/mcp-activity?*', async (route) => {
      requests.push(new URL(route.request().url()))
      await route.fulfill({
        json: {
          interface_version: 'valkama-analytics-api',
          activity: {
            period: { from: '2030-01-01T00:00:00Z', to: '2030-01-02T00:00:00Z' },
            total: {
              pairs: 0,
              measured_pairs: 0,
              partial_sessions: 0,
              writes: 0,
              tunnel_writes: 0,
              unconfirmed_writes: 0,
              sessions: 0,
              without_usage: 0,
              first_at: null,
              last_at: null,
            },
            choices: { executors: [], items: [] },
            changed_items: 0,
            tunnel_missed: 0,
            tunnel_reads: 5,
            tools: [],
            rows: [],
            truncated: false,
          },
        },
      })
    })
    await openPanel(page, pageAt())
    const button = page.locator('[data-open-section="mcp_activity"]')
    await expect(button).toBeVisible()
    await button.click()
    const labels = mcpActivityMessages[locale]
    await expect(
      page.getByText(labels.reads.replace('{count}', '5'), { exact: true }),
    ).toBeVisible()
    await expect(page.getByText(labels.emptyDetail, { exact: true })).toBeVisible()
    expect(requests[0].searchParams.get('to')).toMatch(/:00\.000Z$/u)
    expect(requests[0].searchParams.has('space')).toBe(false)
    await page.goBack()
    await expect(button).toBeVisible()
  })
}

for (const [locale, width, dimension, search, filter, id, plain] of [
  ['en', 1280, 'Session', 'mote-101', 'executor', 'remote-101', 'Conversation · remote-1'],
  [
    'ru',
    390,
    'Задача',
    'SPACE-101',
    'work_item',
    '7a2591a7-b267-4d74-a95b-cb5bc8da0213',
    'Беседа · remote-1',
  ],
] as const) {
  test(`MCP filter finds ${dimension} outside the visible rows with no local journal`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await serve(page, [])
    const seen: URL[] = []
    const from = '2030-01-01T00:00:00Z'
    const task = '7a2591a7-b267-4d74-a95b-cb5bc8da0213'
    const counts = {
      pairs: 1,
      measured_pairs: 0,
      partial_sessions: 0,
      writes: 1,
      tunnel_writes: 1,
      unconfirmed_writes: 0,
      sessions: 1,
      without_usage: 1,
      first_at: from,
      last_at: from,
    }
    const rows = Array.from({ length: 101 }, (_, i) => ({
      ...counts,
      session_id: `remote-${i + 1}`,
      work_item_id: i === 100 ? task : `7a2591a7-b267-4d74-a95b-${String(i + 1).padStart(12, '0')}`,
      reference: `SPACE-${i + 1}`,
      client: null,
    }))
    await page.route('**/api/analytics/mcp-activity?*', async (route) => {
      const url = new URL(route.request().url())
      seen.push(url)
      const selected = url.searchParams.get(filter) === id
      const count = selected ? 1 : 101
      await route.fulfill({
        json: {
          interface_version: 'valkama-analytics-api',
          activity: {
            period: { from, to: '2030-01-02T00:00:00Z' },
            total: {
              ...counts,
              pairs: count,
              writes: count,
              tunnel_writes: count,
              sessions: count,
              without_usage: count,
            },
            choices: {
              executors: rows.map((row) => row.session_id),
              items: rows.map((row) => ({ id: row.work_item_id, reference: row.reference })),
            },
            changed_items: count,
            tunnel_reads: null,
            tunnel_missed: null,
            tools: [{ tool: 'apply_work_item_changes', writes: count }],
            rows: selected ? rows.slice(100) : rows.slice(0, 100),
            truncated: !selected,
          },
        },
      })
    })
    await openPanel(page, pageAt())
    await page.locator('[data-open-section="mcp_activity"]').click()
    await expect(page.getByText(mcpActivityMessages[locale].cut)).toBeVisible()
    const tools = page.getByRole('table', { name: mcpActivityMessages[locale].tools })
    await expect(tools.getByRole('columnheader').first()).toHaveCSS('text-align', 'start')
    await expect(tools.getByRole('rowheader').first()).toHaveCSS('text-align', 'start')
    await expect(tools.getByRole('columnheader').last()).toHaveCSS('text-align', 'end')
    await expect(tools.getByRole('cell').first()).toHaveCSS('text-align', 'end')
    const menu = await openDimension(page, dimension)
    await filterParts(page).field.fill(search)
    const choice = menu.getByRole('option', { name: new RegExp(search, 'u') })
    await expect(choice).toHaveCount(1)
    await expect(choice).toBeInViewport()
    await choice.click()
    await expect.poll(() => seen.at(-1)?.searchParams.get(filter)).toBe(id)
    const activity = page.getByRole('table', { name: mcpActivityMessages[locale].activity })
    await expect(activity.getByRole('columnheader')).toHaveCount(7)
    await expect(activity.getByRole('row')).toHaveCount(2)
    const pair = activity.getByRole('row').filter({ hasText: 'SPACE-101' })
    // A conversation this computer has no record of goes by the start of its id.
    await expect(pair.getByRole('rowheader')).toHaveText(plain)
    await expect(pair.getByRole('cell')).toHaveCount(6)
    await expect(pair.locator('time')).toHaveAttribute('datetime', from)
    await expectPairLayout(pair, width)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1)
  })
}

test('a populated overview has one MCP destination in the section navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page, WORLD)
  await openPanel(page, pageAt())
  await expect(page.locator('.spending-tiles')).toBeVisible()
  await expect(page.locator('.analytics-panel [data-open-section="mcp_activity"]')).toHaveCount(0)
  await expect(page.locator('.analytics-rail [data-section="mcp_activity"]')).toBeVisible()
})
