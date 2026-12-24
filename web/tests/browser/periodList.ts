/** The period of a page's bar: segments on a line, a list where the bar is as narrow as a phone. */
import type { Page } from '@playwright/test'

const PERIOD = /^(Period|Период)$/u

export const periodList = (page: Page) => page.getByRole('combobox', { name: PERIOD })

/** Chooses a period from the list, by its whole name. */
export async function choosePeriodListed(page: Page, name: string) {
  await periodList(page).click()
  await page.getByRole('option', { name, exact: true }).click()
}

/** The panel the days of the reader's own period stand in, once it is asked for. */
const daysPanel = (page: Page) =>
  page.getByRole('dialog', { name: /^(Days of the period|Дни периода)$/u })
/** Its two fields, the first day and the last. */
export const dayFields = (page: Page) => daysPanel(page).locator('input[type="date"]')

/** The reader's own period among the segments, the last of them, named by its days once chosen. */
export const ownPeriod = (page: Page) => periods(page).getByRole('radio').last()

/** The periods as segments. */
export const periods = (page: Page) => page.getByRole('radiogroup', { name: PERIOD })

/** Chooses the reader's own period, of a list or of segments, which opens the panel of its days. */
export async function chooseOwnPeriod(page: Page) {
  const listed = periodList(page)
  await listed.or(periods(page)).first().waitFor()
  if (!(await listed.isVisible())) return ownPeriod(page).click()
  await listed.click()
  return page.getByRole('option', { name: /^(Custom|Свой)$/u }).click()
}

/** Chooses a period among the segments, by its whole name. */
export const pressPeriod = (page: Page, name: string) =>
  periods(page).getByRole('radio', { name, exact: true }).click()
