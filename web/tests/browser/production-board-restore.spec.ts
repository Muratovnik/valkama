import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { routeState } from './boardPage.ts'
import { field } from './filterPage.ts'
import { dataScopeId, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { choose } from './savedViewsPage.ts'
import { test } from './test.ts'
import { firstSpace } from './twoSpaces.ts'

const saved = {
  view: 'list',
  group: 'project',
  sort: 'priority',
  desc: true,
  query: workItemRef.reference,
}
const reset = (page: Page) => page.getByRole('button', { name: 'Reset restored view', exact: true })

async function leaveBoard(page: Page) {
  await installBackend(page, { uiPrefs: { module_id: 'planning', scope: spaceScope } })
  await page.goto(firstSpace(saved))
  await expect(field(page)).toHaveValue(saved.query)
  await expect(page.locator(`[data-reference="${saved.query}"]`).first()).toBeVisible()
}

for (const [width, height] of [
  [390, 844],
  [1280, 720],
] as const) {
  test(`ordinary entry restores the whole view and keyboard reset clears it at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await leaveBoard(page)
    await page.goto('/')
    await expect(field(page)).toHaveValue(saved.query)
    expect(routeState(page)).toEqual(saved)
    await expect(reset(page)).toBeInViewport()
    await reset(page).press('Enter')
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue('')
    await expect.poll(() => routeState(page)).toEqual({})
    await page.goto('/')
    await expect(field(page)).toHaveValue('')
    await expect(reset(page)).toHaveCount(0)
    expect(routeState(page)).toEqual({})
  })
}

test('the ordinary space action resumes a board, but a named view, reload and a status open exactly their selection', async ({
  page,
}) => {
  await leaveBoard(page)
  const named = { view: 'kanban', group: 'goal', sort: 'created' }
  await page.evaluate(
    ({ place, state }) => {
      localStorage.setItem(
        'valkama-settings',
        JSON.stringify({ views: { [place]: [{ name: 'Columns', state }] } }),
      )
      // A new window: this one would still hold the board's own tab.
      sessionStorage.clear()
    },
    { place: `${dataScopeId}:${spaceRef.space_key}`, state: named },
  )
  await page.goto('/modules/planning/global')
  const space = page
    .getByRole('article')
    .filter({ has: page.locator('[data-part="open-space"]') })
    .filter({ hasText: spaceRef.space_key })
  await space.locator('[data-part="open-space"]').click()
  await expect(reset(page)).toBeVisible()
  expect(routeState(page)).toEqual(saved)
  await choose(page, 'en', 'menuitemradio', 'Columns')
  await expect.poll(() => routeState(page)).toEqual(named)
  await expect(field(page)).toHaveValue('')
  await expect(reset(page)).toHaveCount(0)
  await page.reload()
  await expect(field(page)).toHaveValue('')
  expect(routeState(page)).toEqual(named)
  await page.goto('/modules/planning/global')
  await space.locator('[data-number="triage"]').click()
  await expect(field(page)).toHaveValue('')
  expect(routeState(page)).toEqual({ cat: 'triage' })
})
