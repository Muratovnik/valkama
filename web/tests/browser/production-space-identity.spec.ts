/** A familiar key or project list is not enough to identify the edit that was reviewed. */
import { expect } from '@playwright/test'

import { present } from '../support/present.ts'
import { identity } from './planningFixtures.ts'
import { installSpaceWindowBackend, spaceWindowWorld } from './spaceWindowBackend.ts'
import { openPortfolio, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'

const words = WORDS.en

test('changing the default does not rename a space back after another window edited it', async ({
  page,
}) => {
  const state = spaceWindowWorld()
  await installSpaceWindowBackend(page, state)
  await openPortfolio(page, { width: 1280, height: 800 })
  await page.getByRole('button', { name: words.configure('ATL') }).click()
  const dialog = page.getByRole('dialog', { name: words.editTitle('ATL') })
  await dialog.locator('[data-project="atlas-api"] [data-part="default"]').check()
  const atlas = present(
    state.spaces.find((space) => space.key === 'ATL'),
    'Atlas',
  )
  atlas.name = 'Atlas II'
  const save = dialog.getByRole('button', { name: words.save })
  await save.click()
  await expect(dialog).toContainText('this space was renamed or replaced')
  await expect(save).toBeDisabled()
  await dialog.getByLabel(words.name, { exact: true }).press('Enter')
  expect(state.saves).toHaveLength(1)
  expect(atlas.name).toBe('Atlas II')
  expect(state.projects.find((project) => project.project_id === 'atlas-web')?.default).toBe(true)
})

test('a new empty space using a removed key and name survives the old confirmation', async ({
  page,
}) => {
  const state = spaceWindowWorld()
  await installSpaceWindowBackend(page, state)
  await openPortfolio(page, { width: 390, height: 844 })
  await page.getByRole('button', { name: words.configure('DRF') }).click()
  const dialog = page.getByRole('dialog', { name: words.editTitle('DRF') })
  await dialog.getByRole('button', { name: words.remove }).click()
  const old = present(
    state.spaces.find((space) => space.key === 'DRF'),
    'Drafts',
  )
  old.id = identity(970)
  await dialog.getByRole('button', { name: words.removeGo, exact: true }).click()
  await expect(dialog).toContainText('this space was renamed or replaced')
  await expect(dialog.getByRole('button', { name: words.removeGo, exact: true })).toHaveCount(0)
  expect(state.saves).toHaveLength(1)
  expect(state.spaces.map((space) => space.id)).toContain(identity(970))
})
