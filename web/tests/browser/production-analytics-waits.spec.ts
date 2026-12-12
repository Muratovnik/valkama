import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openPanel, pageAt, serve, WORLD } from './analyticsPage.ts'
import { test } from './test.ts'

const AT = '2026-11-11T12:30:04.000Z'
const SESSION = '77777777-7777-4777-8777-777777777777'
const ACTOR = 'worker-2'
const MOMENT = Date.parse(AT)
const TOTALS = { model: 4, tool: 10 }
const REPORT = { interface_version: 'valkama-analytics-api' }
const RANGE = { from: '2026-11-11T00:00:00.000Z', to: '2026-11-12T00:00:00.000Z' }

async function serveWaits(page: Page) {
  const requests: URLSearchParams[] = []
  const opens: string[] = []
  await serve(page, WORLD)
  await page.route('**/api/analytics/uses', (route) => {
    const body = route.request().postDataJSON() as { kind: string }
    opens.push(body.kind)
    return route.fulfill({ json: {} })
  })
  let release: (() => void) | undefined
  const regroup = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/analytics/waits?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    const by = query.get('by')
    if (by === 'tool') await regroup
    return route.fulfill({
      json: {
        ...REPORT,
        waits: {
          ...RANGE,
          by,
          scope: query.get('scope') ?? 'all',
          coverage: { current: 1, total: 2 },
          seconds_by_state: TOTALS,
          groups: [
            {
              count: 3,
              group: by === 'state' ? 'tool' : 'shell',
              held: 10,
              held_background: 3,
              holding_measured: 2,
              longest: [
                {
                  agent_id: ACTOR,
                  at: AT,
                  call_id: 'call-2',
                  held: 7,
                  ran: 15,
                  session_id: SESSION,
                  work_item_id: null,
                },
              ],
              median: 5,
              p90: 7,
              ran: 47,
            },
          ],
        },
      },
    })
  })
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    return route.fulfill({
      json: {
        ...REPORT,
        timeline: {
          scope: 'session',
          from: new Date(query.get('from') ?? '').toISOString(),
          to: new Date(query.get('to') ?? '').toISOString(),
          tracks: [
            {
              id: SESSION,
              session_id: SESSION,
              client: 'codex',
              agent_id: ACTOR,
              parent_id: null,
              segments: [
                {
                  start: MOMENT,
                  end: MOMENT + 7000,
                  seconds: 7,
                  state: 'tool',
                  work_item_id: null,
                  provisional: false,
                  outside_claim: false,
                },
              ],
              calls: [
                {
                  id: 'call-2',
                  call_id: 'call-2',
                  kind: 'call',
                  start: MOMENT,
                  end: MOMENT + 15_000,
                  tool: 'read',
                  command_class: null,
                  program: null,
                  matcher: null,
                  held: 7,
                  held_background: 3,
                  ran: 15,
                  hook_before_ms: 0,
                  hook_after_ms: 0,
                  work_item_id: null,
                },
              ],
              calls_outside_resolution: 1,
              seconds_by_state: { tool: 7 },
            },
          ],
          coverage: { current: 1, total: 2, unavailable: { waiting: 1 } },
          item_strips: [],
          items: {},
          client_limits: {},
          seconds_by_state: { tool: 7 },
          agent_seconds: 9,
          timeline_agent_seconds: 7,
          unread_agent_seconds: 2,
          more_tracks: { count: 0, seconds_by_state: {} },
          idle_folds: [],
        },
      },
    })
  })
  return { requests, opens, release: () => release?.() }
}

test.use({ timezoneId: 'UTC' })

for (const width of [1280, 390]) {
  test(`at ${width}px waiting totals and rankings use the scope, and Enter opens the longest example`, async ({
    page,
  }) => {
    const { requests, opens, release } = await serveWaits(page)
    await page.setViewportSize({ width, height: 900 })
    await openPanel(
      page,
      pageAt({
        by: 'waits',
        period: 'today',
        open: 'section',
        filters: JSON.stringify({ model: ['model-a'] }),
      }),
    )
    await expect(page.getByRole('heading', { name: 'Waits', exact: true })).toBeVisible()
    await expect(page.locator('[data-part="waits-coverage"]')).toHaveText('Measured runs: 1 of 2')
    const chart = page.getByRole('figure', { name: 'Time by state' })
    await expect(chart.locator('.ranked-value')).toHaveText(['10 s', '4 s'])
    const widths = await chart
      .locator('.ranked-bar')
      .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().width))
    expect(widths[0]).toBeGreaterThan(0)
    expect(widths[1] / widths[0]).toBeCloseTo(0.4, 2)

    await page.getByRole('combobox', { name: 'Scope', exact: true }).click()
    await page.getByRole('option', { name: 'Goal', exact: true }).click()
    await page.getByRole('textbox', { name: 'Goal reference' }).fill('MAIN-401')
    await page.getByRole('button', { name: 'Show waits' }).click()
    const table = page.getByRole('table', { name: 'Ranked waits' })
    await expect(table).toBeVisible()
    const group = page.getByRole('combobox', { name: 'Group by' })
    const groupTop = () => group.evaluate((element) => element.getBoundingClientRect().top)
    await group.scrollIntoViewIfNeeded()
    const before = await groupTop()
    await group.click()
    try {
      await page.getByRole('option', { name: 'Tool', exact: true }).click()
      await expect.poll(() => requests.at(-1)?.get('by')).toBe('tool')
      await expect(chart).toBeVisible()
      await expect(table).toBeHidden()
      expect(Math.abs((await groupTop()) - before)).toBeLessThanOrEqual(1)
    } finally {
      release()
    }
    const shell = table.getByRole('row').filter({ hasText: 'shell' })
    await expect(shell.getByRole('cell')).toHaveText([
      '10 s',
      '3 s',
      '47 s',
      '2 of 3 measured',
      '5 s',
      '7 s',
      '7 s · 12:30 PM',
    ])
    expect(Object.fromEntries(requests.at(-1) ?? [])).toMatchObject({
      by: 'tool',
      scope: 'goal',
      id: 'MAIN-401',
      model: 'model-a',
    })

    const longest = shell.getByRole('link')
    await longest.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Timeline', exact: true })).toBeVisible()
    await expect(page.locator('[data-part="timeline-moment"]')).toContainText('12:30 PM')
    await expect(page.locator('[data-part="timeline-moment"]')).toContainText('Selected call: read')
    await expect(page.locator('[data-part="chosen-moment"]')).toBeVisible()
    const selectedCall = page.getByRole('img', {
      name: /read,.*Held 7\s+s, Background time 3\s+s, Ran 15\s+s$/u,
    })
    await expect(selectedCall).toHaveAttribute('data-selected', '')
    await expect(page.getByText('1 call omitted at this resolution')).toBeVisible()
    await expect(page.getByText('1 run awaiting processing')).toBeVisible()
    await expect(page.getByText('Agent time without timeline measurements: 2 s')).toBeVisible()
    await expect
      .poll(() => opens.filter((kind) => kind === 'waits_open' || kind === 'timeline_open'))
      .toEqual(['waits_open', 'timeline_open'])
    const timeline = requests.at(-1)
    expect(timeline?.get('scope')).toBe('session')
    expect(timeline?.get('id')).toBe(SESSION)
    expect(timeline?.get('agent')).toBe(ACTOR)
    expect(timeline?.get('call')).toBe('call-2')
    expect(Date.parse(timeline?.get('from') ?? '')).toBeLessThan(MOMENT)
    expect(Date.parse(timeline?.get('to') ?? '')).toBeGreaterThan(MOMENT)
  })
}
