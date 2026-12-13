import type { Page } from '@playwright/test'

import { serve, WORLD } from '../analyticsPage.ts'

const AT = '2026-11-11T12:30:04.000Z'
export const SESSION = '77777777-7777-4777-8777-777777777777'
export const ACTOR = 'worker-2'
export const MOMENT = Date.parse(AT)
export const TOTALS = { model: 64.1, tool: 160.25 }
export const REPORT = { interface_version: 'valkama-analytics-api' }
export const RANGE = { from: '2026-11-11T00:00:00.000Z', to: '2026-11-12T00:00:00.000Z' }

export const ranking = (by: string | null) => [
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
    ran: 124.123456,
  },
]

export async function serveWaits(page: Page) {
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
          groups: ranking(by),
        },
      },
    })
  })
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    const from = new Date(query.get('from') ?? '').toISOString()
    const to = new Date(query.get('to') ?? '').toISOString()
    const holdsMoment = Date.parse(from) <= MOMENT && MOMENT < Date.parse(to)
    return route.fulfill({
      json: {
        ...REPORT,
        timeline: {
          scope: 'session',
          from,
          to,
          tracks: holdsMoment
            ? [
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
              ]
            : [],
          coverage: holdsMoment
            ? { current: 1, total: 2, unavailable: { waiting: 1 } }
            : { current: 0, total: 2, unavailable: { waiting: 2 } },
          item_strips: [],
          items: {},
          client_limits: holdsMoment
            ? { codex: ['hook_durations', 'permission_waits', 'background_work'] }
            : {},
          seconds_by_state: holdsMoment ? { tool: 7 } : {},
          agent_seconds: holdsMoment ? 9 : 0,
          timeline_agent_seconds: holdsMoment ? 7 : 0,
          unread_agent_seconds: holdsMoment ? 2 : 0,
          more_tracks: { count: 0, seconds_by_state: {} },
          idle_folds: [],
        },
      },
    })
  })
  return { requests, opens, release: () => release?.() }
}
