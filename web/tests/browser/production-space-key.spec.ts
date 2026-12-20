/** Directory hints and write-time key collisions leave the same space draft editable. */
import { expect } from '@playwright/test'

import { identity } from './planningFixtures.ts'
import { installSpaceWindowBackend, spaceWindowWorld as world } from './spaceWindowBackend.ts'
import { openPortfolio, SIZES, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'

for (const size of SIZES) {
  const words = WORDS[size.lang]

  test.describe(`space key, ${size.lang} at ${size.width}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('an occupied key is refused before saving and a later collision preserves the draft', async ({
      page,
    }, info) => {
      const state = world()
      await installSpaceWindowBackend(page, state)
      await openPortfolio(page, size)
      await page.locator('[data-part="new-space"]').click()
      const dialog = page.getByRole('dialog', { name: words.newSpace })
      const name = dialog.getByLabel(words.name, { exact: true })
      const key = dialog.getByLabel(words.key, { exact: true })
      const create = dialog.getByRole('button', { name: words.create })
      await name.fill('Northwind two')
      await dialog.getByRole('button', { name: words.add, exact: true }).click()
      await dialog.getByRole('combobox', { name: words.add }).click()
      await page.getByRole('option', { name: /lighthouse/u }).click()
      const chosen = dialog.locator('[data-project="lighthouse"] [data-part="default"]')
      await expect(chosen).toBeChecked()
      await key.fill('nw')
      await key.press('Tab')
      await expect(key).toHaveAccessibleDescription(words.occupiedKey)
      await expect(create).toBeDisabled()
      expect(state.saves).toHaveLength(0)
      await page.screenshot({ path: info.outputPath(`occupied-${size.lang}-${size.width}.png`) })
      await key.fill('NW2')
      await expect(create).toBeEnabled()
      await expect(chosen).toBeChecked()
      // Another writer claims the key between the directory read and our save.
      state.spaces.push({
        id: identity(804),
        key: 'NW2',
        name: 'Another reader',
        issued: false,
        items: 0,
      })
      await create.click()
      await expect(dialog.getByRole('alert')).toHaveText(words.keyTaken)
      await expect(key).toHaveAccessibleDescription(words.replaceKey)
      await expect(create).toBeDisabled()
      await key.fill('NW3')
      await expect(dialog.getByRole('alert')).toBeHidden()
      await expect(name).toHaveValue('Northwind two')
      await expect(chosen).toBeChecked()
      await expect(create).toBeEnabled()
      expect(state.saves).toHaveLength(1)
      expect(state.spaces.map((space) => space.key)).toEqual(['ATL', 'NW', 'DRF', 'NW2'])
    })
  })
}
