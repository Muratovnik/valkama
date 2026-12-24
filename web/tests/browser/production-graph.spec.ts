import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { graphRoute, longChainHere, routeState, serve, smallChain } from './chainFixtures.ts'
import { closeKey, openKey } from './graphKey.ts'
import { blockedWorkItem, doneState, spaceScope } from './planningFixtures.ts'
import { planningReadFor } from './planningReadFixture.ts'
import { test } from './test.ts'

for (const width of [1440, 390]) {
  test(`graph worker renders aligned geometry and preserves its camera under the inspector at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        state: { view: 'graph' },
      }),
    )
    const canvas = page.locator('.graph-canvas.settled')
    await expect(canvas).toBeVisible()
    // By its own reference: the node it blocks names it too («Waiting on …»).
    const card = page.locator('.flow-node-card').filter({
      has: page.locator('.flow-node-id').getByText(blockedWorkItem.reference, { exact: true }),
    })
    await expect(card).toBeVisible()
    const toolbar = await page.locator('.workspace-head').boundingBox()
    const frame = await page.locator('.graph-flow').boundingBox()
    expect(toolbar).not.toBeNull()
    expect(frame).not.toBeNull()
    expect(Math.abs((toolbar?.x ?? Infinity) - (frame?.x ?? 0))).toBeLessThanOrEqual(1)
    const rendered = await card.evaluate((element) => ({
      width: element.clientWidth,
      height: element.clientHeight,
    }))
    expect(rendered).toEqual({ width: 262, height: 110 })
    const pane = page.locator('.vue-flow__transformationpane')
    const camera = await pane.getAttribute('style')
    await card.click()
    await expect(page.locator('.drawer')).toBeVisible()
    await expect(pane).toHaveAttribute('style', camera ?? '')
    await page.keyboard.press('Escape')
    await expect(page.locator('.drawer')).toHaveCount(0)
    await expect(pane).toHaveAttribute('style', camera ?? '')
    await expect(card).toBeFocused()
    await page.setViewportSize({ width: width === 1440 ? 390 : 1440, height: 900 })
    await expect(card).toBeInViewport({ ratio: 0.95 })
    await expect(canvas).toBeVisible()
    const controlsBox = await page.locator('.graph-controls').boundingBox()
    const cardBox = await card.boundingBox()
    expect(controlsBox?.height).toBeLessThan(100)
    expect(cardBox && controlsBox && cardBox.y + cardBox.height <= controlsBox.y).toBe(true)
  })
}

async function addTerminalGraphWork(page: Page, terminalOnly = false) {
  await page.route('**/api/planning?*', async (route) => {
    const response = planningReadFor(new URL(route.request().url()).searchParams)
    if (response.status === 200 && 'work_items' in response.body) {
      const model = response.body
      const terminal = {
        ...model.work_items[0],
        work_item_id: '00000000-0000-4000-8000-000000005000',
        number: 5000,
        reference: 'MAIN-5000',
        title: 'Finished context remains visible when All is selected',
        state: { ...doneState },
        open: false,
      }
      model.work_items = terminalOnly ? [terminal] : [...model.work_items, terminal]
      model.links = terminalOnly
        ? []
        : [
            ...model.links,
            {
              from: blockedWorkItem.work_item_id,
              to: terminal.work_item_id,
              kind: 'discovered-from',
            },
          ]
      model.planning_spaces[0] = {
        ...model.planning_spaces[0],
        work_items: model.work_items.length,
        open: terminalOnly ? 0 : 2,
        active: terminalOnly ? 0 : 2,
        completed: 1,
      }
    }
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: JSON.stringify(response.body),
    })
  })
}

async function assertSettledGraph(page: Page, count: number) {
  await expect(page.locator('.graph:not([aria-busy])')).toHaveCount(1)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  await expect(page.locator('.vue-flow__transformationpane')).toHaveCSS('opacity', '1')
  await expect(page.locator('.flow-node-card')).toHaveCount(count)
}

// On a phone the field cannot fit this drawing at its floor, so the control goes to its start.
for (const { width, framing } of [
  { width: 1440, framing: 'Fit whole graph' },
  { width: 390, framing: 'Go to graph start' },
]) {
  test(`open/all filters retain one usable native canvas at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await installBackend(page)
    await addTerminalGraphWork(page)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        state: { view: 'graph' },
      }),
    )
    await assertSettledGraph(page, 2)
    for (let cycle = 0; cycle < 2; cycle += 1) {
      await page.getByRole('radio', { name: 'All · 3', exact: true }).click()
      await assertSettledGraph(page, 3)
      const terminal = page.locator('.flow-node-card.is-terminal')
      await expect(terminal).toHaveCSS('opacity', '1')
      await expect(terminal.locator('.flow-node-title')).toHaveCSS('font-size', '13px')
      await page.getByRole('radio', { name: 'Open · 2', exact: true }).click()
      await assertSettledGraph(page, 2)
    }
    const pane = page.locator('.vue-flow__transformationpane')
    const previous = await pane.getAttribute('style')
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect(pane).not.toHaveAttribute('style', previous ?? '')
    await page.getByRole('button', { name: framing, exact: true }).click()
    await assertSettledGraph(page, 2)
    expect(errors).toEqual([])
  })

  test(`an empty open graph can reveal terminal work repeatedly at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await addTerminalGraphWork(page, true)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        state: { view: 'graph' },
      }),
    )
    await expect(page.getByText('No open work to draw.', { exact: true })).toBeVisible()
    await expect(page.locator('.graph-canvas')).toBeHidden()
    for (let cycle = 0; cycle < 2; cycle += 1) {
      await page.getByRole('radio', { name: 'All · 1', exact: true }).click()
      await assertSettledGraph(page, 1)
      await expect(page.locator('.flow-node-owner')).toContainText('Previously responsible')
      await expect(page.locator('.flow-node-owner')).not.toContainText('Assigned to')
      await page.getByRole('radio', { name: 'Open · 0', exact: true }).click()
      await expect(page.getByText('No open work to draw.', { exact: true })).toBeVisible()
      await expect(page.locator('.graph-canvas')).toBeHidden()
    }
  })
}

test('a link naming a chain no item answers to says so in its own words and keeps the chain', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  const asked: string[] = []
  await page.route('**/api/planning/work-item/chain?*', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('id') ?? '')
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'not_found', message: 'no work item MAIN-9999' },
      }),
    })
  })
  const failure = page.locator('.chain-failure')
  const chip = page.locator('.graph-chip')

  await page.goto(graphRoute({ chain: 'MAIN-9999', chain_scope: 'chain' }))
  // The cause in the product's words, never the server's.
  await expect(failure.locator('.chain-failure-message')).toHaveText(
    'Could not open chain MAIN-9999: there is no such work item. The whole space is shown.',
  )
  // Asking again cannot help a reference nothing answers to.
  await expect(failure.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  await expect(page.locator('.graph:not([aria-busy])')).toHaveCount(1)
  await expect(page.locator('.flow-node-card').first()).toBeVisible()
  await expect(chip).toHaveCount(0)
  // The address keeps naming the chain until the operator lets it go.
  expect(routeState(page)).toEqual({ view: 'graph', chain: 'MAIN-9999', chain_scope: 'chain' })
  await failure.getByRole('button', { name: 'Dismiss' }).click()
  await expect(failure).toHaveCount(0)
  await expect.poll(() => routeState(page)).toEqual({ view: 'graph' })

  // A value that is no reference at all is refused without asking the server.
  const notice = page.locator('.notice')
  await page.goto(graphRoute({ chain: 'not a reference' }))
  await expect(notice).toHaveText(
    'This link names no chain this space can read; the whole space is shown.',
  )
  await expect(page.locator('.flow-node-card').first()).toBeVisible()
  await expect(chip).toHaveCount(0)
  await expect.poll(() => routeState(page)).toEqual({ view: 'graph' })
  expect(asked).toEqual(['MAIN-9999'])
})

test('a chain whose read failed is read again on Retry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  let failing = true
  await page.route('**/api/planning/work-item/chain?*', (route) =>
    failing
      ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' })
      : route.fallback(),
  )
  const failure = page.locator('.chain-failure')
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(failure.locator('.chain-failure-message')).toHaveText(
    'Could not open chain MAIN-264: the server answered with an error. The whole space is shown.',
  )
  await expect(failure).not.toContainText('HTTP')
  failing = false
  await failure.getByRole('button', { name: 'Retry' }).click()
  await expect(failure).toHaveCount(0)
  await expect(page.locator('.graph-chip')).toHaveText('With discoveries · MAIN-264 · 17')
  await expect(page.locator('.flow-node-card')).toHaveCount(10)
})

/**
 * How many cards are drawn under the chrome `selector` names: each card's box
 * as the flow clips it, since what lies past the flow's edge is not drawn.
 */
async function cardsUnder(page: Page, selector: string): Promise<number> {
  return page.evaluate((target) => {
    const box = document.querySelector(target)?.getBoundingClientRect()
    const flow = document.querySelector('.graph-flow')?.getBoundingClientRect()
    if (!box || !flow) return -1
    return [...document.querySelectorAll('.flow-node-card')]
      .map((card) => card.getBoundingClientRect())
      .map((card) => ({
        left: Math.max(card.left, flow.left),
        right: Math.min(card.right, flow.right),
        top: Math.max(card.top, flow.top),
        bottom: Math.min(card.bottom, flow.bottom),
      }))
      .filter(
        (card) =>
          card.right > box.left &&
          card.left < box.right &&
          card.bottom > box.top &&
          card.top < box.bottom,
      ).length
  }, selector)
}

/**
 * Whether the flow and the chrome `selector` names share a pixel. They never
 * should: the chrome stands in strips beside the flow, so no camera can put a
 * node under it.
 */
async function flowMeets(page: Page, selector: string): Promise<boolean> {
  const flow = await page.locator('.graph-flow').boundingBox()
  const box = await page.locator(selector).boundingBox()
  // A box that is not there cannot be shown clear of the flow.
  return (
    !flow ||
    !box ||
    (flow.x < box.x + box.width &&
      box.x < flow.x + flow.width &&
      flow.y < box.y + box.height &&
      box.y < flow.y + flow.height)
  )
}

for (const width of [1440, 1024]) {
  test(`a long chain's bar stays one row and its key lies on the field at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    const { chain, items, edges } = longChainHere()
    await serve(page, chain, items, edges)
    await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
    await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
    const bar = page.locator('.graph-bar')
    const chip = await page.locator('.graph-chip').boundingBox()
    const frontier = await page.locator('.graph-frontier-count').boundingBox()
    // One row: the chip and the frontier count stand side by side.
    expect(
      chip && frontier && Math.abs(chip.y + chip.height / 2 - (frontier.y + frontier.height / 2)),
    ).toBeLessThan(4)
    const before = {
      bar: await bar.boundingBox(),
      field: await page.locator('.graph-flow').boundingBox(),
    }
    // The first framing, at reading zoom on a field far larger than the screen:
    // the controls stand beside the flow, so no card is under them.
    expect(await flowMeets(page, '.graph-controls')).toBe(false)
    expect(await cardsUnder(page, '.graph-controls')).toBe(0)
    // The key is out of sight until its sign is pressed, and opening it moves nothing.
    await expect(page.locator('.graph-legend')).toHaveCount(0)
    await openKey(page)
    expect(await bar.boundingBox()).toEqual(before.bar)
    expect(await page.locator('.graph-flow').boundingBox()).toEqual(before.field)
    await closeKey(page)

    const closed = page.getByRole('switch', { name: 'Draw the closed members of the chain' })
    await closed.click()
    await expect(page.locator('.flow-node-card')).toHaveCount(610, { timeout: 60_000 })
    await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u, { timeout: 60_000 })
    // Throwing the switch moves nothing: not the bar, not the field.
    expect(await bar.boundingBox()).toEqual(before.bar)
    expect(await page.locator('.graph-flow').boundingBox()).toEqual(before.field)
    const key = await openKey(page)
    await expect(key.locator('.graph-legend-state').first()).toHaveText('Done')
    await closeKey(page)
    expect(await cardsUnder(page, '.graph-controls')).toBe(0)

    // The whole of it, zoomed out past reading: an overview by state, framed
    // clear of the controls.
    await page.getByRole('button', { name: 'Fit whole graph', exact: true }).click()
    await expect(page.locator('.flow-node-card.overview')).toHaveCount(610)
    await expect(page.locator('.flow-node-overview').first()).toBeVisible()
    expect(await cardsUnder(page, '.graph-controls')).toBe(0)
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect(page.locator('.flow-node-card.overview')).toHaveCount(610)
  })
}

test('the key names «Done» only once the switch draws the closed members', async ({ page }) => {
  // The long chain above draws a closed member that holds open work, so «Done» is named there
  // before the switch. Here no closed member holds any: none is drawn.
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  const card = (reference: string) =>
    page.locator('.flow-node-card').filter({
      has: page.locator('.flow-node-id').getByText(reference, { exact: true }),
    })
  const closedMembers = items.filter((item) => item.state.is_terminal).map((item) => item.reference)
  expect(closedMembers).toHaveLength(7)
  // An open member is drawn; no closed one is.
  await expect(card('MAIN-1005')).toHaveCount(1)
  for (const reference of closedMembers) await expect(card(reference)).toHaveCount(0)

  // The key names only the states its drawing holds: the open members' two groups, under way
  // and in triage.
  const groupsOf = async () => {
    const key = await openKey(page)
    const groups = await key
      .locator('[data-dimension="work-item-chain-group"]')
      .evaluateAll((entries) => entries.map((entry) => (entry as HTMLElement).dataset.state))
    await closeKey(page)
    return groups
  }
  const open = await groupsOf()
  expect(open).toHaveLength(2)
  expect(new Set(open)).toEqual(new Set(['active', 'triage']))

  // The switch draws the closed members, and the key names their group before the others.
  await page.getByRole('switch', { name: 'Draw the closed members of the chain' }).click()
  for (const reference of closedMembers) await expect(card(reference)).toHaveCount(1)
  expect(await groupsOf()).toEqual(['done', ...open])
})

test('at a phone width the count and the key’s sign take a line under the chip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  const chip = await page.locator('.graph-chip').boundingBox()
  const count = page.locator('.graph-frontier-count')
  await expect(count).toBeInViewport({ ratio: 1 })
  const line = await count.boundingBox()
  const sign = await count.getByRole('button', { name: 'Marks on the graph' }).boundingBox()
  expect(chip && line && line.y - (chip.y + chip.height)).toBeGreaterThanOrEqual(0)
  // The count and its sign share that line.
  expect(
    line && sign && Math.abs(line.y + line.height / 2 - (sign.y + sign.height / 2)),
  ).toBeLessThan(4)

  // Every camera control stands inside the field, none is cut off, and the four
  // keep one row, off the flow.
  const field = await page.locator('.graph-canvas').boundingBox()
  const tops = new Set<number>()
  for (const control of await page.locator('.graph-controls button').all()) {
    const box = await control.boundingBox()
    expect(field && box && box.y + box.height).toBeLessThanOrEqual(
      (field?.y ?? 0) + (field?.height ?? 0),
    )
    expect(field && box && box.x + box.width).toBeLessThanOrEqual(
      (field?.x ?? 0) + (field?.width ?? 0),
    )
    tops.add(Math.round(box?.y ?? -1))
  }
  expect(tops.size).toBe(1)
  expect(await flowMeets(page, '.graph-controls')).toBe(false)

  // By keyboard: the switch, then the key, which stands whole inside the window.
  const closed = page.getByRole('switch', { name: 'Draw the closed members of the chain' })
  const closedMembers = items.filter((item) => item.state.is_terminal)
  const open = await page.locator('.flow-node-card').count()
  await closed.focus()
  await page.keyboard.press('Space')
  await expect(closed).toHaveAttribute('aria-checked', 'true')
  // The sign stands while there is a drawing to explain: the new one has landed.
  await expect(page.locator('.flow-node-card')).toHaveCount(open + closedMembers.length)
  await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy')
  await page.keyboard.press('Tab')
  await expect(count.getByRole('button', { name: 'Marks on the graph' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.graph-legend')).toBeInViewport({ ratio: 1 })
  await closeKey(page)
  await expect(count.getByRole('button', { name: 'Marks on the graph' })).toBeFocused()
})
