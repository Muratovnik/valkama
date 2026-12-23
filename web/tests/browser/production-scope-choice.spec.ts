/**
 * The scope choice of the context bar: «All spaces», then a space, then — in a space with
 * more than one project — one of its projects, a project of another space standing there
 * with its space's key. What is chosen is what the board, the list and the graph show. An
 * address in the retired form, which named a project, opens nothing: it says so and offers
 * the choice of a space, and carries nothing of itself over. A space's saved views stay
 * with the space whatever the scope narrows to.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { boardWorkflow } from '../fixtures/board.ts'
import { installBackend } from './backend.ts'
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
import { emptyBoardFor, planningReadFor } from './planningReadFixture.ts'
import { listed } from './savedViewsPage.ts'
import { test } from './test.ts'
import { boardScope, openBoardScope, visibleWorkspace } from './workspacePage.ts'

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

for (const lang of ['en', 'ru']) {
  const all = lang === 'ru' ? 'В MAIN' : 'In MAIN'
  const from = lang === 'ru' ? 'Из SIDE' : 'From SIDE'
  const across = lang === 'ru' ? 'В MAIN · из SIDE' : 'In MAIN · from SIDE'
  const create = lang === 'ru' ? 'Новая задача' : 'New task'

  for (const width of [1440, 1024, 720, 390]) {
    test(`project origin and creation payload, ${lang} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await serveScopes(page, lang)
      const sent: Record<string, unknown>[] = []
      await page.route('**/api/planning/work-items', (route) => {
        sent.push(route.request().postDataJSON() as Record<string, unknown>)
        return route.fulfill({ json: { ...workItem, reference: 'SIDE-264' } })
      })
      await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
      await openBoardScope(page)
      await expect(projectChoice(page)).toContainText(all)
      await projectChoice(page).click()
      const side = page.getByRole('option', { name: /Side project/u })
      await expect(side).toContainText(across)
      const others = page.getByRole('group', {
        name: lang === 'ru' ? 'Из других пространств' : 'From other spaces',
        exact: true,
      })
      await expect(others.getByRole('option')).toHaveText([/Side project/u])
      await expect(others.getByText(/^(?:Из других пространств|From other spaces)$/u)).toBeVisible()
      await requestedShot(page, `project-origin-${lang}-${width}`)
      await side.click()
      await expect(boardScope(page)).toHaveAccessibleDescription('MAIN · Side project')
      await openBoardScope(page)
      await expect(projectChoice(page)).toContainText(across)
      await expect(spaceChoice(page)).toContainText('MAIN')
      await page.keyboard.press('Escape')
      await expect(boardScope(page)).toBeFocused()
      const reset = page.getByRole('button', {
        name: lang === 'ru' ? 'Все проекты' : 'All projects',
        exact: true,
      })
      await expect(reset).toBeVisible()
      await reset.click()
      await openBoardScope(page)
      await expect(projectChoice(page)).toContainText(all)
      await choose(projectChoice(page), page, /Side project/u)
      await expect(reset).toBeVisible()
      await page.getByRole('button', { name: create, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toHaveAccessibleName(
        lang === 'ru' ? 'Новая задача в SIDE' : 'New task in SIDE',
      )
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

function expectScopeNearFilter(width: number, trigger: DOMRect, field: DOMRect) {
  // A phone keeps the space beside the view and gives the filter the next row.
  // In either layout the two controls stay within one compact gap.
  const gap = 8
  if (width === 390) {
    expect(trigger.bottom).toBeLessThan(field.top)
    expect(field.top - trigger.bottom).toBeLessThanOrEqual(gap)
    expect(trigger.left - field.right).toBeLessThanOrEqual(gap)
  } else {
    expect(trigger.right).toBeLessThan(field.left)
    expect(field.left - trigger.right).toBeLessThanOrEqual(gap)
    expect(
      Math.abs(trigger.y + trigger.height / 2 - field.y - field.height / 2),
    ).toBeLessThanOrEqual(1)
  }
}

for (const width of [1280, 760, 390]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
    })

    for (const view of ['kanban', 'list', 'graph'] as const) {
      test(`the ${view} shows the work of the scope chosen, space and then project`, async ({
        page,
      }) => {
        const { reads } = await serveScopes(page)
        await page.goto(
          serializePlatformRoute({ module_id: 'planning', scope: globalScope, state: { view } }),
        )
        const portfolio = visibleWorkspace(page)
        const heading = portfolio.getByRole('heading', { name: 'Пространства', level: 1 })
        await expect(heading).toBeAttached()
        await expect(portfolio.locator('[data-scope-choice]')).toHaveCount(0)
        await portfolio
          .getByRole('article')
          .filter({ hasText: 'MAIN' })
          .locator('[data-part="open-space"]')
          .click()
        await expect(boardScope(page)).toHaveAccessibleDescription('MAIN')
        await expect(heading).toHaveCount(0)
        const surface = visibleWorkspace(page).locator(SURFACES[view])
        await expect(surface).toContainText(workItem.title)
        await expect(surface).toContainText(blockedWorkItem.title)
        await openBoardScope(page)
        await expect(projectChoice(page)).toContainText('Все проекты')
        expect(reads.at(-1)).toBeNull()
        await requestedShot(page, `scope-space-${view}-${width}`)

        await choose(projectChoice(page), page, /Second project/u)
        await expect(page).toHaveURL(
          new RegExp(
            `/modules/planning/space/${dataScopeId}/MAIN/project/${SECOND_PROJECT}(\\?|$)`,
            'u',
          ),
        )
        await expect(surface).toContainText(blockedWorkItem.title)
        await expect(surface).not.toContainText(workItem.title)
        expect(reads.at(-1)).toBe(SECOND_PROJECT)

        // Returning to the whole space restores its own unfiltered read.
        const readsBeforeReturn = [...reads]
        await expect(boardScope(page)).toHaveAccessibleDescription('MAIN · Second project')
        await openBoardScope(page)
        await choose(projectChoice(page), page, /Все проекты/u)
        await expect(surface).toContainText(workItem.title)
        await expect(surface).toContainText(blockedWorkItem.title)
        await openBoardScope(page)
        await expect(projectChoice(page)).toContainText('Все проекты')
        expect(reads).toEqual(readsBeforeReturn)
      })
    }

    test('the scope stays next to the filter and stacks both choices in one dialog', async ({
      page,
    }) => {
      await serveScopes(page)
      await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
      const scope = boardScope(page)
      const filter = page.getByRole('combobox', { name: 'Фильтр работы' })
      await expect(scope).toHaveAccessibleName('Пространство и проект')
      await expect(filter).toBeInViewport()
      const box = (locator: typeof scope) =>
        locator.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect)
      const trigger = await box(scope)
      const field = await box(filter)
      expectScopeNearFilter(width, trigger, field)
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
      await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
      await openBoardScope(page)
      await expect(spaceChoice(page)).toContainText('MAIN')
      await projectChoice(page).click()
      const side = page.getByRole('option', { name: /Side project/u })
      await expect(side).toContainText('SIDE')
      await requestedShot(page, `scope-projects-${width}`)
      await page.keyboard.press('Escape')

      // A space with one project has nothing to narrow.
      await choose(spaceChoice(page), page, /^SIDE/u)
      await expect(page).toHaveURL(new RegExp(`/modules/planning/space/${dataScopeId}/SIDE`, 'u'))
      await openBoardScope(page)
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
      await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
      await expect(visibleWorkspace(page).locator('[data-reference]').first()).toBeVisible()
      expect(await listed(page, 'ru')).toEqual(['Columns'])
      await openBoardScope(page)
      await choose(projectChoice(page), page, /Second project/u)
      await expect(visibleWorkspace(page).locator('[data-reference]').first()).toBeVisible()
      expect(await listed(page, 'ru')).toEqual(['Columns'])
      await openBoardScope(page)
      await choose(spaceChoice(page), page, /^SIDE/u)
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
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await openBoardScope(page)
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
