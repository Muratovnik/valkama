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

/** The button of a report's bar and of Participation that says the scope and opens its choices.
 *  A board has none: its tab names the space. */
export const scopeButton = (page: Page) =>
  visibleWorkspace(page).locator('[data-scope-choice="section"]')

export async function openScope(page: Page) {
  await scopeButton(page).click()
  return page.getByRole('dialog').filter({ has: page.locator('[data-scope-choice="space"]') })
}

/** A space's board is what the reader is at: its tab is the one selected, its view on the bar. */
export async function expectBoardOf(page: Page, spaceKey: string) {
  await expect(currentWorkspaceTab(page)).toHaveAccessibleName(new RegExp(`\\b${spaceKey}\\b`, 'u'))
  await expect(viewButton(page)).toBeVisible()
}

/** The page of spaces, by the rail; a phone keeps the rail's entries behind one button. */
export async function openSpaces(page: Page) {
  const narrow = page.getByRole('button', { name: 'Sections', exact: true })
  if (await narrow.isVisible()) await narrow.click()
  await page.locator('.nav-item.module-planning:visible').click()
}

/** Go to a space's board from the page of spaces, the way a person leaves one board for another. */
export async function openSpaceBoard(page: Page, name: string) {
  await openSpaces(page)
  await visibleWorkspace(page)
    .getByRole('article')
    .filter({ hasText: name })
    .locator('[data-part="open-space"]')
    .click()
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
