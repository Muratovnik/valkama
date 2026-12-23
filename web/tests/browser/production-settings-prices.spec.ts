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
