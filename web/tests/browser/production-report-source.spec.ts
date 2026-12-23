/**
 * The choice of a space can offer two spaces named MAIN. A report for one space
 * belongs to the main store, including the link to a decision's history event.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { NOW, WORLD } from '../fixtures/analyticsModule.ts'
import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'
import { record, serve } from './analyticsPage.ts'
import { attachedSpaceRef, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { chooseScope } from './twoSpaces.ts'
import { boardScope } from './workspacePage.ts'

const archived = { kind: 'space' as const, space_ref: attachedSpaceRef }
const spaces = [
  { ...shellSpaceFor(spaceRef), name: 'Local' },
  { ...shellSpaceFor(attachedSpaceRef), name: 'Archive' },
  { ...shellSpaceFor({ ...attachedSpaceRef, space_key: 'AWAY' }), name: 'Remote' },
]
type Report = 'analytics' | 'decisions' | 'volumes'
const picker = (page: Page) => boardScope(page, 'section')
const event = (page: Page) =>
  page.getByRole('link', { name: /Open the decision event for MAIN-1/u })

/** What the button says of a space: its key, and the end of its store where two share the key. */
const SAID: Record<string, RegExp> = {
  Archive: /^MAIN · …\d+1/u,
  Local: /^MAIN · …\d+0/u,
  Remote: /^AWAY/u,
}
const says = (page: Page, name: string) => expect(picker(page)).toContainText(SAID[name] ?? name)

async function choose(page: Page, name: string) {
  await chooseScope(page, name, 'section')
  await says(page, name)
}

async function primaryResult(page: Page, moduleId: Report, global = false) {
  if (moduleId === 'volumes') {
    const ready = page.locator('[data-number="ready"] [data-part="figure"]')
    await expect(ready).toHaveText(global ? '13' : '7')
    if (global) await expect(page.locator('[data-volumes-note="own-store"]')).toBeVisible()
    return
  }
  if (moduleId === 'analytics') {
    await expect(
      page
        .getByRole('main')
        .locator('[data-measure="time"]')
        .filter({ hasText: /^3\sh$/u }),
    ).toBeVisible()
    return
  }
  const link = event(page)
  await expect(link).toBeVisible()
  const address = parsePlatformRoute(new URL((await link.getAttribute('href')) ?? '', page.url()))
  expect(planningWorkItemRef(address.entity)).toEqual({ reference: 'MAIN-1', space_ref: spaceRef })
  expect(address.state?.history_event).toBe('MAIN-1:1')
}

for (const moduleId of ['analytics', 'decisions', 'volumes'] as const) {
  const volumes = moduleId === 'volumes'
  const refusal = volumes
    ? 'This space is in an attached store.'
    : 'This report only covers the main store. Choose a space in that store.'

  test(`${moduleId} never substitutes the local MAIN for one in another store`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const local = decisionsDouble(decisionsBack(1, new Date(NOW.getTime() - 60_000)))
    await serve(page, WORLD, false, {
      contextSpaces: spaces,
      decisions: (query) => local.read(query),
    })
    const asked: string[] = []
    await page.route('**/api/planning/volumes?*', (route) => {
      const query = new URL(route.request().url()).searchParams
      const global = query.get('scope_kind') === 'global'
      const space = global ? null : 'MAIN'
      return route.fulfill({
        json: volumesAnswer({
          space,
          categories: { ready: global ? 13 : 7 },
          attachedWork: global,
        }),
      })
    })
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (
        url.pathname === '/api/planning/decisions' ||
        url.pathname === '/api/planning/volumes' ||
        url.pathname.startsWith('/api/analytics/')
      )
        asked.push(url.pathname + url.search)
    })
    await page.goto(serializePlatformRoute({ module_id: moduleId, scope: archived }))
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    await says(page, 'Archive')
    expect(asked).toHaveLength(0)
    await page.screenshot({ path: info.outputPath(`${moduleId}-attached.png`) })

    await choose(page, 'Local')
    await primaryResult(page, moduleId)
    expect(asked.length).toBeGreaterThan(0)
    await page.goBack()
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    await says(page, 'Archive')
    const before = asked.length
    await choose(page, 'Remote')
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    await page.reload()
    await says(page, 'Remote')
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    expect(asked).toHaveLength(before)
    await choose(page, volumes ? 'All spaces' : 'Spaces in the main store')
    await primaryResult(page, moduleId, true)
    expect(asked.length).toBeGreaterThan(before)
    await record(info, `${moduleId} store selection`, { before, total: asked.length })
  })
}
