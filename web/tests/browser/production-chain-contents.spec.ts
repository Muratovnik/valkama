import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { chainResponse } from '../fixtures/chain.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { asGoal, contentsOf, routeState, serve, showChain, smallChain } from './chainFixtures.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

/**
 * A goal's card reads first what the goal holds: the counts by state, then its stages and
 * tasks as the tree of rows, a stage with open work open and one with none folded. The
 * toggle turns it to what the work grew into, and back.
 */

const ROOT = workItemRef.reference
const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`

const DONE = { key: 'done', name: 'Done', category: 'completed', is_terminal: true } as const
const READY = { key: 'ready', name: 'Ready', category: 'ready', is_terminal: false } as const
const DEV = { key: 'dev', name: 'Development', category: 'active', is_terminal: false } as const

function member(number: number, parent: string, overrides: Record<string, unknown> = {}) {
  return {
    work_item_id: id(number),
    reference: `MAIN-${number}`,
    title: `Contents item ${number}`,
    kind: 'task',
    state: DEV,
    open: true,
    container_state: null,
    claim_ref: '',
    claim_state: null,
    parent_reference: parent,
    created_at: '2026-10-20T10:00:00Z',
    closed_at: null,
    workable: false,
    queue_order: null,
    ...overrides,
  }
}

const done = (number: number, parent: string) =>
  member(number, parent, { state: DONE, open: false, closed_at: '2026-10-29T10:00:00Z' })
const stage = (number: number, derived: string) =>
  member(number, ROOT, { kind: 'stage', state: null, container_state: derived })

/** The goal's contents: a stage under way, a finished one, and a task of its own. */
function contents() {
  const members = [
    stage(1501, 'in_progress'),
    member(1502, 'MAIN-1501', { claim_ref: 'codex (session 1baa03d7)', claim_state: 'live' }),
    done(1503, 'MAIN-1501'),
    stage(1504, 'awaiting_confirmation'),
    done(1505, 'MAIN-1504'),
    member(1506, ROOT, { title: 'A task of the goal’s own, its title long enough to clip' }),
  ]
  const { chain } = smallChain()
  return {
    ...chain,
    root: { ...chain.root, totals: { chain: 16, tree: members.length } },
    scope: 'tree',
    total: members.length,
    closed: 2,
    open: members.length - 2,
    workable: 0,
    by_category: { active: 2, completed: 2 },
    by_container_state: { in_progress: 1, awaiting_confirmation: 1 },
    // One of the four tasks changes both projects and counts in each; one names none.
    by_project: [
      { project_id: 'alpha', display_name: 'Alpha', count: 2 },
      { project_id: 'beta', display_name: 'Beta', count: 2 },
      { project_id: null, display_name: null, count: 1 },
    ],
    origins: [],
    members,
    edges: [],
  }
}

/** Answer each chain read by its scope, and record the scopes asked. */
async function serveBoth(page: Page, tree: unknown = contents()) {
  const asked: string[] = []
  await page.route('**/api/planning/work-item/chain?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scope') ?? ''
    asked.push(scope)
    return route.fulfill({
      json: chainResponse((scope === 'tree' ? tree : smallChain().chain) as never),
    })
  })
  return asked
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`a goal says what is left and what is in the way as its card opens at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height })
    await installBackend(page, { card: asGoal })
    const tree = contents()
    await serveBoth(page, {
      ...tree,
      edges: [
        {
          from: id(265),
          to: id(1502),
          kind: 'blocks',
          reference: 'MAIN-265',
          state_name: 'Development',
          state_category: 'active',
          is_terminal: false,
          state_unavailable: null,
        },
      ],
    })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      }),
    )
    const answer = page.locator('[data-goal-answer="answered"]')
    // A task blocked by an item outside the goal, and a stage whose finished work waits to be confirmed.
    await expect(answer.locator('[data-part]')).toHaveText([
      '2 of 4 tasks open',
      'nothing to start',
      '2 tasks are waiting',
      'MAIN-265 is in the way, holding 1 task',
    ])
    await expect(answer).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await answer.evaluate((line) => line.scrollWidth - line.clientWidth)).toBe(0)
    // Above the properties, of which an unblocked item's first is its priority.
    const named = page.locator('.drawer').getByText('Priority', { exact: true })
    const [line, first] = [await answer.boundingBox(), await named.boundingBox()]
    expect(first?.y).toBeGreaterThan((line?.y ?? Infinity) + (line?.height ?? 0))
    await page.screenshot(shot(info, `goal-answer-${width}.png`))

    // The named item is the link a number is anywhere on the card.
    await expect(answer.getByRole('link', { name: 'MAIN-265' })).toHaveAttribute(
      'href',
      /MAIN-265/u,
    )
    await answer.getByRole('button', { name: '2 of 4 tasks open' }).press('Enter')
    await expect(page.getByRole('tab', { name: 'Relations' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const section = page.locator('.drawer [data-section="chain"]')
    await expect(section).toBeFocused()
    await expect(
      section
        .getByRole('treegrid', { name: `Contents of ${ROOT}` })
        .locator('tbody tr')
        .first(),
    ).toBeInViewport()
  })
}

for (const width of [1280, 390]) {
  test(`a waiting row says in whole what it waits for at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await installBackend(page, { card: asGoal })
    const blocked = member(1507, ROOT, { state: READY })
    const tree = contents()
    await serveBoth(page, {
      ...tree,
      root: { ...tree.root, totals: { chain: 17, tree: 7 } },
      total: 7,
      open: 5,
      by_category: { ...tree.by_category, ready: 1 },
      members: [...tree.members, blocked],
      edges: [
        {
          from: id(265),
          to: blocked.work_item_id,
          kind: 'blocks',
          reference: 'MAIN-1265',
          state_name: 'Development',
          state_category: 'active',
          is_terminal: false,
          state_unavailable: null,
        },
      ],
    })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      }),
    )
    await showChain(page)
    const waits = page.locator('.drawer tr[data-reference="MAIN-1507"] .tree-state .facet-word')
    await expect(waits).toContainText('MAIN-1265')
    // The number is the answer, so no width of the column cuts it.
    expect(await waits.evaluate((word) => word.scrollWidth - word.clientWidth)).toBe(0)
  })
}

for (const width of [1280, 390]) {
  test(`a goal's card opens on its contents as a tree at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await installBackend(page, { card: asGoal })
    const asked = await serveBoth(page)
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      }),
    )
    await showChain(page)
    const section = page.locator('.drawer [data-section="chain"]')
    const tree = section.getByRole('treegrid', { name: `Contents of ${ROOT}` })
    await expect(tree).toBeVisible()
    expect(asked).toEqual(['tree'])
    await expect(section.getByRole('radio', { name: 'Contents' })).toBeChecked()

    // The counts are the read's: two tasks under way and two done; one stage under way, one done.
    await expect(section.locator('[data-counts="category"] [data-count]')).toHaveText([
      /In progress\s*2/u,
      /Done\s*2/u,
    ])
    await expect(section.locator('[data-counts="container"] [data-count]')).toHaveCount(2)
    await expect(section.locator('[data-counts="project"] [data-count]')).toHaveText([
      /Alpha\s*2/u,
      /Beta\s*2/u,
      /no project\s*1/u,
    ])

    const rows = tree.locator('tbody tr')
    await expect(rows).toHaveCount(5)
    expect(await rows.evaluateAll((all) => all.map((row) => row.dataset.reference))).toEqual([
      'MAIN-1504',
      'MAIN-1501',
      'MAIN-1503',
      'MAIN-1502',
      'MAIN-1506',
    ])
    await expect(tree.locator('tr[data-reference="MAIN-1501"]')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(tree.locator('tr[data-reference="MAIN-1502"]')).toHaveAttribute('aria-level', '2')

    // The finished stage opens from the keys: one Tab stop, ↓ to it, → opens it.
    const finished = tree.locator('tr[data-reference="MAIN-1504"]')
    await expect(finished).toHaveAttribute('aria-expanded', 'false')
    await finished.focus()
    await page.keyboard.press('ArrowRight')
    await expect(finished).toHaveAttribute('aria-expanded', 'true')
    await expect(tree.locator('tr[data-reference="MAIN-1505"]')).toBeVisible()

    // Nothing in the section runs past its edge, the long title included.
    // A row's ground alone goes past it, by its inset.
    const past = await section.evaluate((node) => {
      const edge = node.getBoundingClientRect().right
      const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      const found: string[] = []
      while (words.nextNode()) {
        const parent = words.currentNode.parentElement
        if (!words.currentNode.textContent?.trim()) continue
        if (!parent || parent.closest('.visually-hidden')) continue
        if (parent.getBoundingClientRect().right > edge + 0.5) found.push(parent.outerHTML)
      }
      return found
    })
    expect(past).toEqual([])
    const title = tree.locator('tr[data-reference="MAIN-1506"] .tree-title')
    const [titleBox, rowBox] = await Promise.all([
      title.boundingBox(),
      tree.locator('tr[data-reference="MAIN-1506"]').boundingBox(),
    ])
    expect((titleBox?.x ?? 0) + (titleBox?.width ?? 0)).toBeLessThanOrEqual(
      (rowBox?.x ?? 0) + (rowBox?.width ?? 0),
    )
    // A row says the state and the client at work on it, as the list's row does.
    const held = tree.locator('tr[data-reference="MAIN-1502"] .tree-state')
    await expect(held).toContainText('Development')
    await expect(held.locator('[data-facet="holder"]')).toBeVisible()
    await expect(
      tree.locator('tr[data-reference="MAIN-1506"] .tree-state [data-facet="holder"]'),
    ).toHaveCount(0)

    // The toggle turns to the chain, a tree of its own name, and back.
    await section.getByRole('radio', { name: 'With discoveries' }).click()
    await expect(
      section.getByRole('treegrid', { name: `Work of ${ROOT} with discoveries` }),
    ).toBeVisible()
    await expect(tree).toHaveCount(0)
    await section.getByRole('radio', { name: 'Contents' }).click()
    await expect(tree).toBeVisible()
    expect(asked).toEqual(['tree', 'chain', 'tree'])
  })
}

for (const width of [1440, 390]) {
  test(`returning from discoveries restores the contents list at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page, { card: asGoal })
    const { chain, items, edges } = smallChain()
    await serve(page, chain, items, edges)
    const asked = await serveBoth(page, contentsOf(chain as never))
    const state = { view: 'list', query: ROOT, chain: ROOT, chain_scope: 'tree', closed: true }
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state }))
    const row = page.locator(`.list-open[data-reference="${ROOT}"]`)
    const chip = page.locator('.workspace-chip')
    const counts = page.locator('.workspace-figures')
    await expect(chip).toHaveText('Contents · MAIN-264 · 7')
    await expect(counts).toContainText('1 of 3 open')
    await row.press('Enter')
    await showChain(page)
    const section = page.locator('.drawer [data-section="chain"]')
    await section.getByRole('radio', { name: 'With discoveries' }).click()
    await section.getByRole('button', { name: 'Show on graph' }).click()
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    expect(routeState(page).chain_scope).toBe('chain')
    await expect(page.locator('.graph-chip')).toHaveText('With discoveries · MAIN-264 · 17')
    await expect(counts).toContainText('1 of 10 open')
    const back = page.locator('.workspace-return')
    await expect(back).toBeInViewport({ ratio: 1 })
    await page.screenshot(shot(info, `discoveries-${width}.png`))
    const before = asked.length
    await back.click()
    await expect.poll(() => routeState(page)).toEqual(state)
    await expect(row).toBeFocused()
    await expect(chip).toHaveText('Contents · MAIN-264 · 7')
    await expect(counts).toContainText('1 of 3 open')
    expect(asked.slice(before)).toContain('tree')
    await page.screenshot(shot(info, `contents-restored-${width}.png`))
  })
}
