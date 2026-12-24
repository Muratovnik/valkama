/** The period of a page's bar: segments on a line, a list where the bar is as narrow as a phone. */
import type { Page } from '@playwright/test'

const PERIOD = /^(Period|Период)$/u

export const periodList = (page: Page) => page.getByRole('combobox', { name: PERIOD })

/** Chooses a period from the list, by its whole name. */
export async function choosePeriodListed(page: Page, name: string) {
  await periodList(page).click()
  await page.getByRole('option', { name, exact: true }).click()
}

/** The periods as segments. */
export const periods = (page: Page) => page.getByRole('radiogroup', { name: PERIOD })

/** Chooses a period among the segments, by its whole name. */
export const pressPeriod = (page: Page, name: string) =>
  periods(page).getByRole('radio', { name, exact: true }).click()
