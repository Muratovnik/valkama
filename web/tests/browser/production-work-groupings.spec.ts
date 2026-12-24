/**
 * The Work views' groupings, order and new filter conditions in the built application,
 * at the widths the screens were drawn for: the board at a desk's and a phone's, the list
 * at a laptop's too.
 *
 * The board groups by goal, by stage or by project, and a tile under a stage names it on
 * its second line; the list groups by project as rows that fold; the sort dialog orders the
 * work, and a reload keeps the order; the filter keeps work waiting for my answer, work of
 * another space or none of it, a project's work and a goal's subtree. Each is read from the
 * screen, and the screen is held to its edge.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { BACKLOG, boardSpace, LONG_GOAL } from './boardFixtures.ts'
import { openBoard, routeState, shot, tiles } from './boardPage.ts'
import { expectFilters, openPanel, resetFilters } from './filterPage.ts'
import { brief, serveSpace, stateOf } from './longSpace.ts'
import { expectNoSilentClipping } from './overflow.ts'
import {
  blockedFullWorkItem,
  blockedWorkItem,
  dataScopeId,
  identity,
  planningSpace,
  projectId,
  shellSpaceFor,
  spaceRef,
} from './planningFixtures.ts'
import { emptyBoardFor, planningReadFor } from './planningReadFixture.ts'
import { openSpace, WORDS } from './savedViewsPage.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { chooseGrouping, visibleCard } from './workspacePage.ts'

const BETA = 'beta-project'
const named = (id: string, name: string) => ({
  project_id: id,
  display_name: name,
  source: 'named',
})

const alpha = { key: 'ALPHA', name: 'Alpha space' }
const destination = { ...spaceRef, space_key: alpha.key }
const shared = {
  ...blockedWorkItem,
  work_item_id: identity(443),
  planning_space_id: identity(801),
  reference: 'ALPHA-443',
  number: 443,
  title: 'Work of another space',
  state: BACKLOG,
  projects: [named(projectId, 'Example Project')],
}

/**
 * The board's space and four more: a stage under the long goal, a task under that stage, a
 * task naming two projects whose question waits for the answer, and a card of another space.
 */
function groupedSpace() {
  const [goal, task] = boardSpace()
  if (!goal || !task) throw new Error('the board space lost its goal')
  const stage = {
    ...goal,
    work_item_id: '00000000-0000-4000-8000-000000000440',
    reference: 'MAIN-440',
    number: 440,
    title: 'A stage of the goal',
    kind: 'stage' as const,
    parent_id: goal.work_item_id,
  }
  const card = (number: number, extra: Record<string, unknown>) => ({
    ...task,
    work_item_id: `00000000-0000-4000-8000-000000000${number}`,
    reference: `MAIN-${number}`,
    number,
    parent_id: null,
    ...extra,
  })
  return [
    ...boardSpace(),
    stage,
    card(441, {
      title: 'Work under the stage',
      parent_id: stage.work_item_id,
      // In progress, beside the stage: the goal's backlog already shows all the tiles it holds.
      state: goal.state,
      projects: [named(projectId, 'Example Project')],
    }),
    card(442, {
      title: 'Work waiting for my answer',
      projects: [named(projectId, 'Example Project'), named(BETA, 'Beta Project')],
      workable: false,
      withheld: ['question'],
      created_at: '2026-11-01T10:00:00Z',
    }),
    { ...shared, comment_count: 0, queue_order: null, other_space: alpha },
  ]
}

/** The read of the space answers with the grouped space and a second project bound to it. */
async function serveGrouped(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page, {
    contextSpaces: [shellSpaceFor(spaceRef), { ...shellSpaceFor(destination), name: alpha.name }],
  })
  await page.route('**/api/planning?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('space_key') === alpha.key) {
      const board = emptyBoardFor(alpha.key, alpha.name)
      const planning_space = {
        ...board.planning_space,
        planning_space_id: shared.planning_space_id,
      }
      return route.fulfill({
        json: {
          ...board,
          planning_space,
          planning_spaces: [
            { ...board.planning_spaces[0], ...planning_space, work_items: 1, open: 1 },
          ],
          work_items: [{ ...shared, comment_count: 0, queue_order: null }],
        },
      })
    }
    const response = planningReadFor(query)
    if (
      response.status === 200 &&
      'work_items' in response.body &&
      query.get('data_scope_id') === dataScopeId
    ) {
      response.body.work_items = [...response.body.work_items, ...(groupedSpace() as never[])]
      response.body.planning_space = {
        ...planningSpace,
        projects: [
          ...planningSpace.projects,
          { project_id: BETA, display_name: 'Beta Project', root: 'C:/beta', default: false },
        ],
      } as never
    }
    return route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: JSON.stringify(response.body),
    })
  })
}

/** The references the stage draws now, sorted. */
const drawn = (page: Page) =>
  page
    .locator('.workspace-stage [data-reference]')
    .evaluateAll((nodes) =>
      [...new Set(nodes.map((node) => (node as HTMLElement).dataset.reference))].toSorted(
        (a = '', b = '') => a.localeCompare(b),
      ),
    )

const laneNames = (page: Page) =>
  page.locator('.board-lane').evaluateAll((nodes) => nodes.map((node) => node.ariaLabel ?? ''))

async function openSorting(page: Page) {
  await page.getByRole('button', { name: /^Sort:/u }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Sort', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.getByRole('menu')).toHaveCount(0)
  return dialog
}

/** A value of the filter's menu: a condition at once, or a facet's value through its step. */
async function filterBy(page: Page, value: string, facet?: string) {
  await page.getByRole('combobox', { name: WORDS.en.filter }).press('ArrowDown')
  if (facet) await page.getByRole('option', { name: facet, exact: true }).click()
  await page.getByRole('option', { name: value }).first().click()
  await page.keyboard.press('Escape')
}

for (const width of [1280, 390]) {
  test(`the board groups by goal, stage and project at ${width}px`, async ({ page }, info) => {
    await serveGrouped(page, width)
    await openSpace(page, undefined, { group: 'goal' })
    // By goal: work under a stage stands in the goal's lane and names the stage under its title.
    await expect(page.locator('.tile-stage')).toHaveText('Stage MAIN-440 · A stage of the goal')
    expect(await laneNames(page)).toContain('No goal')
    expect(await laneNames(page)).toContain('Space ALPHA · Alpha space')
    await page.screenshot(shot(info, `board-goal-${width}.png`))

    await chooseGrouping(page, 'By stage')
    expect(routeState(page).group).toBe('stage')
    expect(await laneNames(page)).toContain(`${LONG_GOAL} › A stage of the goal`)
    await expect(page.locator('.tile-stage')).toHaveCount(0)
    await page.screenshot(shot(info, `board-stage-${width}.png`))

    await chooseGrouping(page, 'By project')
    expect(await laneNames(page)).toEqual([
      'Example Project',
      'Beta Project',
      'Several projects',
      'No project',
    ])
    await page.screenshot(shot(info, `board-project-${width}.png`))
    await page.reload()
    await expect
      .poll(() => laneNames(page))
      .toEqual(['Example Project', 'Beta Project', 'Several projects', 'No project'])
    await expectNoSilentClipping(page, 'the Work header', '.workspace-head')
    const original = page.url()
    await page.route('**/api/modules/planning/work-item?*', (route) => {
      const query = new URL(route.request().url()).searchParams
      expect(Object.fromEntries(query)).toMatchObject({ ...destination, reference: 'ALPHA-443' })
      return route.fulfill({
        json: itemAnswer(
          { kind: 'space', space_ref: destination },
          { space_ref: destination, reference: shared.reference },
          { ...blockedFullWorkItem, ...shared, links: [], description: 'Read in Alpha.' },
        ),
      })
    })
    const tile = page.getByRole('button', { name: 'ALPHA-443 Work of another space', exact: true })
    await tile.click()
    await expect(visibleCard(page).getByText('Read in Alpha.', { exact: true })).toBeVisible()
    await page
      .locator('[data-workspace-tabs]')
      .getByRole('button', { name: 'Close ALPHA-443 · Work of another space', exact: true })
      .click()
    await expect(tile).toBeVisible()
    await expect(page).toHaveURL(original)
    expect(routeState(page).group).toBe('project')
  })

  test(`the filter keeps what its new conditions and facets say at ${width}px`, async ({
    page,
  }, info) => {
    await serveGrouped(page, width)
    await openSpace(page)
    await page.getByRole('combobox', { name: WORDS.en.filter }).press('ArrowDown')
    await page.screenshot(shot(info, `filter-menu-${width}.png`))
    await page.keyboard.press('Escape')

    await filterBy(page, 'Waiting for my answer')
    expect(await drawn(page)).toEqual(['MAIN-442'])
    await resetFilters(page).click()

    await filterBy(page, 'Beta Project', 'Project')
    expect(await drawn(page)).toEqual(['MAIN-442'])
    expect(routeState(page).proj).toBe(BETA)
    await resetFilters(page).click()

    await filterBy(page, 'MAIN-440 · A stage of the goal', 'Goal or stage')
    // The matching stage stands above the columns, its work inside them.
    expect(await drawn(page)).toEqual(['MAIN-440', 'MAIN-441'])
    await expect(page.locator('.board-match[data-reference="MAIN-440"]')).toBeVisible()
    await expect(page.locator('.work-item-board [data-reference="MAIN-441"]')).toBeVisible()
    await page.screenshot(shot(info, `filter-goal-${width}.png`))
    await resetFilters(page).click()

    await filterBy(page, 'From another space')
    expect(await drawn(page)).toEqual(['ALPHA-443'])
    // Shut out in the panel, it keeps every card of another space out instead.
    const panel = await openPanel(page)
    const elsewhere = panel.getByRole('button', { name: /^From another space(?:, excluded)?$/u })
    await expect(elsewhere).toHaveAttribute('aria-pressed', 'true')
    await elsewhere.click()
    await expect(elsewhere).toHaveAccessibleName('From another space, excluded')
    await panel.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(page.locator('[data-reference="ALPHA-443"]')).toHaveCount(0)
    expect(routeState(page).elsewhere).toBe('%-other')
    await page.reload()
    await expectFilters(page, 1)
    await expect.poll(() => drawn(page)).toContain('MAIN-442')
    expect(await drawn(page)).not.toContain('ALPHA-443')
    await openPanel(page)
    await expect(elsewhere).toHaveAccessibleName('From another space, excluded')
  })
}

for (const width of [1280, 1024, 390]) {
  test(`the list groups by project and keeps its order across a reload at ${width}px`, async ({
    page,
  }, info) => {
    await serveGrouped(page, width)
    await openSpace(page, undefined, { view: 'list' })
    await chooseGrouping(page, 'By project')
    const groups = page.locator('tbody tr[data-id^="group:"] .list-group-name')
    await expect(groups).toHaveText([
      'Example Project',
      'Beta Project',
      'Several projects',
      'No project',
    ])
    await page.screenshot(shot(info, `list-project-${width}.png`))

    // A group folds from the keyboard as a goal's row does, and opens again.
    const several = page.locator('tbody tr[data-id="group:projects:several"]')
    await several.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(several).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('tbody tr[data-reference="MAIN-442"]')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(several).toHaveAttribute('aria-expanded', 'true')

    await chooseGrouping(page, 'No grouping')
    const sorting = await openSorting(page)
    await sorting.getByRole('combobox', { name: 'Sort by' }).click()
    await page.getByRole('option', { name: 'Created', exact: true }).click()
    await sorting.getByRole('combobox', { name: 'Direction' }).click()
    await page.getByRole('option', { name: 'Newest first', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(sorting).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Sort: Created', exact: true })).toBeFocused()
    expect(routeState(page)).toMatchObject({ view: 'list', sort: 'created', desc: true })
    const first = page.locator('tbody .list-open').first()
    await expect(first).toHaveText('MAIN-442')
    await page.reload()
    await expect(first).toHaveText('MAIN-442')
    await expect(page.getByRole('button', { name: 'Sort: Created', exact: true })).toBeVisible()
    await expectNoSilentClipping(page, 'the Work header', '.workspace-head')
  })
}

test('sorting changes order within a group and filtering changes its members', async ({ page }) => {
  await installBackend(page)
  const shared = { projects: [named(projectId, 'Example Project')] }
  await serveSpace(page, [
    brief(110, stateOf(1), {
      ...shared,
      title: 'Backfill',
      priority: 'low',
      created_at: '2026-03-01T10:00:00Z',
    }),
    brief(111, stateOf(1), {
      ...shared,
      title: 'Release',
      priority: 'urgent',
      created_at: '2026-03-02T10:00:00Z',
    }),
    brief(112, stateOf(1), { title: 'Inventory' }),
  ])
  await openBoard(page, { group: 'none', sort: 'created' })
  const board = page.locator('.work-item-board')
  await expect(board.locator('li[data-reference]')).toHaveCount(3)
  await chooseGrouping(page, 'By project')
  const project = page.locator('[data-lane][aria-label="Example Project"]')
  await expect.poll(() => tiles(project)).toEqual(['MAIN-110', 'MAIN-111'])
  const sorting = await openSorting(page)
  const order = sorting.getByRole('combobox', { name: 'Sort by' })
  await expect(order).toContainText('Created')
  await order.click()
  await page.getByRole('option', { name: 'Priority', exact: true }).click()
  const direction = sorting.getByRole('combobox', { name: 'Direction' })
  await expect(direction).toContainText('Highest first')
  await expect.poll(() => tiles(project)).toEqual(['MAIN-111', 'MAIN-110'])
  await direction.click()
  await page.getByRole('option', { name: 'Lowest first' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Sort: Priority', exact: true })).toBeFocused()
  await expect.poll(() => tiles(project)).toEqual(['MAIN-110', 'MAIN-111'])
  await expect(board.locator('li[data-reference]')).toHaveCount(3)
  await page.getByRole('combobox', { name: WORDS.en.filter }).fill('Release')
  await expect.poll(() => tiles(board)).toEqual(['MAIN-111'])
  expect(routeState(page)).toMatchObject({ group: 'project', sort: 'priority' })
})
