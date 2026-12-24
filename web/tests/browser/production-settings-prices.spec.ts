import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/**
 * Settings → Model prices against the whole built app, in Russian, whose words are the longer.
 * What the tab says is held by `settingsPrices.spec.ts`; here is how its table stands.
 */
test.use({ locale: 'ru-RU' })

test('an update leaves the table within the page, each model beside its prices', async ({
  page,
}) => {
  await installBackend(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: spaceScope,
      state: { section: 'prices' },
    }),
  )
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  const outcome = page.getByText('Изменились: gpt-example-5.')
  await expect(outcome).toBeVisible()
  const row = page.locator('[data-model="gpt-example-5"]')
  const name = row.getByRole('rowheader')
  const output = row.getByRole('cell').last()
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSilentClipping(page, `Russian model prices at ${width}px`)
    const beyond = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(beyond, `the page's overflow at ${width}px`).toBe(0)
    // The table's own frame scrolls where it must, and the model still names the price there.
    await output.scrollIntoViewIfNeeded()
    await expect(output, `the output price at ${width}px`).toBeInViewport({ ratio: 1 })
    await expect(name, `the model of that price at ${width}px`).toBeInViewport({ ratio: 1 })
  }
})

test('a price of the owner’s own is set from a phone and its row stands whole under it', async ({
  page,
}) => {
  await installBackend(page)
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: spaceScope,
      state: { section: 'prices' },
    }),
  )
  await page.getByRole('button', { name: 'Указать цену для claude-example-6' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('textbox', { name: 'Вход' }).fill('1,5')
  await form.getByRole('textbox', { name: 'Чтение кэша' }).fill('0,15')
  await form.getByRole('button', { name: 'Сохранить' }).click()
  const output = form.getByRole('textbox', { name: 'Выход' })
  await expect(output).toBeFocused()
  await expect(output).toHaveAccessibleDescription(/Укажите цену/u)
  await expectNoSilentClipping(page, 'the form of an own price at 390px')
  await output.fill('6')
  // Enter sends the form from the field it was mended in.
  await output.press('Enter')
  await expect(form).toBeHidden()
  const own = page.locator('[data-price-source="own"]')
  await expect(own.getByRole('cell', { name: '6,00' })).toBeVisible()
  await own.scrollIntoViewIfNeeded()
  await expect(own.getByRole('button', { name: 'Изменить цену claude-example-6' })).toBeInViewport({
    ratio: 1,
  })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSilentClipping(page, `an own price at ${width}px`)
  }
  // The names that stay beside their prices go under the tabs as the page scrolls.
  const tabs = page.getByRole('tablist', { name: 'Раздел настроек' })
  await page.setViewportSize({ width: 390, height: 480 })
  const name = page.locator('[data-model="claude-example-5"]').getByRole('rowheader')
  await name.evaluate((cell) => cell.scrollIntoView({ block: 'start' }))
  const uncovered = await tabs.evaluate((tabs) => {
    const { left, top, width, height } = tabs.getBoundingClientRect()
    return [0.1, 0.3, 0.6, 0.9].flatMap((x) =>
      [0.2, 0.5, 0.8].map((y) =>
        tabs.contains(document.elementFromPoint(left + width * x, top + height * y)),
      ),
    )
  })
  expect(uncovered, 'the points of the tabs the table does not cover').not.toContain(false)
})
