/**
 * Settings → Participation as its browser specs open it: the routes that answer it, the page at a
 * width, and a row of it with what stands chosen there.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { participationDouble } from '../support/participationDouble.ts'
import type { ParticipationDoubleState, Write } from '../support/participationDouble.ts'
import { globalScope, planningReadModel, spaceRef, spaceScope } from './planningFixtures.ts'

const state = { section: 'participation' }
const IN_SPACE = serializePlatformRoute({ module_id: 'settings', scope: spaceScope, state })
export const ALL_SPACES = serializePlatformRoute({
  module_id: 'settings',
  scope: globalScope,
  state,
})

/** The participation routes and the space's settings write; routed after the backend, so they win. */
export async function installParticipation(
  page: Page,
  given: ParticipationDoubleState = {},
  refuse: (write: Write) => string | null = () => null,
) {
  const double = participationDouble(given, refuse)
  type ScopedWrite = Omit<Write, 'space'> & { space: typeof spaceRef | null }
  const writes: ScopedWrite[] = []
  const launches: ScopedWrite[] = []
  await page.route(
    (url) => url.pathname === '/api/planning/participation',
    (route) => {
      const request = route.request()
      if (request.method() !== 'POST') {
        const space = new URL(request.url()).searchParams.get('space_key')
        return route.fulfill({ json: double.read(space) })
      }
      const body = request.postDataJSON() as ScopedWrite
      writes.push(body)
      const answer = double.write({ ...body, space: body.space?.space_key ?? null })
      return route.fulfill({ status: answer.status, json: answer.body })
    },
  )
  await page.route(
    (url) => url.pathname === '/api/planning/space/settings',
    (route) => {
      const body = route.request().postDataJSON() as ScopedWrite
      launches.push(body)
      return route.fulfill({
        json: {
          ...planningReadModel.planning_space,
          workflow: planningReadModel.workflow,
          launch_place: body.launch_place,
        },
      })
    },
  )
  return { writes, launches }
}

export async function openParticipation(page: Page, width: number, address = IN_SPACE) {
  await page.setViewportSize({ width, height: 1000 })
  await page.goto(address)
  await expect(page.locator('[data-participation-row="set"]')).toBeVisible()
}

/** A row of the page by its key. */
export const row = (page: Page, key: string) => page.locator(`[data-participation-row="${key}"]`)
export const checked = (place: Locator) => place.locator('[role="radio"][aria-checked="true"]')
/** The mark of a value of the space's own, and the way back from it; neither on a row that inherits. */
export const ownMark = (page: Page, key: string) => row(page, key).locator('[data-part="own-mark"]')
export const giveBack = (page: Page, key: string) =>
  row(page, key).getByRole('button', { name: /^Use shared: /u })
