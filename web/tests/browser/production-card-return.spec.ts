import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { chainResponse, emptyChain } from '../fixtures/chain.ts'
import { branchedChain } from '../fixtures/chainMap.ts'
import { installBackend } from './backend.ts'
import { asGoal, largeChainHere, serve, showChain, withDiscoveries } from './chainFixtures.ts'
import {
  blockedFullWorkItem,
  blockedWorkItem,
  spaceScope,
  workItem,
  workItemRef,
} from './planningFixtures.ts'
import { thirtyRemarks } from './served/cardParts.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { cardTabClose, currentWorkspaceTab, visibleCard } from './workspacePage.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

const selectedTab = (page: Page) => currentWorkspaceTab(page)

const placeOf = (body: Locator) => body.evaluate((node) => node.scrollTop)

async function topOf(locator: Locator) {
  const box = await locator.boundingBox()
  return box?.y ?? 0
}

const sources = ['header', 'relations']
for (const [index, from] of sources.entries()) {
  test(`Back restores the ${from} link when two links open the same task`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 })
    await installBackend(page)
    await page.goto(CARD)
    const drawer = visibleCard(page)
    await drawer.getByRole('tab', { name: /Relations/u }).click()
    const links = drawer.locator(`[data-open-reference="${blockedWorkItem.reference}"]`)
    await expect(links).toHaveCount(sources.length)
    const source = links.nth(index)
    await source.focus()
    await page.keyboard.press('Enter')
    await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
    await page.keyboard.press('Escape')
    await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
    await expect(links).toHaveCount(sources.length)
    await expect(source).toBeFocused()
    await expect(source).toBeInViewport()
  })
}

/** A card read far down its chain, left for a member of it: Back is what is tested. */
async function leftFromDepth(page: Page, comments?: unknown[]) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page, { comments })
  const chain = largeChainHere()
  await serve(page, chain)
  await page.goto(CARD)
  await showChain(page)
  const drawer = visibleCard(page)
  const body = drawer.locator('.drawer-frame-body')
  const group = drawer.getByRole('region', { name: 'Triage', exact: true })
  await expect(drawer).toHaveCSS('transform', 'none')
  await group.locator('.chain-more').click()
  const row = group.locator('button[data-reference]').nth(20)
  await row.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  const reference = (await row.getAttribute('data-reference')) ?? ''
  const place = await placeOf(body)
  expect(place).toBeGreaterThan(300)

  const selected = chain.members.find((member) => member.reference === reference)
  if (!selected) throw new Error('Expected the selected row in the chain')
  const member = {
    ...blockedFullWorkItem,
    reference,
    work_item_id: selected.work_item_id,
    number: Number(reference.split('-')[1]),
  }
  await page.route('**/api/modules/planning/work-item?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    return query.get('reference') !== reference || query.get('brief') === 'true'
      ? route.fallback()
      : route.fulfill({ json: itemAnswer(spaceScope, { ...workItemRef, reference }, member) })
  })
  // Keep the member's chain outstanding while the source card comes back into view.
  const gate: { release?: () => void } = {}
  const answer = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  await page.route('**/api/planning/work-item/chain?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('id') === member.work_item_id) {
      await answer
      return route.fulfill({ json: chainResponse(emptyChain(reference, member.work_item_id)) })
    }
    return route.fallback()
  })
  const reading = page.waitForRequest(
    (request) =>
      request.url().includes('/api/planning/work-item/chain?') &&
      new URL(request.url()).searchParams.get('id') === member.work_item_id,
  )
  await row.focus()
  await page.keyboard.press('Enter')
  await reading
  await expect(drawer.locator('.head-reference')).toHaveText(reference)
  await expect(row).toBeHidden()
  const finishRead = async () => {
    const read = page.waitForResponse(
      (response) =>
        response.url().includes('/api/planning/work-item/chain?') &&
        new URL(response.url()).searchParams.get('id') === member.work_item_id,
    )
    gate.release?.()
    await read
    await afterPaint(drawer)
  }
  return { body, drawer, place, row, finishRead, reference }
}

async function afterPaint(drawer: Locator) {
  await drawer.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
}

/** Start at the parent's selection, independently of whether its contents are painted yet. */
const watchPaint = (page: Page) =>
  page
    .locator('[data-workspace-card]')
    .filter({ has: page.locator('section.chain') })
    .evaluateHandle((source) => {
      const tabId = source.closest('[data-workspace-panel]')?.getAttribute('aria-labelledby')
      if (!tabId) throw new Error('Expected the parent card to have a workspace tab')
      const tab = `#${CSS.escape(tabId)}`
      const frames: {
        guessed: boolean
        shown: boolean
        top: number
      }[] = []
      let running = true
      const sample = () => {
        if (!running) return
        requestAnimationFrame(sample)
        const selected = document.querySelector(tab)?.getAttribute('aria-selected') === 'true'
        if (!selected && !frames.length) return
        const body = source.querySelector('.drawer-frame-body')
        const tabs = source.querySelector('.drawer-frame-tabs')
        frames.push({
          guessed: source.querySelector('.branch-map-canvas.guessed') !== null,
          shown:
            selected &&
            tabs?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) === true,
          top: body?.scrollTop ?? 0,
        })
      }
      requestAnimationFrame(sample)
      return {
        stop: () => {
          running = false
          return frames
        },
      }
    })

test('Back restores the source from its first frame while the member chain is loading', async ({
  page,
}) => {
  const { drawer, place, row, finishRead } = await leftFromDepth(page)
  const paint = await watchPaint(page)
  await page.goBack()
  await expect(row).toBeFocused()
  await finishRead()
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  const frames = await paint.evaluate((running) => running.stop())
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.every((frame) => frame.shown)).toBe(true)
  expect([...new Set(frames.map((frame) => Math.round(frame.top)))]).toEqual([Math.round(place)])
})

test('a late member read beside a long discussion leaves the source in place', async ({ page }) => {
  const { body, place, row, finishRead, reference } = await leftFromDepth(page, thirtyRemarks())
  await page.goBack()
  await expect(row).toBeFocused()
  await expect.poll(() => placeOf(body)).toBe(place)
  await finishRead()
  await expect(row).toBeFocused()
  expect(Math.abs((await placeOf(body)) - place)).toBeLessThan(2)
  await page.goForward()
  await expect(selectedTab(page)).toContainText(reference)
  await page.goBack()
  await expect(row).toBeFocused()
  expect(Math.abs((await placeOf(body)) - place)).toBeLessThan(2)
})

test('a member chain that never answers cannot block closing its tab or reading the source', async ({
  page,
}) => {
  const { drawer, body, place, row } = await leftFromDepth(page)
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  await expect(drawer.getByRole('tab', { name: 'Relations', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(drawer.locator('section.chain')).toBeVisible()
  await expect(cardTabClose(page)).toBeEnabled()
  await expect.poll(() => placeOf(body)).toBe(place)
  await expect(page.locator('[data-workspace-card]')).toHaveCount(1)
})

test('a reader who has moved on before the member chain answers is left where they are', async ({
  page,
}) => {
  const { body, place, row, finishRead } = await leftFromDepth(page)
  await page.goBack()
  await expect(row).toBeFocused()
  await body.hover()
  await page.mouse.wheel(0, -120)
  await expect.poll(() => placeOf(body)).toBeLessThan(place)
  const moved = await placeOf(body)
  await finishRead()
  expect(await placeOf(body)).toBe(moved)
})

test('Back at normal speed lands once, exactly where the card was left', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1000 })
  await installBackend(page, { card: asGoal })
  await serve(
    page,
    branchedChain(
      { id: workItem.work_item_id, reference: workItemRef.reference, title: workItem.title },
      'MAIN',
    ),
  )
  await page.goto(CARD)
  await showChain(page)
  await withDiscoveries(page)
  const drawer = visibleCard(page)
  const body = drawer.locator('.drawer-frame-body')
  await expect(drawer.locator('.branch-map-canvas')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  const first = drawer.locator('.chain-row').first()
  await first.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  const reference = (await first.getAttribute('data-reference')) ?? ''
  const place = await placeOf(body)
  const rowAt = await topOf(first)
  expect(place).toBeGreaterThan(100)
  await first.focus()
  await page.keyboard.press('Enter')
  await expect(selectedTab(page)).toContainText(reference)
  await expect(first).toBeHidden()
  const paint = await watchPaint(page)
  await page.keyboard.press('Escape')
  const row = drawer.locator(`.chain-row[data-reference="${reference}"]`)
  await expect(row).toBeFocused()
  await afterPaint(drawer)
  const frames = await paint.evaluate((running) => running.stop())
  const tops = new Set(frames.filter(({ shown }) => shown).map(({ top }) => Math.round(top)))
  expect([...tops]).toEqual([Math.round(place)])
  // The map stood at its own width from its first frame: a first layout at a guessed width
  // has another height, and a place restored to that layout lands off by the difference.
  expect(frames.filter(({ guessed }) => guessed)).toHaveLength(0)
  expect(await topOf(row)).toBeCloseTo(rowAt, 0)
})
