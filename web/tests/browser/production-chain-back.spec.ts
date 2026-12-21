/**
 * Back after «Show on graph» is the card on its Chain, the chain in view, because the
 * address names the card's own chain. The card's section is not in the address, and the
 * card came back on Overview, a tab away from the chain it had just been read in. A card
 * the address opens any other way, a member under the chain's graph included, opens as ever.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { routeState, serve, showChain, smallChain } from './chainFixtures.ts'
import {
  blockedWorkItem,
  identity,
  shellSpaceFor,
  spaceRef,
  spaceScope,
  workItem,
  workItemRef,
} from './planningFixtures.ts'
import { emptyBoardFor } from './planningReadFixture.ts'
import { mapCard, sideCard, sideSpace, waitingCard } from './served/cards.ts'
import { test } from './test.ts'
import { selectView } from './workspacePage.ts'

/** The card's tab that is shown now. */
const shownTab = (page: Page) =>
  page.locator('.drawer .inspector-tabs').getByRole('tab', { selected: true })

/** A card the address opens, with the module state it names beside it. */
const cardRoute = (reference: string, state?: Record<string, string>) =>
  serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    entity: planningWorkItemEntity({ ...workItemRef, reference }),
    ...(state ? { state } : {}),
  })

test('Back after Show on graph opens the card on its Chain, the chain in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await page.goto(cardRoute(workItemRef.reference))
  await expect(shownTab(page)).toHaveText('Overview')
  await showChain(page)
  await page.locator('.drawer section.chain').getByRole('button', { name: 'Show on graph' }).click()
  await expect(page.locator('[data-workspace-card]')).toBeAttached()
  await expect(page.locator('[data-workspace-card]')).toBeHidden()
  await expect(page.locator('.graph-chip')).toHaveText('With discoveries · MAIN-264 · 17')

  await page.goBack()
  await expect(shownTab(page)).toHaveText('Relations')
  const shown = page.locator('.drawer section.chain')
  await expect(shown).toBeVisible()
  await expect(shown).toBeInViewport()
})

test('a card the address opens any other way opens on Overview', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  // Another card under that chain's graph is not the chain's root.
  await page.goto(cardRoute('MAIN-265', { view: 'graph', chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(page.locator('.drawer')).toBeVisible()
  await expect(shownTab(page)).toHaveText('Overview')
  // The root itself, with no chain in the address.
  await page.goto(cardRoute(workItemRef.reference, { view: 'graph' }))
  await expect(page.locator('.drawer')).toBeVisible()
  await expect(shownTab(page)).toHaveText('Overview')
})

test('return from an empty chain restores a filtered board, its scroll and the launching tile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  // Enough additional rows in a different column to make its position observable.
  const work = Array.from({ length: 18 }, (_, offset) => {
    const number = 2200 + offset
    return { ...items[5], work_item_id: identity(number), reference: `MAIN-${number}`, number }
  })
  await serve(page, chain, [...items, ...work], edges)
  const state = { query: 'MAIN' }
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state }))
  const tile = page.locator('[data-reference="MAIN-264"] .tile-open')
  await tile.focus()
  await page.keyboard.press('Enter')
  await showChain(page)
  const lane = page.locator('.work-item-column[data-state="backlog"] .column-scroll')
  await lane.evaluate((element) => {
    element.scrollTop = 184
  })
  const position = () => lane.evaluate((element) => element.scrollTop)
  await expect.poll(position).toBe(184)
  await page.locator('.drawer section.chain').getByRole('button', { name: 'Show on graph' }).click()
  await expect(page.locator('.graph-chip')).toHaveText('With discoveries · MAIN-264 · 17')
  await expect(tile).toBeHidden()
  const back = page.getByRole('button', { name: 'Restore filter · Kanban' })
  await back.focus()
  await page.keyboard.press('/')
  const filter = page.getByRole('combobox', { name: 'Filter work' })
  await expect(filter).toBeFocused()
  await filter.fill('no-matching-task')
  await expect.poll(() => routeState(page).query).toBe('no-matching-task')
  await expect(page.locator('.graph-chip')).toBeHidden()
  await back.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => routeState(page)).toEqual(state)
  await expect(filter).toHaveValue('MAIN')
  await expect(tile).toBeFocused()
  await expect.poll(position).toBe(184)
  await expect(back).toHaveCount(0)
})

async function zoomedGraph(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  const state = { view: 'graph', query: 'MAIN-264' }
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state }))
  const settled = page.locator('.graph-canvas.settled')
  const camera = () =>
    page
      .locator('.vue-flow__transformationpane')
      .evaluate((element) => (element as HTMLElement).style.transform)
  await expect(settled).toBeVisible()
  const initial = await camera()
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect.poll(camera).not.toBe(initial)
  await expect(settled).toBeVisible()
  const zoomed = await camera()
  return { camera, settled, zoomed }
}

async function visitChain(page: Page, card: Locator) {
  const original = routeState(page)
  await card.press('Enter')
  await showChain(page)
  await page.locator('.drawer section.chain').getByRole('button', { name: 'Show on graph' }).click()
  const back = page.locator('.workspace-return')
  await expect(back).toBeVisible()
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await back.click()
  await expect.poll(() => routeState(page)).toEqual(original)
}

test('a chain opened from the full graph keeps its camera separate', async ({ page }) => {
  const { camera, settled, zoomed } = await zoomedGraph(page)
  await visitChain(page, page.locator('.flow-node-card').filter({ hasText: 'MAIN-264' }))
  await expect(settled).toBeVisible()
  await expect.poll(camera).toBe(zoomed)
})

for (const from of ['List', 'Kanban'] as const) {
  test(`a temporary chain from ${from} preserves the full graph camera`, async ({ page }) => {
    const { camera, settled, zoomed } = await zoomedGraph(page)
    await selectView(page, from)
    await expect.poll(() => routeState(page).view).toBe(from.toLowerCase())
    const card = {
      List: page.locator('.list-open[data-reference="MAIN-264"]'),
      Kanban: page.locator('[data-reference="MAIN-264"] .tile-open'),
    }[from]
    await visitChain(page, card)
    await expect(card).toBeFocused()
    // Compare the two cameras at the same field width after closing the card beside the view.
    await page
      .locator('[data-workspace-tabs]')
      .getByRole('button', { name: 'Close MAIN-264', exact: true })
      .click()
    await selectView(page, 'Graph')
    await expect(settled).toBeVisible()
    await expect.poll(camera).toBe(zoomed)
  })
}

test('a chain graph returns to a list already narrowed to that chain', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  const state = { view: 'list', query: 'MAIN-264', chain: 'MAIN-264', chain_scope: 'chain' }
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state }))
  const row = page.locator('.list-open[data-reference="MAIN-264"]')
  await row.press('Enter')
  await showChain(page)
  await page.locator('.drawer section.chain').getByRole('button', { name: 'Show on graph' }).click()
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await page.locator('.workspace-return').click()
  await expect.poll(() => routeState(page)).toEqual(state)
  await expect(row).toBeFocused()
})

test('the map keeps direct links out of the member count and restores the chosen endpoint', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await page.route('**/api/modules/planning/work-item?*', (route) =>
    new URL(route.request().url()).searchParams.get('reference') === workItem.reference
      ? route.fulfill({ json: mapCard })
      : route.fallback(),
  )
  await page.goto(cardRoute(workItemRef.reference))
  await showChain(page)
  const drawer = page.locator('.drawer:visible')
  const toggle = drawer.getByRole('button', { name: 'Relationship map · 21' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(drawer.locator('section.chain')).toBeVisible()
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const map = drawer.getByRole('list', { name: 'Relationship map' })
  const branch = (name: string) => map.getByRole('list', { name, exact: true })
  const other = blockedWorkItem.reference
  for (const [source, target] of [
    ['MAIN-264 · Part of', 'MAIN-12'],
    ['MAIN-264 · Contains', 'MAIN-1001'],
    ['MAIN-264 · Contains', 'MAIN-1002'],
    ['MAIN-1001 · Led to', 'MAIN-1101'],
    ['MAIN-1105 · Depends on', 'MAIN-1103'],
  ] as const) {
    await expect(branch(source).locator(`button[data-open-reference="${target}"]`)).toHaveCount(1)
  }
  await expect(drawer.locator('.chain-summary-line')).toContainText(
    'Child and discovered work items 16',
  )
  const endpoint = branch('MAIN-264 · Depends on · Duplicated by · Relates to').getByRole(
    'button',
    { name: new RegExp(`^${other}\\b`, 'u') },
  )
  await expect(map.getByRole('button', { name: new RegExp(`^${other}\\b`, 'u') })).toHaveCount(1)
  await endpoint.press('Enter')
  await expect(drawer.locator('.head-reference')).toHaveText(other)
  await page.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(endpoint).toBeFocused()
  await expect(endpoint).toBeInViewport()
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(drawer.locator('section.chain')).toBeVisible()
})

test('an external blocker opens in its own space and returns to the same link', async ({
  page,
}) => {
  await installBackend(page, { contextSpaces: [shellSpaceFor(spaceRef), shellSpaceFor(sideSpace)] })
  await page.route('**/api/planning?*', (route) =>
    new URL(route.request().url()).searchParams.get('space_key') === 'SIDE'
      ? route.fulfill({ json: emptyBoardFor('SIDE', 'Side') })
      : route.fallback(),
  )
  await page.route('**/api/modules/planning/work-item?*', (route) =>
    route.fulfill({ json: waitingCard }),
  )
  await page.route('**/api/modules/planning/work-item?*reference=SIDE-73*', (route) => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('reference')).toBe('SIDE-73')
    expect(params.get('space_key')).toBe('SIDE')
    expect(params.get('data_scope_id')).toBe(spaceRef.data_scope_id)
    return route.fulfill({ json: sideCard })
  })
  await page.goto(cardRoute(workItemRef.reference))
  const drawer = page.locator('.drawer:visible')
  await drawer.getByRole('tab', { name: 'Relations' }).press('Enter')
  for (const section of ['.node-head', '.link-groups']) {
    const link = drawer.locator(section).getByRole('button', { name: /^SIDE-73.*Remote delivery/u })
    await link.press('Enter')
    await expect(drawer.locator('.head-reference')).toHaveText('SIDE-73')
    await page.keyboard.press('Escape')
    await expect(link).toBeFocused()
    await expect(link).toBeInViewport()
  }
})
