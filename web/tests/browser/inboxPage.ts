/** The tabs of «Needs my answer» and the one menu beside them, in either language. */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

const TABS = {
  answer: /^(?:Answer|Ответить)(?: |$)/u,
  accept: /^(?:Accept|Принять)(?: |$)/u,
  findings: /^(?:Triage|Разобрать)(?: |$)/u,
  news: /^(?:New|Новое)(?: |$)/u,
} as const

type Choice = 'kind' | 'space' | 'view'

export const inboxTab = (dialog: Locator, tab: keyof typeof TABS) =>
  dialog.getByRole('tab', { name: TABS[tab] })

export const inboxMenu = (dialog: Locator) =>
  dialog.getByRole('button', { name: /^(?:Question actions|Действия с вопросами)$/u })

const options = (dialog: Locator, key: Choice) =>
  dialog.page().locator(`[data-choice="${key}"]`).getByRole('menuitemradio')

/** What one choice of the menu offers now; the menu is closed again. */
export async function offeredInMenu(dialog: Locator, key: Choice) {
  await inboxMenu(dialog).click()
  await expect(dialog.page().getByRole('menu')).toBeVisible()
  const offered = await options(dialog, key).allInnerTexts()
  await dialog.page().keyboard.press('Escape')
  await expect(dialog.page().getByRole('menu')).toHaveCount(0)
  return offered.map((label) => label.trim())
}

export async function chooseInMenu(dialog: Locator, key: Choice, label: string) {
  await inboxMenu(dialog).click()
  await options(dialog, key).filter({ hasText: label }).click()
  await expect(dialog.page().getByRole('menu')).toHaveCount(0)
}
