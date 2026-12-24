/**
 * A chain read end to end in the built application: the card's section for an
 * goal shaped like MAIN-384, the graph scoped to a chain and back, and the chain held in the address, so a
 * reload, a link and Back come back to the same field.
 *
 * Each test saves what it looked at under its own output folder, so a reader can
 * see the composed result and not only that the assertions held.
 */
import { writeFile } from 'node:fs/promises'

import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

import { installBackend } from './backend.ts'
import {
  asGoal,
  graphRoute,
  largeChainHere,
  longChainHere,
  openChainCard,
  openGoalChain,
  rootFramed,
  routeState,
  serve,
  showOnGraph,
  smallChain,
} from './chainFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'
import { selectView } from './workspacePage.ts'

function shot(info: TestInfo, name: string) {
  return { path: info.outputPath(name), animations: 'disabled' as const }
}

for (const width of [1440, 390]) {
  test(`the card reads a MAIN-384-shaped chain at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 })
    await installBackend(page, { card: asGoal })
    await serve(page, largeChainHere())
    const section = await openGoalChain(page)
    // The heading counts the work, and where it is heading follows the work itself.
    await expect(section.getByRole('heading').first()).toHaveText(/^Chain\s*616$/u)
    const topOf = async (part: string) =>
      await section.locator(part).evaluate((node) => node.getBoundingClientRect().top)
    expect(await topOf('.chain-tree')).toBeLessThan(await topOf('.chain-forecast'))
    await expect(section.locator('.chain-forecast')).toHaveText(
      'New work arrives faster than it closes: to converge, more than 7.6 a day must close',
    )
    await expect(section.locator('.chain-chart')).toHaveCount(0)
    const details = section.getByRole('button', { name: 'Chart and pace' })
    await details.click()
    await expect(section.locator('.chain-pace')).toHaveText('Last 7 days: +53 added, −42 done')
    await expect(section.getByRole('img')).toHaveAttribute('aria-label', /616 now/u)
    await expect(section.locator('.chain-chart')).toBeVisible()
    // Workable is the norm of open work, so no row prints it. A member that
    // waits on an open blocker names what it waits on.
    await expect(section.getByText('Workable')).toHaveCount(0)
    await expect(section.locator('.chain-tree [data-facet="readiness"]')).toContainText([
      'Waiting on',
    ])
    await expectNoSilentClipping(page, `chain tree at ${width}px`)
    await section.screenshot(shot(info, `chain-card-${width}.png`))
    // Only the drawer's body scrolls to bring a row into view; the drawer
    // itself has nothing past its height, so no blank band opens under it.
    await section.locator('tbody tr').last().scrollIntoViewIfNeeded()
    const drawerScroll = await page
      .locator('.drawer')
      .evaluate((drawer) => [drawer.scrollTop, drawer.scrollHeight - drawer.clientHeight])
    expect(drawerScroll).toEqual([0, 0])
  })
}

async function expectGraphTab(page: Page) {
  const card = page.locator('[data-workspace-card]')
  await expect(card).toBeAttached()
  await expect(card).toBeHidden()
  await expect(page.locator('.graph-chip')).toBeVisible()
}

test('Show on graph draws the open part of the chain, its root marked, and the rest on request', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await openChainCard(page)
  await showOnGraph(page)
  const chip = page.locator('.graph-chip')
  // The chip counts the whole chain; the field draws the root and the 9 open members.
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await expect(page.locator('.flow-node-card')).toHaveCount(10)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  const closed = page.getByRole('switch', { name: 'Draw the closed members of the chain' })
  await expect(closed).toHaveText('Closed · 7')
  await expect(closed).toHaveAttribute('aria-checked', 'false')
  const root = page.getByRole('button', { name: /^MAIN-264 .* · chain root$/u })
  await expect(root).toHaveCount(1)
  await expect(root.locator('.flow-node-root')).toHaveText('root')
  // The card made way for the graph it asked for, and the root is in the frame.
  await expectGraphTab(page)
  expect(await rootFramed(page)).toBe(true)
  // Its children are filed under the root, which the chip already names. A member filed under
  // a goal outside the chain draws the mark: `tests/components/graphChainScope.spec.ts`.
  await expect(page.locator('.flow-node-goal')).toHaveCount(0)
  await expect(page.locator('.flow-node-card.recessed')).toHaveCount(0)
  await page.locator('.graph').screenshot(shot(info, 'chain-graph-default.png'))

  await closed.click()
  // Every member and the root, closed work recessed.
  await expect(page.locator('.flow-node-card')).toHaveCount(17)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  await expect(page.locator('.flow-node-card.recessed')).toHaveCount(7)
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await page.locator('.graph').screenshot(shot(info, 'chain-graph-closed.png'))

  await chip.click()
  await expect(chip).toHaveCount(0)
  // The whole space again: every open item in its frame, so nothing is left out
  // and there is no switch to draw what is.
  await expect(page.getByRole('switch', { name: 'Draw items with no links' })).toHaveCount(0)
  await expect(page.locator('.graph:not([aria-busy])')).toHaveCount(1)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  await expect(page.locator('.flow-node-root')).toHaveCount(0)
  await page.locator('.graph').screenshot(shot(info, 'space-graph-linked-only.png'))
})

test('the chain is held in the address: a reload keeps it, and leaving removes it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await openChainCard(page)
  await showOnGraph(page)
  const chip = page.locator('.graph-chip')
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await expect
    .poll(() => routeState(page))
    .toEqual({
      view: 'graph',
      chain: 'MAIN-264',
      chain_scope: 'chain',
    })
  await expectGraphTab(page)

  await page.reload()
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await expect(page.locator('.flow-node-card')).toHaveCount(10)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  // A reload frames the root again, as entering from the card did.
  expect(await rootFramed(page)).toBe(true)

  // The closed switch is in the address too, and a reload keeps it.
  await page.getByRole('switch', { name: 'Draw the closed members of the chain' }).click()
  await expect
    .poll(() => routeState(page))
    .toEqual({
      view: 'graph',
      chain: 'MAIN-264',
      chain_scope: 'chain',
      closed: true,
    })
  await page.reload()
  await expect(page.locator('.flow-node-card')).toHaveCount(17)
  await expect(
    page.getByRole('switch', { name: 'Draw the closed members of the chain' }),
  ).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('switch', { name: 'Draw the closed members of the chain' }).click()
  await expect
    .poll(() => routeState(page))
    .toEqual({
      view: 'graph',
      chain: 'MAIN-264',
      chain_scope: 'chain',
    })

  // Another view keeps the chain: the board draws only its members and root,
  // and carries the same chip to leave it.
  await selectView(page, 'Kanban')
  const kept = { view: 'kanban', chain: 'MAIN-264', chain_scope: 'chain' }
  await expect.poll(() => routeState(page)).toEqual(kept)
  await expect(page.locator('.workspace-chip')).toHaveText('With discoveries · MAIN-264 · 17')
  await expect(page.locator('.work-item-board [data-reference]')).toHaveCount(17)
  await page.locator('.workspace-chip').click()
  await expect.poll(() => routeState(page)).toEqual({ view: 'kanban' })
  await selectView(page, 'Graph')
  await expect(page.locator('.graph:not([aria-busy])')).toHaveCount(1)
  await expect(chip).toHaveCount(0)

  // Back in the chain from a link, the chip is the other way out.
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await chip.click()
  await expect(chip).toHaveCount(0)
  await expect.poll(() => routeState(page)).toEqual({ view: 'graph' })
})

test('Back and Forward land on the field the address names', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  const section = await openChainCard(page)
  const cardAddress = page.url()
  await showOnGraph(page)
  const chip = page.locator('.graph-chip')
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await expectGraphTab(page)
  const graphAddress = page.url()

  await page.goBack()
  await expect(page).toHaveURL(cardAddress)
  await expect(section).toBeVisible()
  await expect(chip).toBeHidden()
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')
  await page.goForward()
  await expect(page).toHaveURL(graphAddress)
  await expectGraphTab(page)
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 17')

  // Leaving by the chip replaces the place rather than adding one, as a view
  // switch does, so Back is the card that was open before it.
  await chip.click()
  await expect(chip).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(cardAddress)
  await expect(section).toBeVisible()
  await expect(chip).toHaveCount(0)
})

test('a long chain opened from a link draws its open part, and all of it on request', async ({
  page,
}, info) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const { chain, items, edges } = longChainHere()
  await serve(page, chain, items, edges)
  const timings: string[] = []
  const started = Date.now()
  await page.goto(graphRoute({ chain: 'MAIN-264', chain_scope: 'chain' }))
  const chip = page.locator('.graph-chip')
  await expect(chip).toHaveText('With discoveries · MAIN-264 · 610')
  // The root, the 120 open members, the closed goal three of them are under and
  // the goal that closed with all of its work.
  await expect(page.locator('.flow-node-card')).toHaveCount(123)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  timings.push(`default, 123 nodes: link to settled ${Date.now() - started} ms`)
  const whole = page.getByRole('button', { name: 'Fit whole graph' })
  await page.locator('.graph').screenshot(shot(info, 'long-chain-default.png'))
  await whole.click()
  await page.locator('.graph').screenshot(shot(info, 'long-chain-default-whole.png'))

  const closed = page.getByRole('switch', { name: 'Draw the closed members of the chain' })
  await expect(closed).toHaveText('Closed · 487')
  let toggled = Date.now()
  await closed.click()
  await expect(page.locator('.flow-node-card')).toHaveCount(610, { timeout: 60_000 })
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u, { timeout: 60_000 })
  timings.push(`closed shown, 610 nodes: switch to settled ${Date.now() - toggled} ms`)
  await page.locator('.graph').screenshot(shot(info, 'long-chain-closed.png'))
  await whole.click()
  await page.locator('.graph').screenshot(shot(info, 'long-chain-closed-whole.png'))

  toggled = Date.now()
  await closed.click()
  await expect(page.locator('.flow-node-card')).toHaveCount(123)
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  timings.push(`closed hidden again, 123 nodes: switch to settled ${Date.now() - toggled} ms`)
  // Kept beside the screenshots, so a reader sees what the change cost and saved.
  await writeFile(info.outputPath('timings.txt'), timings.join('\n'))
})
