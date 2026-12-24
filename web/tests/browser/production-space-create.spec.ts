/**
 * Creating a space in the real app, at 1280px, 620px and 390px, in English and in Russian, by the
 * window's contract in DESIGN.md («The space window»): two steps and one write at the end. The
 * first holds the name and the server's key for it, and a name that gives none is no error; the
 * second opens on the search for a project and can stay empty; «Back» keeps what was chosen.
 *
 * The server is `spaceWindowBackend.ts`'s double.
 */
import { expect } from '@playwright/test'

import { holdBack } from './heldWrite.ts'
import { installSpaceWindowBackend, spaceWindowWorld as world } from './spaceWindowBackend.ts'
import { describedText, measureDialog } from './spaceWindowMeasures.ts'
import { openHome, SIZES, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'
import { expectBoardOf } from './workspacePage.ts'

for (const size of SIZES) {
  const words = WORDS[size.lang]
  const tag = `${size.lang} ${size.width}`

  test.describe(`a new space, ${size.lang} at ${size.width}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('a new name cannot be saved with the previous automatic key', async ({ page }) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openHome(page, size)
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      const name = dialog.getByLabel(words.name, { exact: true })
      const key = dialog.getByLabel(words.key, { exact: true })
      const next = dialog.getByRole('button', { name: words.next, exact: true })
      await name.fill('Aurora')
      await expect(key).toHaveValue('AUR')
      await expect(next).toBeEnabled()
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
      await expect(next).toBeDisabled()
      const answered = page.waitForResponse('**/api/planning/space/key?*')
      release()
      await answered
      // No key came, which is no error of the reader's: the hint says the key's form.
      await expect(key).toHaveAccessibleDescription(words.keyInvalid)
      await expect(key).not.toHaveAttribute('aria-invalid', 'true')
      await expect(next).toBeDisabled()

      await name.fill('Orion')
      await expect(key).toHaveValue('ORI')
      await expect(next).toBeEnabled()

      await page.route('**/api/planning/space/key?*', (route) => route.abort())
      const failed = page.waitForEvent('requestfailed', (request) =>
        request.url().includes('/api/planning/space/key?'),
      )
      await name.fill('Бета')
      await failed
      await expect(key).toHaveValue('')
      await expect(next).toBeDisabled()
      await name.press('Enter')
      await expect(name).toBeVisible()
      expect(state.saves).toEqual([])
      await key.fill('BTA')
      await name.fill('Beta')
      await expect(key).toHaveValue('BTA')
      await expect(next).toBeEnabled()
    })

    test('creates a space in two steps: a name that gives no key is no error, a project joins as the default', async ({
      page,
    }, info) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openHome(page, size)
      await expect(page.locator('[data-part="unplaced"]')).toContainText('lighthouse')
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      await expect(dialog.getByLabel(words.name, { exact: true })).toBeFocused()
      await dialog.getByLabel(words.name, { exact: true }).fill('Атлас')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveAccessibleDescription(
        words.keyInvalid,
      )
      // The reader has typed no key, so its empty field is no error, and says the form once.
      await expect(dialog.getByLabel(words.key, { exact: true })).not.toHaveAttribute(
        'aria-invalid',
        'true',
      )
      const keyWords = await describedText(dialog.getByLabel(words.key, { exact: true }))
      expect(keyWords.match(words.keyRule), keyWords).toHaveLength(1)
      const next = dialog.getByRole('button', { name: words.next, exact: true })
      await expect(next).toBeDisabled()
      // A typed key of a wrong form is one, and says the same form once.
      await dialog.getByLabel(words.key, { exact: true }).fill('1')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveAttribute(
        'aria-invalid',
        'true',
      )
      const wrongWords = await describedText(dialog.getByLabel(words.key, { exact: true }))
      expect(wrongWords.match(words.keyRule), wrongWords).toHaveLength(1)
      await expect(next).toBeDisabled()
      await dialog.getByLabel(words.key, { exact: true }).fill('ats')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveValue('ATS')
      await measureDialog(page, info, `name ${tag}`, size.width)
      await next.click()
      // The projects are a step of their own, ready to search, which can stay empty.
      const search = dialog.getByRole('combobox', { name: words.add })
      await expect(search).toBeFocused()
      await expect(dialog.getByLabel(words.name, { exact: true })).toHaveCount(0)
      await expect(
        dialog.getByRole('button', { name: words.createBare, exact: true }),
      ).toBeEnabled()
      await search.click()
      await page.getByRole('option', { name: /lighthouse/u }).click()
      await expect(
        dialog.locator('[data-project="lighthouse"] [data-part="default"]'),
      ).toBeChecked()
      await measureDialog(page, info, `create ${tag}`, size.width)
      // The way back keeps what was chosen, and nothing is written before the last button.
      await dialog.getByRole('button', { name: words.back, exact: true }).click()
      await expect(dialog.getByLabel(words.name, { exact: true })).toHaveValue('Атлас')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveValue('ATS')
      expect(state.saves).toEqual([])
      await next.click()
      await expect(dialog.locator('[data-project]')).toHaveCount(1)
      await dialog.getByRole('button', { name: words.create, exact: true }).click()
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
      await expectBoardOf(page, 'ATS')
    })

    test('a space can be created without projects', async ({ page }) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openHome(page, size)
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      await dialog.getByLabel(words.name, { exact: true }).fill('Aurora')
      await expect(dialog.getByLabel(words.key, { exact: true })).toHaveValue('AUR')
      await dialog.getByRole('button', { name: words.next, exact: true }).click()
      await dialog.getByRole('button', { name: words.createBare, exact: true }).click()
      await expect(dialog).toBeHidden()
      expect(state.saves).toHaveLength(1)
      expect(state.saves[0]).toMatchObject({ name: 'Aurora', key: 'AUR', projects: [] })
      await expectBoardOf(page, 'AUR')
    })
  })
}
