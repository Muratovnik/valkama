/**
 * A card whose question stands below its first screen, the ways an order to go to it arrives, and
 * where the reader ends up: what the specs of a question's reveal share.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installDiscussionBackend } from './discussionBackend.ts'
import { frames } from './frames.ts'
import { blockedWorkItem, identity, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { installQuestions } from './questionBackend.ts'
import { visibleCard as drawerOf } from './workspacePage.ts'

export const ASKED = workItemRef.reference
export const OTHER = blockedWorkItem.reference
const REVEAL = 'reveal=question'

export const cardRoute = (reference: string) =>
  serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    entity: planningWorkItemEntity({ space_ref: spaceRef, reference }),
  })
export const askingRoute = (reference: string) => `${cardRoute(reference)}&${REVEAL}`
export const toastAddress = (reference: string) => `/open/${reference}?in=browser&${REVEAL}`

/** A card whose question stands well below its first screen, on a backend under the test. */
export async function installLongCard(page: Page, entries: InputRequestEntry[]) {
  const backend = await installDiscussionBackend(page)
  backend.item.checklist = Array.from({ length: 40 }, (_, index) => ({
    id: identity(400 + index),
    text: `Step ${index + 1}`,
    done: false,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  }))
  const requests = await installQuestions(page, entries)
  // What the listener does with the short address: it keeps this one order and nothing else.
  await page.route(
    (url) => url.pathname.startsWith('/open/'),
    (route) => {
      const url = new URL(route.request().url())
      const reference = url.pathname.slice('/open/'.length)
      const asks = url.searchParams.getAll('reveal').join(',') === 'question'
      const order = url.searchParams.get('request_id')
      const exact = order ? `&request_id=${order}` : ''
      return route.fulfill({
        status: 302,
        headers: { Location: asks ? askingRoute(reference) + exact : cardRoute(reference) },
      })
    },
  )
  return { backend, requests }
}

/** The page side of the desktop bridge, and a way to act as the main process handing over. */
export async function asDesktop(page: Page) {
  await page.addInitScript(() => {
    const desktop = window as unknown as Window & { handOver: (route: string) => void }
    window.valkamaDesktop = {
      onOpenRoute(listener: (route: string) => void) {
        desktop.handOver = listener
      },
    } as unknown as typeof window.valkamaDesktop
  })
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documents.push(request.url())
  })
  return {
    documents,
    handOver: (route: string) =>
      page.evaluate((target) => {
        ;(window as unknown as { handOver: (route: string) => void }).handOver(target)
      }, route),
  }
}

export const cardOf = (page: Page) => drawerOf(page).locator('.request-card')
export const scrollerOf = (page: Page) => drawerOf(page).locator('.drawer-frame-body')
export const goTo = (page: Page, y = 0) =>
  scrollerOf(page).evaluate((node, at) => node.scrollTo(0, at), y)
export const scrolled = (page: Page) => scrollerOf(page).evaluate((element) => element.scrollTop)

/** A read the server answers when the test says so. */
export function answerLater() {
  const later: { promise?: Promise<void>; resolve?: () => void } = {}
  later.promise = new Promise<void>((done) => (later.resolve = done))
  return later
}

/** Whatever a read that has answered was going to do has been done and painted. */
export const afterPaint = (page: Page) => frames(page.locator(':root'))

/** The first line of the question stands in view, under the tabs, with the keyboard on its field. */
export async function expectBroughtToQuestion(page: Page) {
  await expect(cardOf(page).getByRole('radio').first()).toBeFocused()
  await expect
    .poll(async () => {
      const [card, tabs, body] = await Promise.all([
        cardOf(page).evaluate((element) => element.getBoundingClientRect().toJSON()),
        drawerOf(page)
          .locator('.drawer-frame-tabs')
          .evaluate((element) => element.getBoundingClientRect().toJSON()),
        scrollerOf(page).evaluate((element) => element.getBoundingClientRect().toJSON()),
      ])
      return card.top >= tabs.bottom - 1 && card.top + 40 <= body.bottom
    })
    .toBe(true)
  await expect(cardOf(page).locator('.request-meta')).toBeInViewport({ ratio: 1 })
  expect(await scrolled(page)).toBeGreaterThan(0)
  // Scrolled while it slid in, the drawer must still end up where it belongs.
  await expect(drawerOf(page)).toHaveCSS('transform', 'none')
  const right = await drawerOf(page).evaluate((element) => element.getBoundingClientRect().right)
  expect(right).toBe(page.viewportSize()?.width)
}

/** The card is open at its top, with its question read and nothing done about it. */
export async function expectLeftAtItsTop(page: Page) {
  await expect(cardOf(page)).toBeAttached()
  await afterPaint(page)
  expect(await scrolled(page)).toBe(0)
  await expect(cardOf(page)).not.toBeInViewport()
  expect(await cardOf(page).evaluate((card) => card.contains(document.activeElement))).toBe(false)
}
