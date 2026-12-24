/**
 * What the work views and a report show, and where it is chosen. A board has no choice of its
 * own: the page of spaces opens it, whole or narrowed to one of its projects, and the narrowed
 * one says so and gives the whole space back. A report's button offers «All spaces», then a
 * space, then — in a space with more than one project — one of its projects, a project of
 * another space standing there with its space's key. An address in the retired form, which
 * named a project, opens nothing: it says so and offers the choice of a space, and carries
 * nothing of itself over. A space's saved views stay with the space, narrowed or not.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { boardWorkflow } from '../fixtures/board.ts'
import { installBackend } from './backend.ts'
import { expectFilters } from './filterPage.ts'
import { hint, pass } from './hintFramesPage.ts'
import { requestedShot } from './keptShots.ts'
import {
  blockedWorkItem,
  dataScopeId,
  globalScope,
  planningReadModel,
  planningSpace,
  projectId,
  shellSpaceFor,
  spaceRef,
  spaceScope,
  workItem,
  workItemRef,
} from './planningFixtures.ts'
import { emptyBoardFor, planningReadFor, spaceReadOf } from './planningReadFixture.ts'
import { listed } from './savedViewsPage.ts'
import { test } from './test.ts'
import { openScope, scopeButton, visibleWorkspace } from './workspacePage.ts'

const SECOND_PROJECT = 'second-project'
const SIDE = { data_scope_id: dataScopeId, space_key: 'SIDE' }

const SPACES = [
  {
    ...spaceRef,
    name: planningSpace.name,
    default_project: projectId,
    projects: [
      { project_id: projectId, display_name: 'Example Project' },
      { project_id: SECOND_PROJECT, display_name: 'Second project' },
    ],
    // A project of another space that items of this one name.
    other_space_projects: [
      { project_id: 'side-project', display_name: 'Side project', space_key: 'SIDE' },
    ],
  },
  {
    ...SIDE,
    name: 'Side space',
    default_project: 'side-project',
    projects: [{ project_id: 'side-project', display_name: 'Side project' }],
    other_space_projects: [],
  },
]

/** The view the address names, and the surface that draws it. */
const SURFACES = { kanban: '.work-item-board', list: '.work-item-list', graph: '.graph' } as const

/**
 * Two spaces, the first with two projects. The first space read whole holds both of its
 * items; narrowed to the second project it holds only the blocking one.
 */
async function serveScopes(page: Page, lang = 'ru') {
  const served = await installBackend(page, { contextSpaces: SPACES })
  await page.addInitScript((value) => localStorage.setItem('valkama-locale', value), lang)
  /** The project each read of a space narrowed to, or null for the whole space. */
  const reads: (string | null)[] = []
  await page.route('**/api/planning?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    reads.push(query.get('project'))
    const answer = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (query.get('space_key') === SIDE.space_key) return answer(emptySide())
    // This space links to an external project. Like the second local project
    // below, it must be served by this two-space fixture, not the single-project one.
    if (
      query.get('project') === 'side-project' &&
      query.get('space_key') === spaceRef.space_key &&
      query.get('data_scope_id') === dataScopeId
    ) {
      return answer({ ...planningReadModel, work_items: [], links: [], stale_claims: [] })
    }
    if (query.get('project') !== SECOND_PROJECT) {
      const response = planningReadFor(query)
      return answer(response.body, response.status)
    }
    const second = {
      project_id: SECOND_PROJECT,
      display_name: 'Second project',
      root: 'C:/work/second',
      default: false,
    }
    return answer({
      ...planningReadModel,
      planning_space: {
        ...planningSpace,
        projects: [...planningSpace.projects, second],
      },
      work_items: planningReadModel.work_items.filter(
        (item) => item.reference === blockedWorkItem.reference,
      ),
      links: [],
      stale_claims: [],
    })
  })
  // New work for the side space reads its states and projects without its items.
  await page.route(/\/api\/planning\/space\?.*space_key=SIDE/u, (route) =>
    route.fulfill({ json: spaceReadOf(route.request().url(), emptySide()) }),
  )
  return { ...served, reads }
}

/** The side space, with nothing in it yet. */
function emptySide() {
  return {
    ...emptyBoardFor(SIDE.space_key, 'Side space'),
    workflow: {
      ...boardWorkflow,
      states: boardWorkflow.states.map((state) =>
        state.category === 'triage' ? { ...state, key: 'side-inbox', name: 'Side inbox' } : state,
      ),
    },
  }
}

const spaceChoice = (page: Page) =>
  page.getByRole('dialog').locator('[data-scope-choice="space"] [role="combobox"]')
const projectChoice = (page: Page) =>
  page.getByRole('dialog').locator('[data-scope-choice="project"] [role="combobox"]')

async function choose(trigger: ReturnType<typeof spaceChoice>, page: Page, name: RegExp) {
  await trigger.click()
  await page.getByRole('option', { name }).click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
}

/** A board of the first space, whole or narrowed to one project, and the filter it opens with. */
const boardOf = (project?: string, state?: Record<string, string>) =>
  serializePlatformRoute({
    module_id: 'planning',
    scope: { ...spaceScope, ...(project ? { project_ref: { project_id: project } } : {}) },
    state,
  })
const REPORT = serializePlatformRoute({ module_id: 'decisions', scope: spaceScope })

for (const lang of ['en', 'ru']) {
  const all = lang === 'ru' ? 'В MAIN' : 'In MAIN'
  const from = lang === 'ru' ? 'Из SIDE' : 'From SIDE'
  const across = lang === 'ru' ? 'В MAIN · из SIDE' : 'In MAIN · from SIDE'
  const elsewhere = lang === 'ru' ? 'Из других пространств' : 'From other spaces'
  const create = lang === 'ru' ? 'Новая задача' : 'New task'
  const chip = lang === 'ru' ? 'Проект: Side project' : 'Project: Side project'
  const inSide = lang === 'ru' ? 'Новая задача в SIDE' : 'New task in SIDE'

  for (const width of [1440, 390])
    test(`a report says where each project comes from, ${lang} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await serveScopes(page, lang)
      await page.goto(REPORT)
      await openScope(page)
      await expect(projectChoice(page)).toContainText(all)
      await projectChoice(page).click()
      const side = page.getByRole('option', { name: /Side project/u })
      await expect(side).toContainText(across)
      const others = page.getByRole('group', { name: elsewhere, exact: true })
      await expect(others.getByRole('option')).toHaveText([/Side project/u])
      await expect(others.getByText(elsewhere, { exact: true })).toBeVisible()
      await requestedShot(page, `project-origin-${lang}-${width}`)
      await side.click()
      await expect(scopeButton(page)).toHaveAccessibleName(/MAIN · Side project$/u)
      await openScope(page)
      await expect(projectChoice(page)).toContainText(across)
      await expect(spaceChoice(page)).toContainText('MAIN')
      await page.keyboard.press('Escape')
      await expect(scopeButton(page)).toBeFocused()
    })

  for (const width of [1440, 1024, 720, 390])
    test(`new work goes to the project the board is narrowed to, by its address or its filter, ${lang} at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await serveScopes(page, lang)
      const sent: Record<string, unknown>[] = []
      await page.route('**/api/planning/work-items', (route) => {
        sent.push(route.request().postDataJSON() as Record<string, unknown>)
        return route.fulfill({ json: { ...workItem, reference: 'SIDE-264' } })
      })
      const dialog = page.getByRole('dialog')
      const openForm = page.getByRole('button', { name: create, exact: true })
      await page.goto(boardOf('side-project'))
      const narrowed = visibleWorkspace(page).getByText(chip, { exact: true })
      await expect(narrowed).toBeInViewport({ ratio: 1 })
      await openForm.click()
      await expect(dialog).toHaveAccessibleName(inSide)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await narrowed.click()
      await expect(page).toHaveURL(new RegExp(`/space/${dataScopeId}/MAIN$`, 'u'))
      await expect(narrowed).toHaveCount(0)

      // The whole space, its filter letting through that one project.
      await page.goto(boardOf(undefined, { proj: 'side-project' }))
      await openForm.click()
      await expect(dialog).toHaveAccessibleName(inSide)
      const project = dialog.getByRole('combobox', {
        name: lang === 'ru' ? 'Проект' : 'Project',
        exact: true,
      })
      await expect(project).toContainText(`Side project · ${from}`)
      await expect(dialog.getByText(/SIDE.*Todo/u)).toBeVisible()
      await dialog.getByRole('switch', { name: /Side inbox/u }).click()
      await expect(dialog.getByText(/SIDE.*Side inbox/u)).toBeVisible()
      await dialog
        .getByRole('textbox', { name: lang === 'ru' ? 'Название' : 'Title', exact: true })
        .fill('External work')
      await dialog
        .getByRole('button', {
          name: lang === 'ru' ? 'Создать' : 'Create',
          exact: true,
        })
        .click()
      await expect.poll(() => sent.length).toBe(1)
      expect(sent[0]).toMatchObject({
        space: 'SIDE',
        state: 'side-inbox',
        kind: 'task',
        title: 'External work',
        projects: ['side-project'],
      })
      const target = { space_ref: SIDE, reference: 'SIDE-264', writable: true }
      await expect(page).toHaveURL(serializePlatformRoute(planningTargetRoute(target)))
    })
}

for (const { scope, shown, projects } of [
  // The whole space: the default project, which the server reads from a request naming none.
  { scope: spaceScope, shown: 'Example Project', projects: undefined },
  {
    scope: { ...spaceScope, project_ref: { project_id: SECOND_PROJECT } },
    shown: 'Second project',
    projects: [SECOND_PROJECT],
  },
]) {
  test(`a new task shows the project it is sent with: ${shown}`, async ({ page }) => {
    await serveScopes(page, 'en')
    const sent: Record<string, unknown>[] = []
    await page.route('**/api/planning/work-items', (route) => {
      sent.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ json: workItem })
    })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope }))
    await page.getByRole('button', { name: 'New task', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'New task', exact: true })
    const project = dialog.getByRole('combobox', { name: 'Project', exact: true })
    await expect(project).toHaveText(shown)
    await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('Own work')
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ space: planningSpace.planning_space_id, title: 'Own work' })
    expect(sent[0]?.projects).toEqual(projects)
  })
}

test('leaving a project shows the whole space under the filter in force', async ({ page }) => {
  await serveScopes(page, 'en')
  // The space's own tab stands open under a filter of its own.
  await page.goto(boardOf(undefined, { labels: 'ui' }))
  await expectFilters(page, 1)
  await page.goto(boardOf(SECOND_PROJECT))
  await expect(page.getByRole('tab', { name: /MAIN/u })).toHaveCount(2)
  const field = visibleWorkspace(page).getByRole('combobox', { name: 'Filter work' })
  await field.fill('MAIN')
  await field.press('Escape')
  await visibleWorkspace(page).getByText('Project: Second project', { exact: true }).click()
  await expect(page).toHaveURL(boardOf(undefined, { query: 'MAIN' }))
  await expect(field).toHaveValue('MAIN')
  await expectFilters(page, 0)
})

test('new work with several projects in the filter, or an unknown one, stays with the space', async ({
  page,
}) => {
  await serveScopes(page, 'en')
  for (const project of [`side-project,${projectId}`, 'retired-project', '%-side-project']) {
    await page.goto(boardOf(undefined, { proj: project }))
    await page.getByRole('button', { name: 'New task', exact: true }).click()
    await expect(page.getByRole('dialog'), project).toHaveAccessibleName('New task')
  }
})

for (const width of [1280, 760, 390]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
    })

    for (const view of ['kanban', 'list', 'graph'] as const) {
      test(`the ${view} shows the work of the space, and of the one project it is narrowed to`, async ({
        page,
      }) => {
        const { reads } = await serveScopes(page)
        await page.goto(
          serializePlatformRoute({ module_id: 'planning', scope: globalScope, state: { view } }),
        )
        const home = visibleWorkspace(page)
        const heading = home.getByRole('heading', { name: 'Главная', level: 1 })
        await expect(heading).toBeAttached()
        await expect(home.locator('[data-scope-choice]')).toHaveCount(0)
        await home
          .getByRole('article')
          .filter({ hasText: 'MAIN' })
          .locator('[data-part="open-space"]')
          .click()
        await expect(heading).toHaveCount(0)
        const surface = visibleWorkspace(page).locator(SURFACES[view])
        await expect(surface).toContainText(workItem.title)
        await expect(surface).toContainText(blockedWorkItem.title)
        // A board chooses no scope of its own.
        await expect(page.locator('[data-scope-choice]')).toHaveCount(0)
        expect(reads.at(-1)).toBeNull()
        await requestedShot(page, `scope-space-${view}-${width}`)

        await page.goto(boardOf(SECOND_PROJECT, { view }))
        await expect(surface).toContainText(blockedWorkItem.title)
        await expect(surface).not.toContainText(workItem.title)
        expect(reads.at(-1)).toBe(SECOND_PROJECT)

        // The chip gives the whole space back, in the view the reader is in.
        await visibleWorkspace(page).getByText('Проект: Second project', { exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`/space/${dataScopeId}/MAIN(\\?|$)`, 'u'))
        await expect(surface).toContainText(workItem.title)
        await expect(surface).toContainText(blockedWorkItem.title)
        expect(reads.at(-1)).toBeNull()
      })
    }

    test('a report’s button stacks both choices in one dialog', async ({ page }) => {
      await serveScopes(page)
      await page.goto(REPORT)
      const scope = scopeButton(page)
      await expect(scope).toHaveAccessibleName(/^Пространство и проект: MAIN/u)
      const box = (locator: typeof scope) =>
        locator.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect)
      await scope.press('Enter')
      await expect(spaceChoice(page)).toBeVisible()
      await expect(projectChoice(page)).toBeVisible()
      const space = await box(spaceChoice(page))
      const project = await box(projectChoice(page))
      expect(space.x).toBe(project.x)
      expect(space.width).toBe(project.width)
      expect(space.height).toBe(project.height)
      expect(space.bottom).toBeLessThan(project.top)
      await page.keyboard.press('Escape')
      await expect(scope).toBeFocused()
    })

    test('the project choice stands only in a space with several projects, another space’s with its key', async ({
      page,
    }) => {
      await serveScopes(page)
      await page.goto(REPORT)
      await openScope(page)
      await expect(spaceChoice(page)).toContainText('MAIN')
      await projectChoice(page).click()
      const side = page.getByRole('option', { name: /Side project/u })
      await expect(side).toContainText('SIDE')
      await requestedShot(page, `scope-projects-${width}`)
      await page.keyboard.press('Escape')

      // A space with one project has nothing to narrow.
      await choose(spaceChoice(page), page, /^SIDE/u)
      await expect(page).toHaveURL(new RegExp(`/modules/decisions/space/${dataScopeId}/SIDE`, 'u'))
      await openScope(page)
      await expect(spaceChoice(page)).toContainText('SIDE')
      await expect(projectChoice(page)).toHaveCount(0)
    })

    test('an address with a project says it is unavailable, offers a space and keeps nothing of itself', async ({
      page,
    }) => {
      await serveScopes(page)
      const retired = `/modules/planning/project/${projectId}?state=${Buffer.from(JSON.stringify({ view: 'list', query: 'gateway' })).toString('base64url')}&entity=${encodeURIComponent(Buffer.from(JSON.stringify(planningWorkItemEntity(workItemRef))).toString('base64url'))}`
      await page.goto(retired)
      const recovery = page.locator('.route-recovery')
      await expect(recovery).toContainText('Недоступно')
      await expect(recovery).toContainText('Адрес с проектом больше не открывается')
      await requestedShot(page, `scope-retired-${width}`)

      await recovery.getByRole('button', { name: 'Выбрать пространство' }).click()
      await expect(page.getByRole('listbox')).toBeVisible()
      await page.getByRole('option', { name: /^MAIN/u }).click()
      await expect(page).toHaveURL(new RegExp(`/modules/planning/space/${dataScopeId}/MAIN$`, 'u'))
      await expect(page.locator('.drawer')).toHaveCount(0)
      await expect(page.locator(SURFACES.kanban)).toBeVisible()
    })

    test('a space’s saved views stay with it, narrowed to a project or not', async ({ page }) => {
      await serveScopes(page)
      // Saved as a build before spaces kept them: by the space's store and key.
      await page.addInitScript((place) => {
        const views = { [place]: [{ name: 'Columns', state: { view: 'kanban', group: 'goal' } }] }
        localStorage.setItem('valkama-settings', JSON.stringify({ views }))
      }, `${dataScopeId}:MAIN`)
      for (const project of [undefined, SECOND_PROJECT]) {
        await page.goto(boardOf(project))
        await expect(visibleWorkspace(page).locator('[data-reference]').first()).toBeVisible()
        expect(await listed(page, 'ru')).toEqual(['Columns'])
      }
      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: { kind: 'space', space_ref: SIDE },
        }),
      )
      expect(await listed(page, 'ru')).toEqual([])
    })
  })
}

test('scrolling to external projects keeps neighbouring names readable', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'en'))
  const main = shellSpaceFor(spaceRef)

  const other_space_projects = Array.from({ length: 24 }, (_, i) => ({
    project_id: `linked-${i}`,
    display_name: `Linked ${i}`,
    space_key: 'SIDE',
  }))
  await installBackend(page, { contextSpaces: [{ ...main, other_space_projects }] })
  await page.goto(REPORT)
  await openScope(page)
  await projectChoice(page).click()
  const last = page.getByRole('option', { name: /Linked 23/u })
  await last.scrollIntoViewIfNeeded()
  await last.hover()
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(last).toContainText('In MAIN · from SIDE')
  await expect(last).toHaveAttribute('data-tooltip', 'Linked 23')
  await pass(page, 650)
  await expect(hint(page)).toHaveCount(0)
  const near = page.getByRole('option', { name: /Linked 22/u })
  await expect(near).toBeInViewport({ ratio: 1 })
  await near.click({ trial: true })
})
