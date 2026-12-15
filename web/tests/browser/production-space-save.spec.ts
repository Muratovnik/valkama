/** The space write must neither replace unseen projects nor repeat an uncertain save. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { present } from '../support/present.ts'
import { identity } from './planningFixtures.ts'
import { installSpaceWindowBackend, spaceRefOf, spaceWindowWorld } from './spaceWindowBackend.ts'
import { openPortfolio, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'

const words = WORDS.en

async function configure(page: Page, key: string) {
  await openPortfolio(page, { width: 390, height: 844 })
  await page.getByRole('button', { name: words.configure(key) }).click()
  const dialog = page.getByRole('dialog', { name: words.editTitle(key) })
  const name = dialog.getByLabel(words.name, { exact: true })
  await expect(name).toBeVisible()
  return { dialog, name, save: dialog.getByRole('button', { name: words.save }) }
}

test('a rename leaves a project added after the window opened in its space', async ({ page }) => {
  const state = spaceWindowWorld()
  await installSpaceWindowBackend(page, state)
  const { dialog, name, save } = await configure(page, 'ATL')
  const added = present(
    state.projects.find((project) => project.project_id === 'lighthouse'),
    'unbound project',
  )
  added.space = 'ATL'
  await name.fill('Renamed space')
  await save.click()
  await expect(dialog).toBeHidden()
  expect(state.saves).toEqual([
    {
      name: 'Renamed space',
      space: spaceRefOf('ATL'),
      expected_space: { planning_space_id: identity(801), name: 'Atlas' },
      author: 'user',
    },
  ])
  expect(added.space).toBe('ATL')
})

test('when the project list is unavailable only the name can change', async ({ page }) => {
  const state = spaceWindowWorld()
  await installSpaceWindowBackend(page, state)
  await page.route('**/api/planning/projects', (route) =>
    route.fulfill({
      json: { registry: { status: 'unavailable', reason: 'Missing projection' }, projects: [] },
    }),
  )
  const { dialog, name, save } = await configure(page, 'DRF')
  await expect(dialog).toContainText('Cannot read the project list')
  await expect(dialog.getByRole('button', { name: words.remove })).toHaveCount(0)
  await name.fill('Only the name')
  await save.click()
  await expect(dialog).toBeHidden()
  expect(state.saves).toEqual([
    {
      name: 'Only the name',
      space: spaceRefOf('DRF'),
      expected_space: { planning_space_id: identity(803), name: 'Drafts' },
      author: 'user',
    },
  ])
})

for (const [code, status, explanation, unchanged] of [
  ['registry_changed', 409, 'project bindings changed', 1],
  ['registry_diverged', 500, 'Project bindings were written and could not be restored', 0],
  ['unreadable', 200, 'Could not confirm the save', 0],
] as const) {
  test(`a save answered with ${code} needs a fresh read before retry`, async ({ page }) => {
    await installSpaceWindowBackend(page, spaceWindowWorld())
    let sent = 0
    await page.route('**/api/planning/space/save', (route) => {
      sent += 1
      return route.fulfill({
        status,
        json: status === 200 ? {} : { error: { code, message: code } },
      })
    })
    const { dialog, name, save } = await configure(page, 'DRF')
    await dialog.getByLabel(words.key, { exact: true }).fill('NEW')
    await save.click()
    await expect(dialog).toContainText(explanation)
    await expect(dialog.getByText('Nothing was changed')).toHaveCount(unchanged)
    await expect(save).toBeDisabled()
    await expect(dialog.getByRole('button', { name: words.remove })).toHaveCount(0)
    await name.press('Enter')
    await expect(dialog).toBeVisible()
    expect(sent).toBe(1)
  })
}
