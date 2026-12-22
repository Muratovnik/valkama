/**
 * Two spaces in one store, and the shell's way of moving between them.
 *
 * The second space is empty, and its read can be made to wait: `hold` is asked once per
 * read and the answer goes out when what it returns settles.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import {
  dataScopeId,
  globalScope,
  planningReadyFor,
  shellSpaceFor,
  spaceRef,
  spaceScope,
} from './planningFixtures.ts'
import { emptyBoardFor, planningReadFor } from './planningReadFixture.ts'
import { boardScope, openBoardScope, visibleWorkspace } from './workspacePage.ts'

export const SECOND_KEY = 'NEXT'
export const SECOND_TITLE = 'Second space'
const secondSpace = { data_scope_id: dataScopeId, space_key: SECOND_KEY }

const ready = (interface_version: string, payload: unknown) =>
  JSON.stringify({
    interface_version,
    scope: globalScope,
    state: { interface_version: 'valkama-ui-state', status: 'ready', payload },
  })

/** «All spaces»: both spaces, the second with nothing in it yet, and as many empty ones more. */
function directory(more: number) {
  const { spaces } = planningReadyFor(spaceRef)
  const empty = [
    { space_ref: secondSpace, title: SECOND_TITLE },
    ...Array.from({ length: more }, (_, index) => ({
      space_ref: { data_scope_id: dataScopeId, space_key: `MORE${index}` },
      title: `Further space ${index}`,
    })),
  ]
  return {
    spaces: [
      ...spaces,
      ...empty.flatMap((other) =>
        spaces.map((space) => ({
          ...space,
          ...other,
          work_item_count: 0,
          numbers: { triage: 0, ready: 0, active: 0, review: 0, blocked: 0, waiting_owner: 0 },
        })),
      ),
    ],
    planning_spaces: [],
  }
}

/** Two spaces of one store; `hold` keeps the second's read until it settles. */
export async function serveTwoSpaces(page: Page, hold?: () => Promise<unknown>, more = 0) {
  await installBackend(page, {
    contextSpaces: [shellSpaceFor(spaceRef), { ...shellSpaceFor(secondSpace), name: SECOND_TITLE }],
  })
  await page.route(
    (url) => url.pathname === '/api/platform/planning',
    (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: ready('valkama-planning', directory(more)),
      }),
  )
  await page.route('**/api/planning?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('space_key') === SECOND_KEY) {
      await hold?.()
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(emptyBoardFor(SECOND_KEY, SECOND_TITLE)),
      })
      return
    }
    const response = planningReadFor(query)
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: JSON.stringify(response.body),
    })
  })
}

export const firstSpace = (state?: Record<string, string | boolean>) =>
  serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state })

/** Choose a place in the shell's space choice, by its name or key. */
export async function chooseScope(page: Page, name: string, from: 'board' | 'bar' = 'board') {
  const host = from === 'board' ? await openBoardScope(page) : visibleWorkspace(page)
  await host.locator('[data-scope-choice="space"] [role="combobox"]').click()
  await page.getByRole('option', { name: new RegExp(name, 'u') }).click()
}

export const inSecond = async (page: Page) => {
  await expect(page).toHaveURL(
    new RegExp(`/modules/planning/space/${dataScopeId}/${SECOND_KEY}(\\?|$)`, 'u'),
  )
  await expect(boardScope(page)).toHaveAccessibleDescription(SECOND_KEY)
}
