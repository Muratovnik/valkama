/** The space write must neither replace unseen projects nor repeat an uncertain save. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { present } from '../support/present.ts'
import { identity } from './planningFixtures.ts'
import {
  installSpaceWindowBackend,
  longSpaceWorld,
  spaceRefOf,
  spaceWindowWorld,
} from './spaceWindowBackend.ts'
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

test('a short window keeps the rename warning and the last project clear of Save', async ({
  page,
}, info) => {
  const state = longSpaceWorld()
  await installSpaceWindowBackend(page, state)
  const { dialog, name, save } = await configure(page, 'LNG')
  await page.setViewportSize({ width: 390, height: 480 })
  await name.fill('  ')
  await expect(name).toHaveAccessibleDescription('')
  await name.fill('New space name')
  const warning = dialog.getByText(words.renamed, { exact: true })
  await expect(warning).toBeInViewport({ ratio: 1 })
  const rows = dialog.locator('[data-project]')
  await expect(rows).toHaveCount(12)
  const last = rows.last()
  await last.evaluate((row) => row.scrollIntoView({ block: 'end' }))
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(warning).toBeInViewport({ ratio: 1 })
  const row = present(await last.boundingBox(), 'last project')
  const note = present(await warning.boundingBox(), 'rename warning')
  expect(row.y + row.height).toBeLessThanOrEqual(note.y)
  await expect(save).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('rename-short.png') })
  await save.click()
  await expect(dialog).toBeHidden()
  expect(state.saves).toMatchObject([{ name: 'New space name' }])
})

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
  [
    'registry_restore_failed',
    409,
    'The space kept its previous settings. Check the project bindings',
    0,
  ],
  ['unreadable', 200, 'Could not confirm the save', 0],
] as const) {
  test(`a save answered with ${code} needs a fresh read before retry`, async ({ page }) => {
    await installSpaceWindowBackend(page, spaceWindowWorld())
    let sent = 0
    await page.route('**/api/planning/space/save', (route) => {
      sent += 1
      return route.fulfill({
        status,
        json: refusal(code),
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

test('a project still uses the proposed key, so correct it without losing the rename', async ({
  page,
}) => {
  const state = spaceWindowWorld()
  await installSpaceWindowBackend(page, state)
  await page.route(
    '**/api/planning/space/save',
    (route) =>
      route.fulfill({
        status: 409,
        json: { error: { code: 'registry', reason: 'key_bound', message: 'existing bindings' } },
      }),
    { times: 1 },
  )
  const { dialog, name, save } = await configure(page, 'DRF')
  const key = dialog.getByLabel(words.key, { exact: true })
  await name.fill('Renamed')
  await key.fill('OLD')
  await save.click()
  await expect(dialog).toContainText('projects are still bound to this key')
  await expect(save).toBeDisabled()
  await key.fill('FREE')
  await expect(name).toHaveValue('Renamed')
  await expect(dialog).not.toContainText('projects are still bound to this key')
  await save.click()
  await expect(dialog).toBeHidden()
  expect(state.saves).toMatchObject([{ name: 'Renamed', key: 'FREE' }])
})

function refusal(code: string) {
  if (code === 'unreadable') return {}
  if (code === 'registry_restore_failed')
    return { error: { code: 'registry', reason: code, message: 'storage' } }
  return { error: { code, message: code } }
}

test('a saved space with an incomplete registry rollback needs review before another write', async ({
  page,
}) => {
  const state = spaceWindowWorld()
  state.registryRefuses = 'registry_restore_failed'
  await installSpaceWindowBackend(page, state)
  const { dialog, name, save } = await configure(page, 'DRF')
  await name.fill('Renamed')
  await dialog.getByRole('combobox', { name: words.add }).click()
  await page.getByRole('option', { name: /lighthouse/u }).click()
  await save.click()
  await expect(dialog).toContainText('Space DRF was saved. Check the project bindings')
  await expect(dialog).toContainText('valkama projects check')
  await expect(name).toHaveValue('Renamed')
  await expect(save).toBeDisabled()
  await name.press('Enter')
  expect(state.saves).toHaveLength(1)
  expect(state.spaces.find(({ key }) => key === 'DRF')?.name).toBe('Renamed')
})
