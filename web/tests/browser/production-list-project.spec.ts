/**
 * «Project» in the built list, on a space of two projects with «All projects» chosen,
 * at the list's widths. Where the list stands every column it names what each row
 * changes after «Goal and stage»; narrower it folds with that column and follows the
 * path on the line under the title. Down to what its table needs, the list stands both,
 * the title keeps 36 characters beside both at their widest in either language, and nothing
 * is pushed past the edge; narrower, the two fold together.
 */
import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute, shot } from './boardPage.ts'
import { brief, identity, longRead, stateOf, stillFrames } from './longSpace.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { now, planningSpace, projectId } from './planningFixtures.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const BETA = 'beta-project'
const named = (id: string, name: string) => ({
  project_id: id,
  display_name: name,
  source: 'named',
})
// Names past the column's measure, so the widest the column gets is what the title is left.
const EXAMPLE_NAME = 'Example Project of the Workspace Tools'
const BETA_NAME = 'Beta Project of the Service Library'
const GOAL = 'Launch the public beta of the service'
const EXAMPLE = named(projectId, EXAMPLE_NAME)
const BETA_NAMED = named(BETA, BETA_NAME)

/** A goal with a task naming one project; work naming both, the other and none. */
const items = [
  brief(1, stateOf(1), { kind: 'goal', title: GOAL, projects: [EXAMPLE] }),
  brief(2, stateOf(1), { parent_id: identity(1), projects: [EXAMPLE] }),
  brief(3, stateOf(1), { projects: [EXAMPLE, BETA_NAMED] }),
  brief(4, stateOf(2), { projects: [BETA_NAMED] }),
  brief(5, stateOf(1)),
]

async function open(page: Page, width: number, locale = 'en') {
  // A previous year adds the year to the date and changes the space the table needs.
  await page.clock.setFixedTime(new Date(now))
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.setViewportSize({ width, height: 800 })
  await installBackend(page)
  await page.route('**/api/planning?*', async (route) => {
    await route.fulfill(
      spaceAnswer(new URL(route.request().url()).searchParams, {
        ...longRead(items),
        planning_space: {
          ...planningSpace,
          projects: [
            { ...planningSpace.projects[0], display_name: EXAMPLE_NAME },
            { project_id: BETA, display_name: BETA_NAME, root: 'C:/beta', default: false },
          ],
        },
      }),
    )
  })
  await page.goto(boardRoute({ view: 'list', sort: 'reference' }))
  await expect(page.locator('.work-item-list tbody tr.list-row').first()).toBeVisible()
  await stillFrames(page)
}

const list = (page: Page) => page.locator('[data-fit]').filter({ has: page.getByRole('table') })
const rowOf = (page: Page, reference: string) =>
  list(page)
    .locator('tbody tr.list-row:not(.list-row-held)')
    .filter({
      has: page.locator(`[data-reference="${reference}"]`),
    })

/** Nothing past the list's right edge, nothing cut without its hover; and the screenshot. */
async function heldToEdge(page: Page, width: number, info: TestInfo) {
  const overflow = await list(page).evaluate((element) => element.scrollWidth - element.clientWidth)
  expect(overflow, 'nothing is pushed past the right edge').toBeLessThanOrEqual(0)
  await expectNoSilentClipping(page, `the list with «Project» at ${width}px`)
  await page.screenshot(shot(info, `list-project-${width}.png`))
}

test('«Project» stands after «Goal and stage» at 1600px and names what each row changes', async ({
  page,
}, info) => {
  await open(page, 1600)
  await expect(list(page)).toHaveAttribute('data-fit', 'full')
  const heads = list(page).locator('thead th .list-sort:not(.folded)')
  await expect(heads.nth(2)).toHaveText('Goal and stage')
  await expect(heads.nth(3)).toHaveText('Project')
  await expect(
    list(page).locator('tbody tr.list-row:not(.list-row-held) .list-project'),
  ).toHaveText([EXAMPLE_NAME, EXAMPLE_NAME, 'Several projects', BETA_NAME, '—'])
  await heldToEdge(page, 1600, info)
})

for (const [width, fit] of [
  [1280, 'wide'],
  [1024, 'medium'],
  [390, 'narrow'],
] as const) {
  test(`«Project» at ${width}px follows the path under the title`, async ({ page }, info) => {
    await open(page, width)
    await expect(list(page)).toHaveAttribute('data-fit', fit)
    await expect(list(page).locator('.list-project')).toHaveCount(0)
    // Folded, it follows the path on the line under the title; work naming none says nothing.
    const facts = rowOf(page, 'MAIN-2').locator('.list-facts').first()
    await expect(facts.locator('.list-fact').first()).toHaveText(GOAL)
    await expect(facts).toContainText(EXAMPLE_NAME)
    await expect(rowOf(page, 'MAIN-3').locator('.list-facts').first()).toContainText(
      'Several projects',
    )
    await expect(rowOf(page, 'MAIN-5').locator('.list-title')).not.toContainText('—')
    await heldToEdge(page, width, info)
  })
}

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

async function sizeList(page: Page, width: number) {
  await list(page).evaluate(async (element, inline) => {
    element.style.inlineSize = `${inline}px`
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  }, width)
  const title = list(page)
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'MAIN-2', exact: true }) })
    .getByRole('cell')
    .nth(1)
  const { characters, least } = await title.evaluate((cell) => {
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;visibility:hidden;inline-size:36ch'
    cell.append(probe)
    const minimum = probe.getBoundingClientRect().width
    probe.remove()
    return { characters: (cell.getBoundingClientRect().width * 36) / minimum, least: minimum }
  })
  const heads = await list(page)
    .getByRole('columnheader')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, width, height } = node.getBoundingClientRect()
        return { x, width, height }
      }),
    )
  const space = await list(page).evaluate((element) => ({
    room: element.clientWidth,
    overflow: element.scrollWidth - element.clientWidth,
    fit: (element as HTMLElement).dataset.fit,
  }))
  const seen = { ...space, width, heads, characters, least }
  const said = JSON.stringify(seen)
  expect(heads, said).toHaveLength(space.fit === 'full' ? 8 : 6)
  expect(Math.max(...heads.map((head) => head.height)), said).toBeLessThanOrEqual(41)
  expect(characters, said).toBeGreaterThanOrEqual(36)
  expect(space.overflow, said).toBeLessThanOrEqual(0)
  return seen
}

const expectedFit = (room: number, need: number) => (room >= Math.round(need) ? 'full' : 'wide')

for (const [locale, goal, project, filterName] of [
  ['en', 'Goal and stage', 'Project', 'Filter work'],
  ['ru', 'Цель и этап', 'Проект', 'Фильтр работы'],
] as const)
  test(`down to what its table needs «Project» stands beside «Goal and stage», and the title keeps 36 characters in ${locale}`, async ({
    page,
  }, info) => {
    await open(page, 1600, locale)
    const gutter = await list(page).evaluate(
      (node) => (node as HTMLElement).offsetWidth - node.clientWidth,
    )
    // The table gets 1270px of usable space. A stable scrollbar gutter is outside that budget.
    const full = await sizeList(page, 1270 + gutter)
    expect(full.room).toBe(1270)
    expect(full.fit, JSON.stringify(full)).toBe('full')
    const heads = list(page).getByRole('columnheader')
    await expect(heads.nth(2)).toHaveText(goal)
    await expect(heads.nth(3)).toHaveText(project)
    await page.screenshot(shot(info, `list-project-1270-of-list-${locale}.png`))

    const filter = page.getByRole('combobox', { name: filterName })
    await filter.fill('MAIN-2')
    await expect(list(page).getByRole('row')).toHaveCount(2)
    const filtered = await sizeList(page, full.width)
    expect(filtered.heads).toEqual(full.heads)
    await filter.clear()
    await expect(list(page).getByRole('row')).toHaveCount(items.length + 1)
    const reset = await sizeList(page, full.width)
    expect(reset.heads).toEqual(full.heads)

    const need = full.heads.reduce(
      (sum, head, index) => sum + (index === 1 ? full.least : head.width),
      0,
    )
    const outer = await sizeList(page, 1270)
    expect(outer.fit, JSON.stringify({ outer, need })).toBe(expectedFit(outer.room, need))
    // Approach the last pixel from both sides. A one-pixel tolerance on the way down
    // used to leave a horizontal scrollbar at the same width that folded on the way up.
    const boundary = Math.round(need) + gutter
    const shrinking = await sizeList(page, boundary)
    expect(shrinking.fit).toBe('full')
    const below = await sizeList(page, boundary - 1)
    expect(below.fit).toBe('wide')
    await expect(heads.nth(1).getByRole('button')).toHaveText([/\S/u, goal, project])
    await sizeList(page, boundary - 2)
    const growing = await sizeList(page, boundary - 1)
    expect(growing).toEqual(below)
    const above = await sizeList(page, boundary)
    expect(above).toEqual(shrinking)
    await info.attach('list fit', {
      body: JSON.stringify({ gutter, need, full, filtered, reset, outer, below, above }),
      contentType: 'application/json',
    })
  })
