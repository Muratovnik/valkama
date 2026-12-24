/**
 * The names of these sessions for a page whose backend was installed without them: `openCard` of
 * `editorPage.ts` and what opens through it take it as their `prepare`.
 */
import type { Page } from '@playwright/test'

import type { NamedSession } from '@/shared/api/sessionNamesApi.ts'

import { namedSession } from '../support/sessionNames.ts'

export const serveSessionNames = (page: Page, sessions: readonly NamedSession[]) =>
  page.route('**/api/planning/sessions?*', (route) => {
    const asked = new URL(route.request().url()).searchParams.getAll('session_id')
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning-api',
        sessions: sessions.filter((one) => asked.includes(one.session_id)),
      },
    })
  })

/** The same where a conversation is told by its title alone, its id by its place among them. */
export const serveTitles = (page: Page, titles: string[], id: (index: number) => string) =>
  serveSessionNames(
    page,
    titles.map((title, index) => namedSession(id(index), { title })),
  )
