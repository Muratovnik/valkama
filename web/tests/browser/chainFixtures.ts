/**
 * The chains the browser suite serves, built into this suite's space: a small
 * one that draws legibly, the card's large one renamed into the space, and the
 * unit fixture's long one filed in it; and `serve`, which answers for them.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { chainResponse } from '../fixtures/chain.ts'
import { installBackend } from './backend.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { smallChain, withChain } from './served/chains.ts'
import { spaceAnswer } from './servedAnswers.ts'

type Card = Exclude<Parameters<typeof installBackend>[1], undefined>['card']
/** An accepted open goal: no state of its own, what it derives instead, and no holder. */
export const asGoal: Card = (read) => ({
  ...read,
  kind: 'goal',
  state: null,
  container_state: 'in_progress',
  claim_ref: '',
  claim_state: null,
  claim: null,
})

type Chain = Parameters<typeof chainResponse>[0]

/** The same work read as the root's contents: what stands under it at any depth. */
export function contentsOf(chain: Chain): Chain {
  const under = new Set([chain.root.reference])
  const within = ({ parent_reference: parent }: { parent_reference: string | null }) =>
    parent !== null && under.has(parent)
  let size = 0
  while (size !== under.size) {
    size = under.size
    for (const member of chain.members) if (within(member)) under.add(member.reference)
  }
  const members = chain.members.filter((member) => within(member))
  const open = members.filter((member) => member.open).length
  return {
    ...chain,
    root: { ...chain.root, totals: { ...chain.root.totals, tree: members.length } },
    scope: 'tree',
    members,
    total: members.length,
    open,
    closed: members.length - open,
    workable: members.filter((member) => member.workable).length,
    by_category: {},
    by_container_state: {},
    by_project: [],
    edges: [],
    origins: chain.origins.filter((origin) => within(origin)),
    series: [],
    recent: { days: 7, created: 0, closed: 0, trend: 'steady' },
  }
}

/**
 * Answer the chain endpoint with `chain`, or with its contents where those are asked, and the space's read with this suite's
 * space plus the items and links a chain needs that the space does not hold.
 */
export async function serve(
  page: Page,
  chain: unknown,
  extraItems: unknown[] = [],
  extraLinks: unknown[] = [],
) {
  const whole = chain as Chain
  const tree = whole.scope === 'chain' ? contentsOf(whole) : whole
  const answers = {
    chain: { ...whole, root: { ...whole.root, totals: { ...tree.root.totals } } },
    tree,
  }
  await page.route('**/api/planning/work-item/chain?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scope')
    return route.fulfill({ json: chainResponse(scope === 'tree' ? answers.tree : answers.chain) })
  })
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(
      spaceAnswer(new URL(route.request().url()).searchParams, withChain(extraItems, extraLinks)),
    ),
  )
}

/**
 * Open the card's Relations tab from the keys: a press would leave the pointer's modality behind
 * for a check of what keyboard focus draws.
 */
export async function showChain(page: Page) {
  await page
    .locator('.drawer')
    .getByRole('tab', { name: /^(?:Relations|Связи)$/u })
    .focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.drawer section.chain')).toBeVisible()
}

/** The card of the suite's item on its Relations tab, or on the graph's, and the chain section on it. */
export async function openChainCard(page: Page, view?: 'graph') {
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
      ...(view ? { state: { view } } : {}),
    }),
  )
  await showChain(page)
  const section = page.locator('.drawer section.chain')
  await expect(section).toBeVisible()
  return section
}

/**
 * Turns a goal's section, from the keys, to the work found from its contents: the branch map.
 * The choice is found by its name in either language.
 */
export async function withDiscoveries(page: Page) {
  const section = page.locator('.drawer section.chain')
  await section.getByRole('radio', { name: /^(?:With discoveries|С находками)$/u }).press('Space')
  await expect(section.locator('.branch-map')).toBeVisible()
  return section
}

/** The chain section of a goal's card (`asGoal`) with its discoveries: the branch map leads it. */
export async function openGoalChain(page: Page) {
  await openChainCard(page)
  return withDiscoveries(page)
}

/** A goal's card over the small chain, served and open on its discoveries. */
export async function smallGoalChain(page: Page) {
  await installBackend(page, { card: asGoal })
  const { chain, edges, items } = smallChain()
  await serve(page, chain, items, edges)
  return openGoalChain(page)
}

/** Opens the chain on the graph: from a goal's section, or from the heading of a task's links. */
export async function showOnGraph(page: Page) {
  await page.locator('.drawer').getByRole('button', { name: 'Show on graph' }).click()
}

/** What the address's module state says, decoded. */
export function routeState(page: Page): Record<string, unknown> {
  const encoded = new URL(page.url()).searchParams.get('state')
  return encoded === null
    ? {}
    : (JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>)
}

/** The space's graph, at an address naming `state` beside the graph view. */
export function graphRoute(state: Record<string, string>) {
  return serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    state: { view: 'graph', ...state },
  })
}

/** Whether the chain's root lies wholly inside the graph's field, as drawn. */
export async function rootFramed(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const root = document.querySelector('.flow-node-card.root')?.getBoundingClientRect()
    const field = document.querySelector('.graph-flow')?.getBoundingClientRect()
    return Boolean(
      root &&
      field &&
      root.left >= field.left &&
      root.right <= field.right &&
      root.top >= field.top &&
      root.bottom <= field.bottom,
    )
  })
}

/** Along the map's raised runs until the tip names a task under way. */
export async function pointAtWorkUnderWay(page: Page, section: Locator, word: Locator) {
  for (const run of await section.locator('.branch-map-run.raised').all()) {
    const box = await run.boundingBox()
    if (!box) continue
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await new Promise((done) => setTimeout(done, 100))
    if (await word.count()) return
  }
}

/** A chain whose every member is under `title`, so whichever the pointer lands on says it. */
export function retitledChain<Value>(chain: Value, title: string): Value {
  return JSON.parse(
    JSON.stringify(chain).replaceAll(/"title":"[^"]*"/gu, `"title":${JSON.stringify(title)}`),
  ) as Value
}

export { largeChainHere, longChainHere, smallChain } from './served/chains.ts'
