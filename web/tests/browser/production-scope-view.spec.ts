/**
 * A change of space keeps how the operator was looking and nothing of what they were
 * looking at. The board, the list or the graph and the board's grouping are a way of
 * looking; a filter, an open card and a chain belong to the space they were set in. The
 * browser's Back returns to that space with all of it. A card's drawer stands over the
 * scope picker, so a card open at the moment of the move is `scopeSwitch.spec.ts`'s case.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { participationDouble } from '../support/participationDouble.ts'
import { installBackend } from './backend.ts'
import { dataScopeId, globalScope, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import {
  chooseScope,
  firstSpace,
  inSecond,
  SECOND_KEY,
  SECOND_TITLE,
  serveTwoSpaces,
} from './twoSpaces.ts'
import { boardScope, openBoardScope, viewButton, visibleWorkspace } from './workspacePage.ts'

/** The address of a module in the second space, with nothing after it. */
const secondAddress = (module: string) =>
  new RegExp(`/modules/${module}/space/${dataScopeId}/${SECOND_KEY}$`, 'u')

/** The module state the address holds, decoded. */
function addressState(page: Page): unknown {
  const state = new URL(page.url()).searchParams.get('state')
  return state === null ? null : JSON.parse(Buffer.from(state, 'base64url').toString())
}

const SURFACES = {
  graph: '.graph',
  list: '.work-item-list',
} as const
const VIEW_NAMES = { graph: 'Graph', list: 'List', kanban: 'Kanban' } as const

for (const view of ['graph', 'list'] as const) {
  test(`the ${view} stays open from one space to another`, async ({ page }) => {
    await serveTwoSpaces(page)
    await page.goto(firstSpace({ view }))
    await expect(visibleWorkspace(page).locator(SURFACES[view])).toBeVisible()
    await chooseScope(page, SECOND_TITLE)
    await inSecond(page)
    await expectEmptyView(page, view)
    expect(addressState(page)).toEqual({ view })
  })

  test(`the ${view} stays open through all spaces, whichever way back is taken`, async ({
    page,
  }) => {
    await serveTwoSpaces(page)
    await page.goto(firstSpace({ view }))
    await expect(visibleWorkspace(page).locator(SURFACES[view])).toBeVisible()

    await chooseScope(page, 'All spaces')
    const second = visibleWorkspace(page)
      .locator('.portfolio-space')
      .filter({ hasText: SECOND_TITLE })
    await second.getByRole('button', { name: /Open space/iu }).click()
    await inSecond(page)
    await expectEmptyView(page, view)

    await chooseScope(page, 'All spaces')
    await expect(visibleWorkspace(page).locator('.portfolio-space')).toHaveCount(2)
    await visibleWorkspace(page)
      .getByRole('article')
      .filter({ hasText: spaceRef.space_key })
      .locator('[data-part="open-space"]')
      .click()
    await expect(visibleWorkspace(page).locator(SURFACES[view])).toBeVisible()
    expect(addressState(page)).toEqual({ view })
  })
}

test('the board’s grouping stays from one space to another', async ({ page }) => {
  await serveTwoSpaces(page)
  await page.goto(firstSpace({ group: 'goal' }))
  /** The checked grouping survives a change of space. */
  const grouped = async () => {
    await page.getByRole('button', { name: 'Grouping', exact: true }).click()
    const checked = page.getByRole('menuitemradio', { name: 'By goal' })
    await expect(checked).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await grouped()
  await chooseScope(page, SECOND_TITLE)
  await inSecond(page)
  await grouped()
  expect(addressState(page)).toEqual({ group: 'goal' })
})

async function expectEmptyView(page: Page, view: keyof typeof VIEW_NAMES) {
  await expect(page.getByText('No tasks in this space yet.', { exact: true })).toBeVisible()
  await expect(viewButton(page)).toContainText(VIEW_NAMES[view])
}

for (const [view, width] of [
  ['kanban', 1280],
  ['list', 1280],
  ['graph', 1280],
  ['kanban', 390],
  ['graph', 390],
] as const) {
  test(`while the next space is read the bar stays as it was and the ${view}'s place says it is reading, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    let answer: (() => void) | undefined
    const held = new Promise<void>((done) => {
      answer = done
    })
    await serveTwoSpaces(page, () => held)
    await page.goto(firstSpace({ view, group: 'goal' }))
    const bar = visibleWorkspace(page).locator('.workspace-head')
    await expect(
      visibleWorkspace(page)
        .locator('.workspace-stage > :not(.platform-state-panel, [role="status"])')
        .first(),
    ).toBeVisible()
    // The space's view is drawn here, which is what is gone while the next one is read.
    const drawnView = visibleWorkspace(page).locator('.work-item-tile, .work-item-list, .graph')
    await expect(drawnView.first()).toBeVisible()
    const before = await bar.boundingBox()

    await chooseScope(page, SECOND_TITLE)
    await inSecond(page)
    // The same bar, where it was, with the view, the grouping on the board and the filter.
    await expect(bar).toBeVisible()
    expect(await bar.boundingBox()).toEqual(before)
    const reading = visibleWorkspace(page).locator('.workspace-stage > .platform-state-panel')
    await expect(reading).toHaveAttribute('aria-busy', 'true')
    await expect(viewButton(page)).toContainText(VIEW_NAMES[view])
    await expect(page.getByRole('combobox', { name: 'Filter work' })).toBeVisible()
    await expect(bar.locator('.workspace-action')).toBeVisible()
    // Nothing of the space it left is drawn under it, and no count stands for the next one.
    await expect(drawnView).toHaveCount(0)
    // The bar's counts are its figures, which say nothing now and the next space's once read.
    await expect(bar.locator('.workspace-figures')).toHaveText('')

    answer?.()
    await expect(reading).toHaveCount(0)
    expect(await bar.boundingBox()).toEqual(before)
    await expect(bar.locator('.workspace-figures')).toContainText('0 open of 0')
  })
}

test('the board stays the board, with nothing in the address', async ({ page }) => {
  await serveTwoSpaces(page)
  await page.goto(firstSpace())
  await expect(page.locator('.work-item-board')).toBeVisible()
  await chooseScope(page, SECOND_TITLE)
  await expect(page).toHaveURL(secondAddress('planning'))
  await expectEmptyView(page, 'kanban')
})

test('a filter and a chain stay with their space, and Back finds them there', async ({ page }) => {
  await serveTwoSpaces(page)
  const state = { view: 'list', query: 'gateway', ready: true }
  const left = firstSpace(state)
  await page.goto(left)
  await expect(page.getByRole('combobox', { name: 'Filter work' })).toHaveValue('gateway')
  await chooseScope(page, SECOND_TITLE)
  await inSecond(page)
  expect(addressState(page)).toEqual({ view: 'list' })
  await expect(page.getByRole('combobox', { name: 'Filter work' })).toHaveValue('')

  await page.goBack()
  await expect(page).toHaveURL(left)
  await expect(boardScope(page)).toHaveAccessibleDescription(spaceRef.space_key)
  await expect(page.getByRole('combobox', { name: 'Filter work' })).toHaveValue('gateway')
  expect(addressState(page)).toEqual(state)
})

test('a card closed before the move stays closed', async ({ page }) => {
  await serveTwoSpaces(page)
  const card = serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    entity: planningWorkItemEntity(workItemRef),
    state: { view: 'list' },
  })
  await page.goto(card)
  await expect(page.locator('.drawer')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  await chooseScope(page, SECOND_TITLE)
  await inSecond(page)
  await expect(page.locator('.drawer')).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('entity')).toBeNull()
  expect(addressState(page)).toEqual({ view: 'list' })
})

for (const { locale, tab, shared, space } of [
  { locale: 'en', tab: 'Participation', shared: 'Shared values', space: 'Space' },
  { locale: 'ru', tab: 'Участие', shared: 'Общие значения', space: 'Пространство' },
]) {
  for (const width of [390, 1280]) {
    test(`Participation follows the chosen space in ${locale} at ${width}px`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('valkama-locale', value), locale)
      await page.setViewportSize({ width, height: 844 })
      await serveTwoSpaces(page)
      const settings = participationDouble()
      await page.route(
        (url) => url.pathname === '/api/planning/participation',
        (route) => {
          const key = new URL(route.request().url()).searchParams.get('space_key')
          return route.fulfill({ json: settings.read(key) })
        },
      )
      await page.goto(serializePlatformRoute({ module_id: 'settings', scope: globalScope }))
      const participation = page.getByRole('tab', { name: tab, exact: true })
      await participation.click()
      const sharedValues = page.getByRole('radio', { name: shared, exact: true })
      await expect(sharedValues).toBeChecked()
      await chooseScope(page, spaceRef.space_key, 'section')
      await expect(
        page.getByRole('radio', { name: `${space} ${spaceRef.space_key}` }),
      ).toBeChecked()
      await sharedValues.click()
      await expect(sharedValues).toBeChecked()

      await chooseScope(page, SECOND_TITLE, 'section')
      await expect(participation).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('radio', { name: `${space} ${SECOND_KEY}` })).toBeChecked()
      await expect(
        visibleWorkspace(page).locator('[data-participation-row="launch"]'),
      ).toBeVisible()
      await expect(page).toHaveURL(
        serializePlatformRoute({
          module_id: 'settings',
          scope: {
            kind: 'space',
            space_ref: { data_scope_id: dataScopeId, space_key: SECOND_KEY },
          },
          state: { section: 'participation' },
        }),
      )
    })
  }
}

// With no space chosen the menu would hold «New space…» alone, which a report is no place for.
for (const module_id of ['analytics', 'decisions', 'volumes'] as const)
  test(`the choices of ${module_id} have actions only for a space they act on`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await installBackend(page)
    await page.goto(serializePlatformRoute({ module_id, scope: spaceScope }))
    const inSpace = await openBoardScope(page, 'section')
    await expect(inSpace.getByRole('group', { name: 'Space actions' })).toBeVisible()
    await page.goto(serializePlatformRoute({ module_id, scope: globalScope }))
    const everywhere = await openBoardScope(page, 'section')
    await expect(everywhere.locator('[data-scope-choice="space"]')).toBeVisible()
    await expect(everywhere.getByRole('group')).toHaveCount(0)
  })
