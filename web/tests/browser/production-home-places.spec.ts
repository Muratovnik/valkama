/**
 * What stays where it is on the home page while its lists change (DESIGN.md, the waits and the
 * home page): a block read again waits as tall as it stood the last time, so the blocks under it
 * do not move with its answer; and the choice of the latest events stays under the pointer that
 * pressed it, however short the list it brings.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { messages } from '@/shared/i18n/index.ts'

import { outcomeRow } from '../support/outcomes.ts'
import { installBackend } from './backend.ts'
import { holdBack } from './heldWrite.ts'
import { globalScope, now } from './planningFixtures.ts'
import { asked, installQuestions, routeField } from './questionBackend.ts'
import { test } from './test.ts'

const HOME = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
const words = messages.en.home
const pageOf = (page: Page) => page.locator('[data-scroll-owner="home"]')
const block = (page: Page, name: 'events' | 'spaces' | 'waiting') =>
  pageOf(page).getByRole('region', { name: words[name], exact: true })
async function topOf(part: Locator) {
  const box = await part.boundingBox()
  return box?.y ?? Number.NaN
}
const topsOf = (parts: readonly Locator[]) => Promise.all(parts.map((part) => topOf(part)))

const DAY_MS = 86_400_000
/** Two days of five rows each. */
const ENDS = Array.from({ length: 10 }, (_, at) =>
  outcomeRow(`MAIN-${101 + at}`, {
    at: new Date(Date.parse(now) - (at < 5 ? 0 : DAY_MS)).toISOString(),
  }),
)

async function serve(page: Page) {
  await installBackend(page, { includeEmptySpace: true, outcomes: ENDS })
  await installQuestions(page, [
    asked({ fields: [routeField] }),
    asked({ fields: [routeField], request_id: '00000000-0000-4000-8000-000000000002' }),
    asked({ fields: [routeField], request_id: '00000000-0000-4000-8000-000000000003' }),
  ])
  await page.goto(HOME)
  await expect(block(page, 'waiting').getByRole('listitem')).toHaveCount(3)
  await expect(block(page, 'events').getByRole('listitem')).toHaveCount(10)
}

test('a block read again waits as tall as it stood, and its answer moves nothing under it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await serve(page)
  const under = [block(page, 'spaces'), block(page, 'events')]
  const stood = await topsOf(under)
  // The heights are written down once they have settled.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('valkama-wait-rooms')))
    .toMatch(/"home-waiting".*"home-spaces"|"home-spaces".*"home-waiting"/u)

  const { held, release } = holdBack()
  for (const read of ['**/api/modules/planning/requests?*', '**/api/platform/planning?*'])
    await page.route(read, async (route) => {
      await held
      await route.fallback()
    })
  await page.reload()
  await expect(block(page, 'waiting').locator('[data-part="wait-mark"]').first()).toBeVisible()
  expect(await topsOf(under), 'while it waits').toEqual(stood)
  release()
  await expect(block(page, 'waiting').getByRole('listitem')).toHaveCount(3)
  expect(await topsOf(under), 'once it is read').toEqual(stood)
})

test('the choice of the latest events stays where it was pressed as a shorter list comes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await serve(page)
  const choice = block(page, 'events').getByRole('radiogroup', { name: words.eventsKind.label })
  await pageOf(page).evaluate((box, by) => box.scrollBy(0, by), (await topOf(choice)) - 150)
  const pressed = await topOf(choice)
  const scrolled = await pageOf(page).evaluate((box) => box.scrollTop)
  expect(pressed, 'the choice stands near the top of the window').toBeCloseTo(150, 0)
  expect(scrolled, 'the page is scrolled down to it').toBeGreaterThan(200)

  await choice.getByRole('radio', { name: words.eventsKind.replies }).click()
  await expect(block(page, 'events')).toContainText(words.repliesEmpty)
  expect(await topOf(choice)).toBe(pressed)

  // The room under the short list goes as the reader scrolls back up.
  await pageOf(page).evaluate((box) => (box.scrollTop = 0))
  await expect
    .poll(() => pageOf(page).evaluate((box) => box.scrollHeight - box.clientHeight))
    .toBeLessThan(scrolled)
})
