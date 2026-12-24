/**
 * Whose values Settings shows, reached from a board narrowed to one project. A board says the
 * project it is narrowed to on its tab, by the project's name, and by a chip that gives the whole
 * space back. Settings holds a space's values and never a project's, so its tab, its choice of a
 * space and its address name no project, one an old address asks for included; a section that
 * holds the installation's values names no space either. The board keeps its project meanwhile
 * (DESIGN.md, «Settings»).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { participationDouble } from '../support/participationDouble.ts'
import { installBackend } from './backend.ts'
import { requestedShot } from './keptShots.ts'
import {
  planningReadModel,
  planningSpace,
  projectId,
  spaceRef,
  spaceScope,
} from './planningFixtures.ts'
import { test } from './test.ts'
import { currentWorkspaceTab, scopeButton, visibleWorkspace } from './workspacePage.ts'

const OTHER = { project_id: 'side-project', display_name: 'Соседний проект' }
const narrowed = { ...spaceScope, project_ref: { project_id: OTHER.project_id } }
const participation = { section: 'participation' }
const BOARD = serializePlatformRoute({ module_id: 'planning', scope: narrowed })
const IN_SPACE = serializePlatformRoute({
  module_id: 'settings',
  scope: spaceScope,
  state: participation,
})

/** Settings by the left panel; a phone keeps the panel's entries behind one button. */
async function openSettings(page: Page) {
  const narrow = page.getByRole('button', { name: /^Разделы/u })
  if (await narrow.isVisible()) await narrow.click()
  await page.locator('.nav-item.module-settings:visible').click()
}

test.use({ locale: 'ru-RU' })

test.beforeEach(async ({ page }) => {
  await installBackend(page, {
    contextSpaces: [
      {
        ...spaceRef,
        name: planningSpace.name,
        default_project: projectId,
        projects: [{ project_id: projectId, display_name: 'Example Project' }],
        // A project of another space that tasks of this one name.
        other_space_projects: [{ ...OTHER, space_key: 'SIDE' }],
      },
    ],
  })
  await page.route('**/api/planning?*', (route) =>
    new URL(route.request().url()).searchParams.get('project') === OTHER.project_id
      ? route.fulfill({ json: { ...planningReadModel, links: [], stale_claims: [] } })
      : route.fallback(),
  )
  const settings = participationDouble()
  await page.route(
    (url) => url.pathname === '/api/planning/participation',
    (route) =>
      route.fulfill({
        json: settings.read(new URL(route.request().url()).searchParams.get('space_key')),
      }),
  )
})

for (const width of [1440, 390]) {
  test(`from a project’s board to Settings and back at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(BOARD)
    const tab = currentWorkspaceTab(page)
    const chip = visibleWorkspace(page).getByText(`Проект: ${OTHER.display_name}`, { exact: true })
    await expect(tab).toHaveAccessibleName(new RegExp(`MAIN · ${OTHER.display_name}`, 'u'))
    await expect(chip).toBeInViewport({ ratio: 1 })
    await requestedShot(page, `board-${width}`)

    await openSettings(page)
    await expect(tab).toHaveAccessibleName('Настройки')
    await page.getByRole('tab', { name: 'Участие', exact: true }).click()
    await expect(tab).toHaveAccessibleName('Настройки · MAIN')
    await expect(scopeButton(page)).toHaveAccessibleName('Пространство: MAIN')
    await expect(page.getByRole('radio', { name: 'Пространство MAIN' })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'Общие значения' })).toBeVisible()
    await expect(page).toHaveURL(IN_SPACE)
    await requestedShot(page, `participation-${width}`)

    await page.goBack()
    await expect(page).toHaveURL(BOARD)
    await expect(tab).toHaveAccessibleName(new RegExp(`MAIN · ${OTHER.display_name}`, 'u'))
    await expect(chip).toBeVisible()
  })
}

test('an address of Settings that names a project opens its space', async ({ page }) => {
  const asked = { module_id: 'settings', scope: narrowed, state: participation }
  await page.goto(serializePlatformRoute(asked))
  await expect(page).toHaveURL(IN_SPACE)
  await expect(currentWorkspaceTab(page)).toHaveAccessibleName('Настройки · MAIN')
})
