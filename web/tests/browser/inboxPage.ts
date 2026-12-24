/**
 * «Needs my answer», the section: the way to it, its tabs, the one menu beside them and its list
 * of questions, in either language.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/** Its row in the navigation, whatever number the row ends with. */
export const requestsRow = (page: Page) =>
  page.getByRole('button', { name: /^(?:Needs my answer|Ждут моего ответа)/u })

export const requestsSection = (page: Page) =>
  page.getByRole('main', { name: /^(?:Needs my answer|Ждут моего ответа)$/u })

export async function openRequests(page: Page) {
  await requestsRow(page).click()
  return requestsSection(page)
}

/** Below this width of the section its list and the question stand in turn (`RequestInbox`). */
const ROOM_FOR_BOTH = 752

/** The first question on show: beside the list it is there at once, and in its turn it is chosen. */
export async function firstOnShow(section: Locator) {
  const row = section.locator('.request-row').first()
  await expect(row).toBeVisible()
  const { width = 0 } = (await section.locator('.inbox').boundingBox()) ?? {}
  if (width < ROOM_FOR_BOTH) await row.click()
  await expect(section.locator('.request-card')).toBeVisible()
  return section
}

/** The rows of the list, by the words of the task's title or of the question. */
export const rowOf = (section: Locator, words: string | RegExp) =>
  section.locator('.request-row').filter({ hasText: words })

/** The way back from the question to the list, there only where they stand in turn. */
export const toList = (section: Locator) =>
  section.getByRole('button', { name: /^(?:To the list|К списку)$/u })

/** Leaves the question where it stands in the place of the list and the tabs. */
export async function leaveQuestion(section: Locator) {
  await expect(section).toBeVisible()
  for (const button of await toList(section).all()) await button.click()
}

/** Shows the list again where the question stands in its place. */
export async function showList(section: Locator) {
  await leaveQuestion(section)
  await expect(section.locator('.request-index').first()).toBeVisible()
}

/** Puts a question on show from the list, which a narrow section first has to go back to. */
export async function showQuestion(section: Locator, words: string | RegExp) {
  const row = rowOf(section, words).first()
  await expect(row).toBeAttached()
  await showList(section)
  await row.click()
  const shown = section.locator('.request-card')
  await expect(shown).toContainText(words)
  return shown
}

const TABS = {
  answer: /^(?:Answer|Ответить)(?: |$)/u,
  accept: /^(?:Accept|Принять)(?: |$)/u,
  start: /^(?:Start|Начать)(?: |$)/u,
  findings: /^(?:Triage|Разобрать)(?: |$)/u,
  news: /^(?:New|Новое)(?: |$)/u,
  decided: /^(?:Decided|Решено)$/u,
} as const

type Choice = 'kind' | 'space'

export const inboxTab = (section: Locator, tab: keyof typeof TABS) =>
  section.getByRole('tab', { name: TABS[tab] })

export const inboxMenu = (section: Locator) =>
  section.getByRole('button', { name: /^(?:Question actions|Действия с вопросами)$/u })

const options = (section: Locator, key: Choice) =>
  section.page().locator(`[data-choice="${key}"]`).getByRole('menuitemradio')

/** What one choice of the menu offers now; the menu is closed again. */
export async function offeredInMenu(section: Locator, key: Choice) {
  await inboxMenu(section).click()
  await expect(section.page().getByRole('menu')).toBeVisible()
  const offered = await options(section, key).allInnerTexts()
  await section.page().keyboard.press('Escape')
  await expect(section.page().getByRole('menu')).toHaveCount(0)
  return offered.map((label) => label.trim())
}

export async function chooseInMenu(section: Locator, key: Choice, label: string) {
  await inboxMenu(section).click()
  await options(section, key).filter({ hasText: label }).click()
  await expect(section.page().getByRole('menu')).toHaveCount(0)
}
