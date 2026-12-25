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
import { openHome, SIZES, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'

const words = WORDS.en

async function configure(page: Page, key: string) {
  await openHome(page, { width: 390, height: 844 })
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
  await dialog.getByRole('button', { name: words.add, exact: true }).click()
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

test.describe('project drafts', () => {
  test.use({ hasTouch: true })

  test('a sorted addition, a folder and a manual replacement survive refusal and retry', async ({
    page,
  }) => {
    const state = spaceWindowWorld()
    state.projects.push({
      project_id: 'windmill',
      display_name: 'Windmill',
      default: false,
      space: null,
      root: 'D:/samples/windmill',
    })
    const initial = structuredClone(state.projects)
    await installSpaceWindowBackend(page, state)
    await page.emulateMedia({ colorScheme: 'dark' })
    const { dialog, save } = await configure(page, 'ATL')
    const row = dialog.locator('[data-project="windmill"]')
    const add = async () => {
      await dialog.getByRole('button', { name: words.add, exact: true }).click()
      await dialog.getByRole('combobox', { name: words.add }).fill('Windmill')
      await expect(row).toHaveCount(0)
      await page.getByRole('option', { name: /Windmill/u }).tap()
      await expect(row.getByText('Draft')).toBeInViewport()
    }
    await dialog.getByRole('button', { name: 'Default project' }).tap()
    await expect(dialog.getByText(/Existing tasks keep/u)).toBeVisible()
    await add()
    await dialog
      .getByRole('button', { name: words.cancel, exact: true })
      .filter({ hasText: words.cancel })
      .tap()
    await dialog.getByRole('button', { name: 'Discard', exact: true }).tap()
    await expect(dialog).toHaveCount(0)
    expect(state.projects).toEqual(initial)
    await page.getByRole('button', { name: words.configure('ATL') }).tap()
    await add()
    await dialog.getByRole('button', { name: words.add, exact: true }).tap()
    await dialog.locator('[data-part="from-folder"]').tap()
    const folder = dialog.getByLabel(words.folder, { exact: true })
    await folder.fill('D:/samples/atlas-api')
    await expect(dialog.locator('[data-part="add-folder"]')).toBeDisabled()
    await folder.fill('D:/samples/cobalt')
    await dialog.locator('[data-part="add-folder"]').tap()
    await expect(dialog.locator('[data-project="cobalt"] [data-part="fresh"]')).toBeInViewport()
    await dialog.locator('[data-project="atlas-web"] [data-part="remove"]').tap()
    const strip = dialog.locator('[data-part="exclude"]')
    await expect(strip).toContainText('D:/samples/cobalt')
    await strip.getByRole('combobox').tap()
    await page.getByRole('option', { name: /Windmill/u }).tap()
    await expect(strip).toContainText('D:/samples/windmill')
    await strip.getByRole('button', { name: 'Exclude', exact: true }).tap()
    await expect(row.getByRole('radio')).toBeChecked()
    state.registryRefuses = 'busy'
    await save.tap()
    await expect(dialog.locator('[data-part="notice"]')).toContainText('another command')
    expect(state.projects).toEqual(initial)
    await expect(row.getByRole('radio')).toBeChecked()
    await dialog.getByRole('button', { name: /Retry binding/u }).tap()
    await expect(dialog).toHaveCount(0)
    await openHome(page, { width: 390, height: 844 })
    await page.getByRole('button', { name: words.configure('ATL') }).tap()
    await expect(row.getByRole('radio')).toBeChecked()
    await expect(dialog.locator('[data-project="cobalt"]')).toHaveCount(1)
    await expect(dialog.locator('[data-part="fresh"]')).toHaveCount(0)
    await expect(save).toBeDisabled()
  })
})

for (const size of SIZES) {
  test.describe(`replacement in ${size.lang} at ${size.width}`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })
    const words = WORDS[size.lang]
    const exclude = size.lang === 'ru' ? 'Исключить' : 'Exclude'

    test('confirmed replacements hand focus to the next project or Add project', async ({
      page,
    }) => {
      await installSpaceWindowBackend(page, spaceWindowWorld())
      await page.emulateMedia({ colorScheme: 'light' })
      await openHome(page, size.width === 1280 ? { ...size, height: 720 } : size)
      await page.getByRole('button', { name: words.configure('ATL') }).click()
      const dialog = page.getByRole('dialog', { name: words.editTitle('ATL') })
      await dialog.getByRole('button', { name: words.add, exact: true }).click()
      const search = dialog.getByRole('combobox', { name: words.add })
      await search.click()
      await search.fill('light')
      await page.getByRole('option', { name: /lighthouse/u }).click()
      await expect(dialog.locator('[data-project]')).toHaveCount(3)
      const removeOf = (project: string) =>
        dialog.locator(`[data-project="${project}"] [data-part="remove"]`)
      const confirm = dialog.getByRole('button', { name: exclude, exact: true })
      await removeOf('atlas-web').click()
      await expect(dialog.locator('[data-part="exclude"]')).toContainText('lighthouse')
      await expect(dialog.getByRole('button', { name: words.save })).toBeDisabled()
      await confirm.click()
      await expect(removeOf('lighthouse')).toBeFocused()
      await expect(dialog.locator('[data-project="lighthouse"] input')).toBeChecked()
      await expect(dialog.locator('[data-project="atlas-web"]')).toHaveCount(0)
      await page.keyboard.press('Enter')
      await confirm.press('Enter')
      await expect(removeOf('atlas-api')).toBeFocused()
      await expect(dialog.locator('[data-project="atlas-api"] input')).toBeChecked()
      await page.keyboard.press('Enter')
      await expect(dialog.locator('[data-part="exclude"]')).toContainText(
        size.lang === 'ru' ? 'проектов не останется' : 'no projects will remain',
      )
      await confirm.press('Enter')
      await expect(dialog.locator('[data-project]')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: words.add, exact: true })).toBeFocused()
    })
  })
}
