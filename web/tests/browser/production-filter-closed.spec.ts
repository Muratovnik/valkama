/**
 * The filter's condition «Closed in a period», at a desktop's width and at a phone's in both
 * languages. An address with the condition and the state's category, as the Volumes page's Done
 * opens the board, shows the cards that came to be completed within the period's days and no
 * other, the first and the last day taken in whole; the filters' button counts the condition, and
 * the panel shows the days of the reader's own with the period, inside the window, where a day set
 * anew narrows the board on Apply. From the menu, the condition's row steps into its periods, and
 * «Days of my own» opens the panel.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import {
  addressState,
  boxOf,
  closedSpace,
  expectFilters,
  filtersButton,
  menu,
  openFacet,
  openPanel,
  openSpace,
  resetFilters,
  shownTiles,
} from './filterPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'

const DAYS = { cat: 'completed', period: 'custom', from: '2026-10-21', to: '2026-10-25' }
const WORDS = {
  en: {
    apply: 'Apply',
    from: 'From',
    own: 'Days of my own',
    range: 'Period',
    row: 'Closed in a period',
    field: 'Filter work',
    menu: 'Facets to filter by',
    period: 'Today',
  },
  ru: {
    apply: 'Применить',
    from: 'С',
    own: 'Свои дни',
    range: 'Период',
    row: 'Закрыто за период',
    field: 'Фильтр работы',
    menu: 'Признаки для фильтра',
    period: 'Сегодня',
  },
} as const
const CASES = [
  { width: 1280, locale: 'en' },
  { width: 390, locale: 'en' },
  { width: 390, locale: 'ru' },
] as const

async function open(page: Page, width: number, locale: string, state: Record<string, string>) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await openSpace(page, { width, items: closedSpace(), state })
}

for (const { width, locale } of CASES) {
  test(`at ${width}px in ${locale} an address closed in a period shows only the cards closed in it`, async ({
    page,
  }, testInfo) => {
    await open(page, width, locale, DAYS)
    // Done within the days, the first and the last taken in whole, and nothing that is not done.
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-406', 'MAIN-422'])
    // The condition and the state, counted on the button.
    await expectFilters(page, 2)
    await expect(page.locator('.workspace-figures')).toContainText(
      locale === 'ru' ? 'Закрыто 2' : 'Closed 2',
    )
    // The panel shows the days of the reader's own with the period, whole inside the window, under
    // the words that say what the choice is of.
    const panel = await openPanel(page)
    const named = panel.getByRole('group', { name: WORDS[locale].range, exact: true })
    await expect(named.getByRole('combobox', { name: WORDS[locale].range })).toBeVisible()
    await expect(panel.getByRole('combobox', { name: WORDS[locale].range })).toHaveText(
      WORDS[locale].own,
    )
    const days = panel.locator('input[type="date"]')
    await expect(days).toHaveCount(2)
    await expect(days.first()).toHaveValue('2026-10-21')
    await expect(days.last()).toHaveValue('2026-10-25')
    for (const day of await days.all()) {
      const { x, width: wide } = await boxOf(day)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + wide).toBeLessThanOrEqual(width)
    }
    await expectNoSilentClipping(page, `«Closed in a period» at ${width}px in ${locale}`)
    await panel.screenshot({
      path: testInfo.outputPath(`closed-days-${width}-${locale}.png`),
    })

    // A first day set anew is a draft, and on Apply it narrows the board and is the address's.
    await panel.getByLabel(WORDS[locale].from, { exact: true }).fill('2026-10-22')
    expect(addressState(page)).toMatchObject(DAYS)
    await panel.getByRole('button', { name: WORDS[locale].apply, exact: true }).click()
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-422'])
    await expect
      .poll(() => addressState(page))
      .toEqual({ ...DAYS, view: 'kanban', from: '2026-10-22' })
  })

  test(`at ${width}px in ${locale} the condition's row steps into its periods`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(2026, 9, 25, 12))
    await open(page, width, locale, {})
    await page.getByRole('combobox', { name: WORDS[locale].field }).press('ArrowDown')
    const menu = page.getByRole('listbox', { name: WORDS[locale].menu })
    await menu.getByRole('option', { name: WORDS[locale].row, exact: true }).click()
    await menu.getByRole('option', { name: WORDS[locale].period, exact: true }).click()
    await page.keyboard.press('Escape')
    await expectFilters(page, 1)
    await expect.poll(() => addressState(page)).toEqual({ view: 'kanban', period: 'today' })
    // Today's closed work alone; the days' fields are for days of the reader's own only.
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-422'])
    const panel = await openPanel(page)
    await expect(panel.getByRole('combobox', { name: WORDS[locale].range })).toHaveText(
      WORDS[locale].period,
    )
    await expect(panel.locator('input[type="date"]')).toHaveCount(0)
  })
}

for (const width of [1280, 390]) {
  test(`at ${width}px «Days of my own» in the menu opens the panel on both days`, async ({
    page,
  }, info) => {
    await page.clock.setFixedTime(new Date(2026, 9, 26, 12))
    await open(page, width, 'en', {})
    const original = await shownTiles(page)
    for (const [facet, value] of [
      ['State', 'Done'],
      ['Kind', 'Task'],
    ] as const) {
      await openFacet(page, facet)
      await menu(page).getByRole('option', { name: value, exact: true }).click()
      await page.keyboard.press('ArrowLeft')
    }
    await openFacet(page, 'Closed in a period')
    await expectFilters(page, 2)
    await menu(page).getByRole('option', { name: 'Days of my own' }).click()
    const panel = page.getByRole('dialog', { name: 'Filters' })
    const from = panel.getByLabel('From', { exact: true })
    const to = panel.getByLabel('To', { exact: true })
    await expect(menu(page)).toBeHidden()
    await expect(from).toBeInViewport({ ratio: 1 })
    await expect(to).toBeInViewport({ ratio: 1 })
    await from.fill('2026-10-22')
    await to.fill('2026-10-25')
    await page.screenshot({ path: info.outputPath(`custom-days-${width}.png`) })
    await panel.getByRole('button', { name: 'Apply' }).click()
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-422'])
    await expectFilters(page, 3)
    // «Any time» takes the condition out and leaves the two facets.
    await openPanel(page)
    await panel.getByRole('combobox', { name: 'Period' }).click()
    await page.getByRole('option', { name: 'Any time', exact: true }).click()
    await expect(from).toHaveCount(0)
    await panel.getByRole('button', { name: 'Apply' }).click()
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-406', 'MAIN-421', 'MAIN-422'])
    await expectFilters(page, 2)
    await resetFilters(page).click()
    await expect(filtersButton(page)).toBeFocused()
    await expectFilters(page, 0)
    await expect.poll(() => shownTiles(page)).toEqual(original)
  })
}
