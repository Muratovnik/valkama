/**
 * The context picker can offer two spaces named MAIN. The two key-only reports
 * belong to the main store, including the link to a decision's history event.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { NOW, WORLD } from '../fixtures/analyticsModule.ts'
import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { record, serve } from './analyticsPage.ts'
import { attachedSpaceRef, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { test } from './test.ts'

const archived = { kind: 'space' as const, space_ref: attachedSpaceRef }
const spaces = [
  { ...shellSpaceFor(spaceRef), name: 'Local' },
  { ...shellSpaceFor(attachedSpaceRef), name: 'Archive' },
  { ...shellSpaceFor({ ...attachedSpaceRef, space_key: 'AWAY' }), name: 'Remote' },
]
const refusal = 'This report only covers the main store. Choose a space in that store.'
const picker = (page: Page) => page.getByRole('combobox', { name: 'Space', exact: true })
const event = (page: Page) =>
  page.getByRole('link', { name: /Open the decision event for MAIN-1/u })

async function choose(page: Page, name: string) {
  await picker(page).click()
  await page.getByRole('option', { name }).click()
  await expect(picker(page)).toContainText(name)
}

async function primaryResult(page: Page, moduleId: 'analytics' | 'decisions') {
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

for (const moduleId of ['analytics', 'decisions'] as const) {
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
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname === '/api/planning/decisions' || url.pathname.startsWith('/api/analytics/'))
        asked.push(url.pathname + url.search)
    })
    await page.goto(serializePlatformRoute({ module_id: moduleId, scope: archived }))
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    await expect(picker(page)).toContainText('Archive')
    expect(asked).toHaveLength(0)
    await page.screenshot({ path: info.outputPath(`${moduleId}-attached.png`) })

    await choose(page, 'Local')
    await primaryResult(page, moduleId)
    expect(asked.length).toBeGreaterThan(0)
    await page.goBack()
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    await expect(picker(page)).toContainText('Archive')
    const before = asked.length
    await choose(page, 'Remote')
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    await page.reload()
    await expect(picker(page)).toContainText('Remote')
    await expect(page.getByRole('main').getByText(refusal)).toBeVisible()
    expect(asked).toHaveLength(before)
    await choose(page, 'Spaces in the main store')
    await primaryResult(page, moduleId)
    expect(asked.length).toBeGreaterThan(before)
    await record(info, `${moduleId} store selection`, { before, total: asked.length })
  })
}
