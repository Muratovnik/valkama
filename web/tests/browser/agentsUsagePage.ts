/**
 * The card whose Analytics tab the usage specs open, and the doubles that answer its reads: the
 * record names one agent, and the usage routes the interface really reads answer with what a
 * spec hands them.
 */
import type { Locator, Page } from '@playwright/test'

import type { ItemUsage, SessionUsage } from '@/shared/api/planningUsageApi.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { agentsUsageExample, SECOND_SESSION } from '../fixtures/agentsUsageExample.ts'
import { PARENT_SESSION, sessionUsage, usageAnswer } from '../fixtures/usage.ts'
import { namedSession } from '../support/sessionNames.ts'
import { installBackend } from './backend.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'

export const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

/**
 * Vue fragments put several siblings directly into a grid. A paragraph
 * wrapped one letter per line still fits its own box, so compare to the row.
 */
export function narrowUsageRows(section: Locator) {
  return section.evaluate((root) => {
    const grids = [root, ...root.querySelectorAll('.agent-group')]
    return grids.flatMap((grid) =>
      [...grid.children]
        .filter((child) => {
          const { width } = child.getBoundingClientRect()
          return width > 0 && width < grid.getBoundingClientRect().width - 1
        })
        .map((child) => child.className),
    )
  })
}

/** What the session's agents left out of work, two hours and three minutes of it background. */
export const LEFT_OUT = {
  human: 10,
  subagent: 20,
  parent: 25,
  background: 7380,
  external: 30,
  gap: 40,
}

export function usageWithExcluded(excluded: typeof LEFT_OUT) {
  const {
    item,
    sessions: [session],
  } = agentsUsageExample()
  const [main, ...subagents] = session.runs
  return { item, session: { ...session, excluded, runs: [{ ...main, excluded }, ...subagents] } }
}

/** What the sessions of the example go by, in its order. */
export const PARENTS = [
  namedSession(PARENT_SESSION, { title: 'Export session' }),
  namedSession(SECOND_SESSION, { title: 'Checks session' }),
]

/** The one agent the record names, the same run the read counts first. */
const named = {
  agent_id: 'agent00000000000',
  session_id: PARENT_SESSION,
  agent_type: 'general-purpose',
  label: 'Build the export',
  started_at: '2026-08-13T08:00:00Z',
  last_activity_at: '2026-08-13T08:29:00Z',
  ended_at: '2026-08-13T16:20:00Z',
  steps: [],
  link: 'exact',
  coordinator_items: null,
}

export async function serve(
  page: Page,
  item: ItemUsage | null,
  session: SessionUsage | SessionUsage[] = sessionUsage(),
  endedAt = named.ended_at,
) {
  await installBackend(page, {
    agents: () => [{ ...named, ended_at: endedAt }],
    sessionNames: PARENTS,
  })
  await page.route('**/api/planning/work-item/usage?*', (route) =>
    item
      ? route.fulfill({ contentType: 'application/json', body: JSON.stringify(usageAnswer(item)) })
      : route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  )
  await page.route('**/api/planning/session/usage?*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('session_id')
    const usage = Array.isArray(session) ? session.find((row) => row.session_id === id) : session
    return usage
      ? route.fulfill({ json: usageAnswer(usage) })
      : route.fulfill({ status: 404, json: {} })
  })
}

export async function openCardAnalytics(page: Page) {
  const tab = page
    .locator('.drawer .inspector-tabs')
    .getByRole('tab', { name: /^(?:Analytics|Аналитика)$/u })
  await tab.click()
  return page.locator('.drawer .agents')
}

/**
 * A goal card: the whole scope answers `whole`, the item's own runs answer `own`, and a null
 * answer fails that read.
 */
export async function serveGoal(page: Page, whole: ItemUsage, own: () => ItemUsage | null) {
  const asked: string[] = []
  await installBackend(page, {
    agents: () => [named],
    card: (read) => ({ ...read, kind: 'goal' }),
  })
  await page.route('**/api/planning/work-item/usage?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scope') ?? ''
    asked.push(scope)
    const usage = scope === 'tree' ? whole : own()
    return usage
      ? route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify(usageAnswer(usage)),
        })
      : route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
  })
  await page.route('**/api/planning/session/usage?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(usageAnswer(sessionUsage())),
    }),
  )
  return asked
}
