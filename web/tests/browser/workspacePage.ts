import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

// A tab keeps its surface mounted when another occupies its place. These
// single-pane journeys follow the one workspace panel the reader can see.
export const visibleWorkspace = (page: Page) => page.locator('[role="tabpanel"][data-key]:visible')

/** In a single pane, a hidden tab can still hold its own inspector and draft. */
export const visibleCard = (page: Page) => page.locator('[data-workspace-card]:visible')

/** Entering the card by keyboard focuses its number. The first Escape belongs to its hint. */
export async function dismissNumberHint(page: Page, drawer: Locator) {
  const number = drawer.locator('.head-reference')
  await expect(number).toBeFocused()
  const hint = page.getByRole('tooltip')
  await expect(hint).toHaveText('Copy the number')
  await page.keyboard.press('Escape')
  await expect(hint).toBeHidden()
  await expect(number).toBeFocused()
}

/** The view switch belongs to the visible workspace. */
export const viewButton = (page: Page) => visibleWorkspace(page).locator('[data-workspace-view]')

export async function selectView(page: Page, name: string) {
  await viewButton(page).click()
  await page
    .locator('[data-choice="mode"]')
    .getByRole('menuitemradio', { name, exact: true })
    .click()
  await expect(page.getByRole('menu')).toBeHidden()
}

export async function chooseGrouping(page: Page, option: string, label = 'Grouping') {
  await page.getByRole('button', { name: label, exact: true }).click()
  await page
    .locator('[data-choice="grouping"]')
    .getByRole('menuitemradio', { name: option, exact: true })
    .click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** Whose button opens the choices: a board's toolbar's, or a report's and Participation's bar's. */
export type ScopeTrigger = 'board' | 'section'

/** The board keeps both selectors in a dialog, even when it occupies one pane. */
export const boardScope = (page: Page, from: ScopeTrigger = 'board') =>
  visibleWorkspace(page).locator(`[data-scope-choice="${from}"]`)

export async function openBoardScope(page: Page, from: ScopeTrigger = 'board') {
  await boardScope(page, from).click()
  return page.getByRole('dialog').filter({ has: page.locator('[data-scope-choice="space"]') })
}

const literal = (text: string) => text.replace(/[$()*+.?[\\\]^{|}]/gu, '\\$&')

/** The window's title for an open card, after any count of questions the owner has open. */
export function windowNaming(reference: string, title: string): RegExp {
  return new RegExp(`^(?:\\(\\S+\\) )?${literal(reference)} · ${literal(title)} · Valkama$`, 'u')
}

/** Every strip has a selection. The address identifies the current document. */
export const currentWorkspaceTab = (page: Page) =>
  page
    .locator('[data-workspace-tabs][data-address-group="true"]')
    .getByRole('tab', { selected: true })

/** In a workspace with one open card, its tab owns the way out. */
export const cardTabClose = (page: Page) =>
  page
    .locator('[data-workspace-tabs]')
    .getByRole('button', { name: /^(?:Close|Закрыть) MAIN-\d+/u })

export async function paneCommand(
  page: Page,
  name: string,
  activate: (item: Locator) => Promise<void> = (item) => item.click(),
) {
  const menu = page
    .getByRole('button', { name: /^(Arrange the selected tab|Расположить выбранную вкладку)$/u })
    .last()
  await activate(menu)
  await activate(page.getByRole('menuitem', { name, exact: true }))
}
