/**
 * The section «Context composition» as its specs reach it: the page in a language, the context
 * read answered as a test says, the panel and its rows by their role, and the tree opened to its
 * third level. The store's classes, sources and shares are the made-up store's
 * (`fixtures/contextSection.ts`).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { CONTEXT_SECTION } from '@/shared/api/analyticsAddress.ts'
import { messages } from '@/shared/i18n/index.ts'

import { asksContext } from '../fixtures/contextSection.ts'
import type { ContextAnswer } from '../fixtures/contextSection.ts'
import { pageAt } from './analyticsPage.ts'

export const LOCALES = ['ru', 'en'] as const
export type Locale = (typeof LOCALES)[number]
export const ADDRESS = pageAt({ by: CONTEXT_SECTION })

export const words = (locale: Locale) => messages[locale].analytics.context

export async function speak(page: Page, locale: Locale) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
}

type Served = 'failed' | 'hold' | ContextAnswer

/**
 * Answers the context read as `first` says, standing over the double's answer; the returned
 * function changes the answer for the reads after it.
 */
export async function serveContext(page: Page, first: Served) {
  let answer = first
  await page.route('**/api/analytics/usage?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    if (!asksContext(query)) await route.fallback()
    else if (answer === 'failed')
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    // A read held is never answered.
    else if (answer !== 'hold') await route.fulfill({ json: answer })
  })
  return (next: Served) => {
    answer = next
  }
}

export const panelOf = (page: Page) => page.locator('.context-panel')
export const rowsOf = (page: Page, role: string) =>
  panelOf(page).locator(`tbody tr[data-role="${role}"]`)

/** The classes of the store, and its sources and shares of the listing, as the tree holds them. */
export const CLASSES = ['tool', 'base', 'skill', 'user', 'instructions', 'output'] as const
export const SOURCES = 9
export const SHARES = 3

/**
 * Opens every row that holds others, down to the third level: each class, then the skill listing
 * as the skills open. What a reader opened stays open on the next width (`useFoldedTree`).
 */
export async function openAll(page: Page) {
  const closed = panelOf(page).locator('tbody tr[aria-expanded="false"] .tree-toggle')
  while ((await closed.count()) > 0) await closed.first().click()
  await expect(rowsOf(page, 'share')).toHaveCount(SHARES)
}
