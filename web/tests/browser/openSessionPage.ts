import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import {
  finishedCard,
  heldCard,
  heldSessions,
  longTitle,
  openPlanFor,
  threeAgents,
} from './openSessionFixtures.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'

/**
 * The card with every kind of holder, in the real app with the plan's route answered, and the
 * links it asked the browser to open (`production-open-session.spec.ts`,
 * `production-open-session-clipboard.spec.ts`).
 */

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

/** The name of the conversation `row` names, which opens it in Valkama. */
export const nameIn = (row: Locator) => row.locator('.session-link [role="button"]').first()

/** The card its name brings up, told from another's by the whole id it prints. */
export const cardOf = (page: Page, session: string) =>
  page.locator('.reference-preview .session-card').filter({ hasText: session })

/** That card, brought up by the pointer resting on the name in `row`. */
export async function restOn(row: Locator, session: string) {
  // A scroll closes a card, and one still open over the row would take the pointer from its name.
  await nameIn(row).scrollIntoViewIfNeeded()
  await row.page().mouse.move(0, 0)
  await expect(row.page().locator('.reference-preview')).toHaveCount(0)
  await nameIn(row).hover()
  const card = cardOf(row.page(), session)
  await expect(card).toBeVisible()
  return card
}

/** Tab until the control has focus, as a reader does, failing if the pass runs out. */
export async function tabTo(page: Page, control: Locator, limit = 60) {
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press('Tab')
    if (await control.evaluate((node) => node === document.activeElement)) return
  }
  throw new Error('the control was not reached from the keyboard')
}

/** From the name in `row` through its card to the way into the session's own client, by keys. */
export async function keysToOpening(row: Locator, session: string) {
  const page = row.page()
  await tabTo(page, nameIn(row))
  const card = cardOf(page, session)
  await expect(card).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(card.locator('.session-copy')).toBeFocused()
  await page.keyboard.press('Tab')
  const opening = card.locator('button.open-action')
  await expect(opening).toBeFocused()
  return opening
}

interface Opening {
  always?: string
  closed?: boolean
  locale?: 'en' | 'ru'
  width?: number
}

export async function openCard(
  page: Page,
  { always, closed, locale = 'en', width = 1280 }: Opening = {},
) {
  await page.setViewportSize({ width, height: 1500 })
  await page.addInitScript(
    ({ always: place, language }) => {
      localStorage.setItem('valkama-locale', language)
      if (place)
        localStorage.setItem(
          'valkama-settings',
          JSON.stringify({ sessions: { claude: { fallback: 'vscode', always: place } } }),
        )
    },
    { always, language: locale },
  )
  await enableExecutionTab(page)
  await installBackend(page, {
    agents: threeAgents,
    card: closed ? finishedCard : heldCard,
    closedWith: closed ? 'It is done.' : undefined,
    openPlan: openPlanFor,
    sessionNames: heldSessions(longTitle),
  })
  await page.goto(CARD)
  await expect(nameIn(page.locator('.drawer .card-holder'))).toBeVisible()
}

export const openedLinks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __opened?: string[] }).__opened ?? [])
