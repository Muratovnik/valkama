/**
 * The space window in the real app, at 1280px, 620px and 390px, in English and in Russian.
 *
 * The oracle is the window's contract in DESIGN.md («The space window») and in the connection
 * contract («The owner's space window»): «New space» and each main-store card's «Configure
 * space» open it; a new space takes the server's key for its name, or says why a name gives
 * none; the default project has no remove while the space has others, and another space's
 * default that keeps others is offered but not choosable; a key stands as text once the space
 * has issued a number; only an empty space offers Remove, after a question; one save sends
 * the intended change; a refusal keeps what was typed and says why in the reader's language, and
 * a creation whose binding the registry refused stays open as that space's edit, whose save
 * names the space. Each run checks that the window stays inside the window's width, prints
 * what it measured and keeps a picture.
 *
 * The server is `spaceWindowBackend.ts`'s double, which changes its spaces and projects as
 * the real save does.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { holdBack } from './heldWrite.ts'
import { identity } from './planningFixtures.ts'
import {
  installSpaceWindowBackend,
  spaceRefOf as ref,
  spaceWindowWorld as world,
} from './spaceWindowBackend.ts'
import { describedText, measureDialog, menuBesideChoice } from './spaceWindowMeasures.ts'
import { openPortfolio, SIZES, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'
import { boardScope, openBoardScope } from './workspacePage.ts'

test('the rail edits its own space without switching boards and creates separately', async ({
  page,
}) => {
  const state = world()
  await installSpaceWindowBackend(page, state)
  await openPortfolio(page, { width: 1440, height: 900 })
  await page.locator('[data-nav-space="ATL"]').getByRole('link').click()
  const selected = page.locator('[data-nav-space="ATL"]').getByRole('link')
  await expect(selected).toHaveAttribute('aria-current', 'location')
  const menu = page.getByRole('button', { name: 'Space actions · NW' })
  await menu.focus()
  await menu.press('ArrowDown')
  const configure = page.getByRole('menuitem', { name: WORDS.en.configureEntry })
  await expect(configure).toBeFocused()
  await expect(page.getByRole('menuitem', { name: 'Add project…' })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: 'Move down' })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: 'Restore default order' })).toBeDisabled()
  await configure.press('Enter')
  const edit = page.getByRole('dialog', { name: WORDS.en.editTitle('NW') })
  await expect(edit.getByLabel(WORDS.en.name, { exact: true })).toHaveValue('Northwind')
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await expect(selected).toHaveAttribute('aria-current', 'location')
  await page.locator('.spaces-heading').getByRole('button', { name: WORDS.en.newSpace }).click()
  const create = page.getByRole('dialog', { name: WORDS.en.newSpace })
  await expect(create.getByLabel(WORDS.en.name, { exact: true })).toHaveValue('')
  expect(state.saves).toEqual([])
})

for (const size of SIZES) {
  const words = WORDS[size.lang]
  const failedHint = size.lang === 'ru' ? /сервер не ответил/u : /the server did not answer/u
  const tag = `${size.lang} ${size.width}`
  const defaultHint =
    size.lang === 'ru'
      ? 'Основной проект задаёт рабочую папку пространства. Он выбран для новых задач, если нет фильтра по проекту. У существующих задач сохраняются их проекты. Задачи без проекта используют новую рабочую папку.'
      : 'The default project sets the space’s working folder and is selected for new tasks unless you filter by project. Existing tasks keep their projects. Tasks without a project use the new working folder.'

  const addProject = size.lang === 'ru' ? 'Добавить проект…' : 'Add project…'

  test.describe(`the space window, ${size.lang} at ${size.width}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('a new name cannot be saved with the previous automatic key', async ({ page }) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      const name = dialog.getByLabel(words.name, { exact: true })
      const key = dialog.getByLabel(words.key, { exact: true })
      const create = dialog.getByRole('button', { name: words.create })
      await name.fill('Aurora')
      await expect(key).toHaveValue('AUR')
      await expect(create).toBeEnabled()
      const requested = holdBack()
      const { held, release } = holdBack()
      await page.route(
        '**/api/planning/space/key?*',
        async (route) => {
          requested.release()
          await held
          await route.fulfill({ status: 503, json: {} })
        },
        { times: 1 },
      )
      await name.fill('Reef')
      await requested.held
      await expect(key).toHaveValue('')
      await expect(create).toBeDisabled()
      release()
      await expect(key).toHaveAccessibleDescription(failedHint)
      await expect(create).toBeDisabled()

      await name.fill('Orion')
      await expect(key).toHaveValue('ORI')
      await expect(create).toBeEnabled()

      await page.route('**/api/planning/space/key?*', (route) => route.abort())
      const failed = page.waitForEvent('requestfailed', (request) =>
        request.url().includes('/api/planning/space/key?'),
      )
      await name.fill('Бета')
      await failed
      await expect(key).toHaveValue('')
      await expect(create).toBeDisabled()
      await name.press('Enter')
      expect(state.saves).toEqual([])
      await key.fill('BTA')
      await name.fill('Beta')
      await expect(key).toHaveValue('BTA')
      await expect(create).toBeEnabled()
    })

    test('creates a space: a Cyrillic name gives no key, a typed one does, a project joins as the default', async ({
      page,
    }, info) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      await expect(page.locator('[data-part="unplaced"]')).toContainText('lighthouse')
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      await expect(dialog.getByLabel(words.name, { exact: true })).toBeFocused()
      await dialog.getByLabel(words.name, { exact: true }).fill('Атлас')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveAccessibleDescription(
        words.keyInvalid,
      )
      // The key's form is said once, by the reason: a hint that says it again is a second
      // sentence about one rule.
      const keyWords = await describedText(dialog.getByLabel(words.key, { exact: true }))
      expect(keyWords.match(words.keyRule), keyWords).toHaveLength(1)
      await expect(dialog.getByRole('button', { name: words.create })).toBeDisabled()
      await dialog.getByLabel(words.key, { exact: true }).fill('ats')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveValue('ATS')
      await dialog.getByRole('combobox', { name: words.add }).click()
      await page.getByRole('option', { name: /lighthouse/u }).click()
      await expect(
        dialog.locator('[data-project="lighthouse"] [data-part="default"]'),
      ).toBeChecked()
      await measureDialog(page, info, `create ${tag}`, size.width)
      await dialog.getByRole('button', { name: words.create }).click()
      await expect(dialog).toBeHidden()
      expect(state.saves).toEqual([
        {
          name: 'Атлас',
          key: 'ATS',
          expected_registry: { lighthouse: { space: null, default: false } },
          projects: [{ project_id: 'lighthouse', default: true }],
          new_projects: [],
          author: 'user',
        },
      ])
      await expect(boardScope(page)).toHaveAccessibleDescription('ATS')
    })

    test('the portfolio and board create a space and the board configures its own space', async ({
      page,
    }) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      const menu = page.getByRole('button', { name: words.menu, exact: true })
      await menuBesideChoice(page)
      // Over every space there is no chosen space to configure.
      await menu.click()
      await expect(page.getByRole('menuitem')).toHaveText([words.createEntry])
      await page.getByRole('menuitem', { name: words.createEntry }).click()
      const created = page.getByRole('dialog', { name: words.newSpace })
      await expect(created.getByLabel(words.name, { exact: true })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(created).toBeHidden()
      await expect(menu).toBeFocused()

      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: { kind: 'space', space_ref: ref('ATL') },
        }),
      )
      const choices = await openBoardScope(page)
      await expect(choices.locator('[data-scope-choice="space"]')).toContainText('ATL')
      await choices.getByRole('button', { name: words.createEntry }).click()
      await expect(created.getByLabel(words.name, { exact: true })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(boardScope(page)).toBeFocused()
      await boardScope(page).click()
      // A slow or failed read must not revert to the previous creation's title.
      await page.route('**/api/planning/space/form*', (route) => route.fulfill({ status: 503 }), {
        times: 1,
      })
      await choices.getByRole('button', { name: words.configureEntry }).click()
      const edited = page.getByRole('dialog', { name: words.editTitle('ATL') })
      await expect(edited.getByRole('alert')).toBeVisible()
      await expect(edited.getByRole('button', { name: words.save })).toBeDisabled()
      await edited.getByRole('alert').getByRole('button').click()
      await expect(edited.locator('[data-project]')).toHaveCount(2)
      await page.keyboard.press('Escape')
      await expect(edited).toBeHidden()
      await expect(boardScope(page)).toBeFocused()
      await boardScope(page).click()
      await choices.getByRole('button', { name: addProject }).click()
      const adding = page.getByRole('dialog', {
        name: size.lang === 'ru' ? 'Добавить проект в ATL' : 'Add a project to ATL',
      })
      const search = adding.getByRole('combobox', { name: words.add })
      await expect(search).toBeFocused()
      await expect(search).toBeInViewport()
      await expect(adding.getByLabel(words.name, { exact: true })).toHaveCount(0)
      await expect(adding.locator('[data-part="key-locked"]')).toHaveCount(0)
      await expect(adding.getByRole('button', { name: words.remove, exact: true })).toHaveCount(0)
      await expect(adding.getByRole('radiogroup')).toHaveAccessibleDescription(defaultHint)
      // An edit could already be saved when the user starts a second project.
      await search.fill('lighthouse')
      await page.getByRole('option', { name: /lighthouse/u }).click()
      await expect(adding.getByRole('button', { name: words.save })).toBeEnabled()
      const fromFolder = adding.locator('[data-part="from-folder"]')
      await fromFolder.click()
      const folder = adding.locator('[data-part="folder"] input').first()
      await expect(folder).toBeFocused()
      await expect(adding.getByRole('button', { name: words.save })).toBeDisabled()
      await folder.fill('/work/cobalt')
      await page.keyboard.press('Enter')
      await expect(adding.locator('[data-project="cobalt"]')).toHaveCount(1)
      await expect(fromFolder).toBeFocused()
      await expect(adding.getByRole('button', { name: words.save })).toBeEnabled()
      expect(state.saves).toEqual([])
    })

    test('while the main store cannot be written the scope dialog offers no way to write', async ({
      page,
    }) => {
      const state = world()
      state.writable = false
      await installSpaceWindowBackend(page, state)
      await page.setViewportSize({ width: size.width, height: size.height })
      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: { kind: 'space', space_ref: ref('ATL') },
        }),
      )
      const choices = await openBoardScope(page)
      await expect(choices.locator('[data-scope-choice="space"]')).toContainText('ATL')
      await expect(choices.getByRole('button', { name: words.createEntry })).toBeDisabled()
      await expect(
        page.locator('[data-nav-space="ATL"]').getByRole('button', { name: /ATL/ }),
      ).toHaveCount(0)
      await expect(
        page.locator('.spaces-heading').getByRole('button', { name: words.newSpace }),
      ).toHaveCount(0)
      await expect(choices.getByRole('button', { name: words.configureEntry })).toHaveCount(0)
      await expect(choices.getByRole('button', { name: addProject })).toHaveCount(0)
    })

    test('edits a space: renames it, adds and removes a project, changes the default', async ({
      page,
    }, info) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      await page.getByRole('button', { name: words.configure('ATL') }).click()
      const dialog = page.getByRole('dialog', { name: words.editTitle('ATL') })
      await expect(dialog.locator('[data-project]')).toHaveCount(2)
      // The key is in the numbers of the space's work, so it stands as text.
      await expect(dialog.locator('[data-part="key-locked"]')).toContainText(words.locked)
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveCount(0)
      await expect(dialog.getByText(defaultHint, { exact: true })).toBeVisible()
      // The default has no remove while the space has another project.
      await expect(dialog.locator('[data-project="atlas-web"] [data-part="remove"]')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: words.remove })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: words.save })).toBeDisabled()

      const name = dialog.getByLabel(words.name, { exact: true })
      expect(await describedText(name)).not.toContain(words.renamed)
      await name.fill('Atlas works')
      await expect(name).toHaveAccessibleDescription(new RegExp(words.renamed, 'u'))
      const search = dialog.getByRole('combobox', { name: words.add })
      await search.click()
      // Another space's default, which that space keeps others beside, is offered with its
      // reason and cannot be chosen: Enter on it alone adds nothing, beside a press that adds
      // lighthouse.
      const held = page.getByRole('option', { name: /nw-app/u })
      await expect(held).toContainText(words.held)
      await expect(held).toHaveAttribute('data-disabled', '')
      // A screen reader announces it as unavailable, which `data-disabled` does not say.
      await expect(held).toHaveAttribute('aria-disabled', 'true')
      await search.fill('nw-app')
      await expect(page.getByRole('option')).toHaveCount(1)
      await search.press('Enter')
      await expect(dialog.locator('[data-project="nw-app"]')).toHaveCount(0)
      await search.fill('light')
      await page.getByRole('option', { name: /lighthouse/u }).click()
      await expect(dialog.locator('[data-project="lighthouse"]')).toHaveCount(1)
      await dialog.locator('[data-project="atlas-api"] [data-part="default"]').check()
      await dialog.locator('[data-project="atlas-web"] [data-part="remove"]').click()
      await expect(dialog.locator('[data-project]')).toHaveCount(2)
      await measureDialog(page, info, `edit ${tag}`, size.width)
      await dialog.getByRole('button', { name: words.save }).click()
      await expect(dialog).toBeHidden()
      expect(state.saves).toEqual([
        {
          space: ref('ATL'),
          expected_space: { planning_space_id: identity(801), name: 'Atlas' },
          name: 'Atlas works',
          key: 'ATL',
          expected_registry: {
            'atlas-web': { space: ref('ATL'), default: true },
            'atlas-api': { space: ref('ATL'), default: false },
            'lighthouse': { space: null, default: false },
          },
          projects: [
            { project_id: 'atlas-api', default: true },
            { project_id: 'lighthouse', default: false },
          ],
          new_projects: [],
          author: 'user',
        },
      ])
      // The page reads the registry again: lighthouse is in a space now, atlas-web in none.
      await expect(page.locator('[data-part="unplaced"]')).toContainText('atlas-web')
      await expect(page.locator('[data-part="unplaced"]')).not.toContainText('lighthouse')
    })

    test('a removed project’s row hands the focus to the next remove, else the one before, else to the search', async ({
      page,
    }) => {
      await installSpaceWindowBackend(page, world())
      await openPortfolio(page, size)
      await page.getByRole('button', { name: words.configure('ATL') }).click()
      const dialog = page.getByRole('dialog', { name: words.editTitle('ATL') })
      const search = dialog.getByRole('combobox', { name: words.add })
      await search.click()
      await search.fill('light')
      await page.getByRole('option', { name: /lighthouse/u }).click()
      // By name: atlas-api, then the default atlas-web, which has no remove, then lighthouse.
      await expect(dialog.locator('[data-project]')).toHaveCount(3)
      const removeOf = (project: string) =>
        dialog.locator(`[data-project="${project}"] [data-part="remove"]`)
      const ringed = (project: string) =>
        removeOf(project).evaluate((node) => node.matches(':focus-visible'))

      // A press: the next remove takes the focus, past the default's row, and no ring.
      await removeOf('atlas-api').click()
      await expect(dialog.locator('[data-project="atlas-api"]')).toHaveCount(0)
      await expect(removeOf('lighthouse')).toBeFocused()
      expect(await ringed('lighthouse')).toBe(false)
      // A key on the last row: the one before takes it, ringed; alone, the default has a remove.
      await page.keyboard.press('Enter')
      await expect(dialog.locator('[data-project="lighthouse"]')).toHaveCount(0)
      await expect(removeOf('atlas-web')).toBeFocused()
      expect(await ringed('atlas-web')).toBe(true)
      // The last row: «Add project» takes it.
      await page.keyboard.press('Enter')
      await expect(dialog.locator('[data-project]')).toHaveCount(0)
      await expect(search).toBeFocused()
    })

    test('changes the key of a space that has issued no number, then removes the empty space', async ({
      page,
    }, info) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      await page.getByRole('button', { name: words.configure('DRF') }).click()
      let dialog = page.getByRole('dialog', { name: words.editTitle('DRF') })
      const key = dialog.getByLabel(words.key, { exact: true })
      await expect(key).toHaveValue('DRF')
      await key.fill('DRAFT')
      await dialog.getByRole('button', { name: words.save }).click()
      await expect(dialog).toBeHidden()
      expect(state.saves.at(-1)).toEqual({
        space: ref('DRF'),
        expected_space: { planning_space_id: identity(803), name: 'Drafts' },
        name: 'Drafts',
        key: 'DRAFT',
        expected_registry: {},
        projects: [],
        new_projects: [],
        author: 'user',
      })
      await page.getByRole('button', { name: words.configure('DRAFT') }).click()
      dialog = page.getByRole('dialog', { name: words.editTitle('DRAFT') })
      await dialog.getByRole('button', { name: words.remove }).click()
      // The question is asked in the window before anything is removed.
      expect(state.saves).toHaveLength(1)
      await measureDialog(page, info, `remove ${tag}`, size.width)
      await dialog.getByRole('button', { name: words.removeGo, exact: true }).click()
      await expect(dialog).toBeHidden()
      const removed = {
        space: ref('DRAFT'),
        expected_space: { planning_space_id: identity(803), name: 'Drafts' },
        remove: true,
        expected_registry: {},
        author: 'user',
      }
      expect(state.saves.at(-1)).toEqual(removed)
      await expect(page.getByRole('button', { name: words.configure('DRAFT') })).toHaveCount(0)
    })

    test('a creation whose binding the registry refused stays open as that space’s edit', async ({
      page,
    }, info) => {
      const state = world()
      state.spaces = state.spaces.filter((space) => space.key !== 'ATL')
      state.projects = state.projects.filter((project) => project.space !== 'ATL')
      state.registryRefuses = 'busy'
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      await dialog.getByLabel(words.name, { exact: true }).fill('Atlas')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveValue('ATL')
      await dialog.getByRole('combobox', { name: words.add }).click()
      await page.getByRole('option', { name: /lighthouse/u }).click()
      await dialog.getByRole('button', { name: words.create }).click()
      const edit = page.getByRole('dialog', { name: words.editTitle('ATL') })
      await expect(edit.locator('[data-part="notice"]')).toHaveText(words.busy)
      await expect(edit.locator('[data-project="lighthouse"]')).toHaveCount(1)
      await measureDialog(page, info, `refused ${tag}`, size.width)
      await edit.getByRole('button', { name: words.retry }).click()
      await expect(edit).toBeHidden()
      expect(state.saves).toHaveLength(2)
      expect(state.saves[1]).toEqual({
        space: ref('ATL'),
        expected_space: { planning_space_id: identity(810), name: 'Atlas' },
        name: 'Atlas',
        key: 'ATL',
        expected_registry: { lighthouse: { space: null, default: false } },
        projects: [{ project_id: 'lighthouse', default: true }],
        new_projects: [],
        author: 'user',
      })
      expect(state.spaces.filter((space) => space.key === 'ATL')).toHaveLength(1)
    })
  })
}
