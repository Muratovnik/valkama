import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { PLATFORM_MODULE_IDS } from '@/shared/api/platformModuleContract.ts'
import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import {
  attachedDataScopeId,
  attachedSpaceRef,
  blockedWorkItem,
  dataScopeId,
  globalScope,
  planningSpace,
  spaceRef,
  spaceScope,
  workItem,
  workItemRef,
} from './planningFixtures.ts'
import { test } from './test.ts'
import { boardScope, selectView, visibleCard, windowNaming } from './workspacePage.ts'
import { pairOnWideScreen } from './workspacePlacement.ts'

/** The address of the fixture space's Planning, with nothing after it. */
const SPACE_ADDRESS = new RegExp(`/modules/planning/space/${dataScopeId}/${spaceRef.space_key}$`)

test('cold start at "/" restores a canonical route with no error states', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await installBackend(page)
  await page.goto('/')
  // The one space this workstation has is where a first start opens.
  await expect(page).toHaveURL(SPACE_ADDRESS)
  await expect(page.locator('.work-item-board')).toBeVisible()
  // Each is shown present where it does appear: a failed read's panel in
  // production-state-panel.spec.ts, the recovery where an address names no section below.
  await expect(
    page.locator('.platform-state-panel[data-tone="danger"], .route-recovery'),
  ).toHaveCount(0)
  expect(errors).toEqual([])
})

test('cold start honors the saved server-side route preference', async ({ page }) => {
  await installBackend(page, { uiPrefs: { module_id: 'settings', scope: globalScope } })
  await page.goto('/')
  await expect(page).toHaveURL(/\/modules\/settings\/global$/u)
  await expect(page.locator('.route-recovery')).toHaveCount(0)
})

test('«All spaces» opens a space using the current context wire contract', async ({ page }) => {
  const { platformReads } = await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  const space = page.locator('.portfolio-space').filter({ hasText: planningSpace.name })
  await expect(space).toBeVisible()
  await space.getByRole('button', { name: /Open space/i }).click()
  await expect(page).toHaveURL(SPACE_ADDRESS)
  await expect(boardScope(page)).toHaveAccessibleDescription(spaceRef.space_key)
  await expect(page.locator('.work-item-board')).toBeVisible()
  expect(platformReads.find((entry) => entry.startsWith('/api/planning?'))).toContain(
    `data_scope_id=${dataScopeId}`,
  )
})

/**
 * Reads the open work item's reference out of the URL.
 *
 * The route carries the entity base64url-encoded, and decoding it through the
 * refs module rather than by hand is what proves the app and the test agree on
 * one encoding. Returned as a thunk so `expect.poll` can re-read it, and defined
 * out here so the decode branch is not a branch inside a test.
 */
function openReferenceReader(page: Page): () => string | null {
  return () => {
    const entity = new URL(page.url()).searchParams.get('entity') ?? ''
    if (!entity) return null
    const decoded = JSON.parse(Buffer.from(entity, 'base64url').toString())
    return planningWorkItemRef(decoded)?.reference ?? null
  }
}

/**
 * What proves a module actually rendered, per module and scope.
 *
 * The four entries are the modules whose own surface has a name; everything
 * else is proven by the stage it mounts into. Choosing here rather than inside
 * the test keeps every generated test asserting one thing unconditionally.
 */
const ROUTE_MARKERS: Record<string, string> = {
  'planning:global': '.portfolio-space',
  'planning:space': '.work-item-board',
}

for (const moduleId of PLATFORM_MODULE_IDS) {
  for (const scopeKind of ['global', 'space'] as const) {
    const marker = ROUTE_MARKERS[`${moduleId}:${scopeKind}`] ?? '.module-stage'

    test(`${moduleId} renders at canonical ${scopeKind} route`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await installBackend(page)
      const href = serializePlatformRoute({
        module_id: moduleId,
        scope: scopeKind === 'global' ? globalScope : spaceScope,
      })
      await page.goto(href)
      await expect(page.locator('.app-shell')).toBeVisible()
      await expect(page.locator(':is(.nav-item, .work-action)[aria-current="page"]')).toHaveCount(1)
      await expect(page).toHaveURL(new RegExp(`/modules/${moduleId}/${scopeKind}`))
      await expect(page.locator(marker)).toBeVisible()
      expect(errors).toEqual([])
      // One oracle for a clipped box, in `overflow.ts`. This test used to carry
      // a second copy of the same rule, which had already drifted from it.
      await expectNoSilentClipping(page, `${moduleId} at ${scopeKind} scope`)

      // The rail collapses and the lanes narrow; both change how much room the
      // content has without the viewport changing at all.
      await page.setViewportSize({ width: 390, height: 900 })
      await expect(page.locator('.app-shell')).toBeVisible()
      await expectNoSilentClipping(page, `${moduleId} at ${scopeKind} scope, 390px`)
    })
  }
}

test('a planning space switches between board, graph, and list', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await expect(page.locator('.work-item-board')).toBeVisible()
  // The column is named by the state's own key, which is what the space declares.
  await expect(page.locator('.work-item-column[data-state="dev"]')).toContainText(workItem.title)
  await selectView(page, 'Graph')
  await expect(page.locator('.vue-flow')).toBeVisible()
  await selectView(page, 'List')
  await expect(page.locator('.work-item-list')).toBeVisible()
  await expect(page).toHaveURL(/state=/)
})

test('«All spaces» lists every space and opens the exact one', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await expect(page.locator('.portfolio-space')).toHaveCount(1)
  await page.getByRole('button', { name: /Open space/i }).click()
  await expect(page).toHaveURL(SPACE_ADDRESS)
  await expect(page.locator('.work-item-board')).toBeVisible()
})

test('exact work item journey survives Back and reload', async ({ page }) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  await page.locator('.work-item-list .list-open').first().click()
  await expect(page.locator('.drawer')).toBeVisible()

  // The open item is in the route, so Back closes it and a reload comes back to
  // it. Held in module state, the second of those was impossible.
  await page.goBack()
  await expect(page.locator('[data-workspace-card]')).toBeAttached()
  await expect(page.locator('[data-workspace-card]')).toBeHidden()
  await page.locator('.work-item-list .list-open').first().click()
  await page.reload()
  await expect(page.locator('.drawer')).toBeVisible()
})

test('a column tile opens the exact work item', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  await expect(page.locator('.drawer')).toBeVisible()
  await expect(page.locator('.drawer .head-reference')).toHaveText(workItemRef.reference)
})

test('a related item opens over the one it came from, and Back returns to it', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = visibleCard(page)
  await expect(drawer).toBeVisible()
  await pairOnWideScreen(page)
  // An item opened from a column is the root of its trail: nowhere to go back to.
  await expect(drawer.locator('.head-back')).toHaveCount(0)
  // The window names the open card by its number and title, after any count of questions.
  await expect(page).toHaveTitle(windowNaming(workItemRef.reference, workItem.title))

  const openReference = openReferenceReader(page)

  await drawer.getByRole('tab', { name: /Relations/i }).click()
  await drawer.locator('.link-open').first().click()
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  await expect.poll(openReference).toBe(blockedWorkItem.reference)
  await expect(page).toHaveTitle(windowNaming(blockedWorkItem.reference, blockedWorkItem.title))

  await page.goBack()
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect.poll(openReference).toBe(workItemRef.reference)
  await expect(drawer.locator('.head-back')).toHaveCount(0)
  await expect(page).toHaveTitle(windowNaming(workItemRef.reference, workItem.title))

  // Closing a tab reveals the remaining card in its own group. Only the last
  // close leaves the group empty and returns the address to the board.
  const tabs = page.locator('[data-workspace-tabs]')
  await tabs.getByRole('button', { name: `Close ${workItemRef.reference}` }).click()
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  await expect.poll(openReference).toBe(blockedWorkItem.reference)
  await expect(page).toHaveTitle(windowNaming(blockedWorkItem.reference, blockedWorkItem.title))
  await tabs.getByRole('button', { name: `Close ${blockedWorkItem.reference}` }).click()
  await expect(drawer).toBeHidden()
  await expect(page.locator('[data-workspace-tabs]')).toHaveCount(1)
  await expect(page).toHaveTitle(/Valkama$/u)
  await expect(page).not.toHaveTitle(/MAIN-\d+/u)
})

/** The vertical centre of a box; NaN when there is none, so a comparison on it fails. */
function centreY(box: { height: number; y: number } | null): number {
  return box === null ? Number.NaN : box.y + box.height / 2
}

/** Opens a related card from the one in the column, so Back has a card to return to. */
async function openRelatedCard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 700 })
  await installBackend(page, { longRead: true })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = visibleCard(page)
  await drawer.getByRole('tab', { name: /Relations/i }).click()
  await drawer.locator('.link-open').first().click()
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  return drawer
}

for (const width of [1440, 390]) {
  test(`the source tab remains within reach while a related task scrolls at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openRelatedCard(page, width)
    const source = page
      .getByRole('tablist', { name: 'Open tabs' })
      .getByRole('tab', { name: workItemRef.reference })
    await drawer.locator('.drawer-frame-body').hover()
    for (let step = 0; step < 6; step += 1) await page.mouse.wheel(0, 80)
    await expect(drawer.locator('.head-reference')).toBeHidden()
    await expect(source).toBeInViewport()
    await source.click()
    await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
    await expect(drawer.getByRole('tab', { name: /Relations/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(page.getByRole('tab', { name: blockedWorkItem.reference })).toBeVisible()
  })

  test(`More leads to the reference and the tab closes by keyboard at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openRelatedCard(page, width)
    const close = page.getByRole('button', { name: `Close ${blockedWorkItem.reference}` })
    const more = drawer.getByRole('button', { name: 'More', exact: true })
    const moreBox = await more.boundingBox()
    const barBox = await drawer.locator('.drawer-frame-bar').boundingBox()
    expect(Math.abs(centreY(moreBox) - centreY(barBox))).toBeLessThan(1)
    await expect(drawer.locator('.head-back')).toHaveCount(0)
    await more.focus()
    await page.keyboard.press('Tab')
    await expect(drawer.locator('.head-reference')).toBeFocused()
    await close.press('Enter')
    await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  })
}

test('an attached same-key space stays readable but never reaches primary-only projections or writes', async ({
  page,
}) => {
  // On, so what keeps Execution off here is the attached store and not the default.
  await enableExecutionTab(page)
  const executionReads: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/execution/')) executionReads.push(path)
  })
  const { legacyRequests, platformReads } = await installBackend(page, {
    includeAttachedDuplicate: true,
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: attachedSpaceRef },
      state: { view: 'list' },
    }),
  )

  await expect(page.locator('.work-item-list')).toBeVisible()
  await expect(page.getByRole('button', { name: /New task/i })).toHaveCount(0)
  await expect(page.locator('.workspace-note')).toContainText(
    'attached data stores remain read-only',
  )
  await expect(page.locator('.work-item-list')).toContainText('Attached:')
  expect(platformReads.find((entry) => entry.startsWith('/api/planning?'))).toContain(
    `data_scope_id=${attachedDataScopeId}`,
  )
  await page.locator('.work-item-list .list-open').first().click()
  await expect(page.locator('.drawer')).toBeVisible()
  await expect
    .poll(() =>
      platformReads.findLast((entry) => entry.startsWith('/api/modules/planning/work-item?')),
    )
    .toContain(`data_scope_id=${attachedDataScopeId}`)
  await expect(page.locator('.drawer')).toContainText('Attached:')
  // A writable card's action is shown present in production-card-head.spec.ts, and its
  // discussion form in production-discussion.spec.ts.
  await expect(page.locator('.drawer .write-actions')).toHaveCount(0)
  // The state is read, not offered as a move, where nothing can be written.
  await expect(page.locator('.drawer .card-state')).toBeVisible()
  await expect(page.locator('.drawer').getByRole('combobox')).toHaveCount(0)
  await expect(page.locator('.drawer').getByRole('tab', { name: /^Execution$/i })).toHaveCount(0)
  expect(executionReads).toEqual([])
  await expect(page.locator('.drawer .discussion-form')).toHaveCount(0)
  await expect(
    page.locator('.drawer').getByRole('button', { name: 'Edit description' }),
  ).toHaveCount(0)
  await page.locator('.drawer').getByRole('tab', { name: 'History', exact: true }).click()
  await expect(page.locator('.drawer .discussion-form')).toHaveCount(0)
  expect(legacyRequests).toEqual([])
})

// The not-found page had no main landmark, and the rail and the context bar
// both named «Work» as the section showing over a page that said nothing was here.
test('an address that names no section is the main region and claims no section', async ({
  page,
}) => {
  await installBackend(page)
  for (const path of ['/modules/not-a-module/global', '/no/such/page']) {
    await page.goto(path)
    const main = page.getByRole('main')
    await expect(main).toHaveCount(1)
    // The recovery the clean starts above find absent.
    await expect(page.locator('.route-recovery')).toBeVisible()
    await expect(main.locator('.route-choices button').first()).toBeVisible()
    await expect(page.locator('nav [aria-current]')).toHaveCount(0)
    await expect(page.locator('.context-bar .module-title')).toHaveText('Section not found')
  }
})

// An address naming a space this workstation lacks says which one, in the page and in
// the space choice, and offers the spaces that exist.
// The missing space's address is not the place to come back to; the space chosen instead is.
test('a missing space is named, and only the existing space chosen instead is remembered', async ({
  page,
}) => {
  await page.clock.install()
  const { prefsWrites } = await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: { data_scope_id: dataScopeId, space_key: 'GONE' } },
    }),
  )
  await expect(page.locator('.planning-missing-space')).toContainText('GONE')
  await expect(page.locator('.operating-scope:visible [role="combobox"]')).toContainText('GONE')
  await page.clock.runFor(1000)
  expect(prefsWrites).toEqual([])

  const space = page.locator('.portfolio-space').filter({ hasText: planningSpace.name })
  await space.getByRole('button', { name: /Open space/i }).click()
  await expect(page).toHaveURL(SPACE_ADDRESS)
  await page.clock.runFor(1000)
  await expect
    .poll(() => prefsWrites)
    .toEqual([{ interface_version: 'valkama-ui-prefs', module_id: 'planning', scope: spaceScope }])
})

const MODULE_SCOPES = PLATFORM_MODULE_IDS.map((moduleId) => ({
  moduleId,
  scope: spaceScope,
}))

for (const width of [1280, 900]) {
  test(`no module clips its own content at ${width}px`, async ({ page }) => {
    await installBackend(page)
    await page.setViewportSize({ width, height: 900 })
    for (const { moduleId, scope } of MODULE_SCOPES) {
      await page.goto(serializePlatformRoute({ module_id: moduleId, scope }))
      await expect(page.locator('.module-stage')).toBeVisible()
      // Settle on what the module reports about itself. `networkidle` waits for
      // the network to go quiet, which is timing-dependent by Playwright's own
      // guidance and says nothing about whether the stage has finished painting.
      //
      // `aria-busy` only. `.work-dots` looks like a loading indicator and is one
      // inside a state panel, but on a tile it means an agent is working on that
      // item — which stays true for as long as someone holds it.
      await expect(page.locator('.module-stage [aria-busy="true"]')).toHaveCount(0)
      await expectNoSilentClipping(page, `${moduleId} at ${width}px`)
    }
  })
}
