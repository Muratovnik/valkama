/**
 * Every section served with enough in it to scroll, one conversation in the rail, and what a
 * return is judged by: the address, the tab, what is chosen in the section and how far each of
 * its parts is scrolled.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { ModuleId } from '@/shared/api/platformModuleContract.ts'

import { answerUsage } from '../fixtures/analytics.ts'
import { quotaAnswer, quotaAt } from '../fixtures/quota.ts'
import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { namedSession } from '../support/sessionNames.ts'
import { goalRow, volumesAnswer } from '../support/volumesDouble.ts'
import { NOW, WORLD } from './analyticsPage.ts'
import { requestsRow } from './inboxPage.ts'
import { installLiveStreams, rowName, sessionRow } from './liveWorkPage.ts'
import type { LiveStreams } from './liveWorkPage.ts'
import { identity, planningReadModel, spaceRef, spaceScope, workItem } from './planningFixtures.ts'
import { planningReadFor } from './planningReadFixture.ts'
import { asked, installQuestions } from './questionBackend.ts'
import { itemAnswer } from './servedAnswers.ts'
import { serveSessionNames } from './sessionNamesRoute.ts'
import { serveTwoSpaces } from './twoSpaces.ts'
import { visibleWorkspace } from './workspacePage.ts'

export const SESSION = 'ac848f44-7286-429c-8dca-3a93aa4b34eb'
export const CONVERSATION = 'Check the import plan'

/** As many cards as a long day's work opens, their names alike at the end alone. */
export const CARDS = Array.from({ length: 12 }, (_, index) => ({
  work_item_id: identity(900 + index),
  reference: `MAIN-${900 + index}`,
  number: 900 + index,
  title: `Part ${index + 1} of the import plan for the shared warehouse`,
}))

export const openTabs = (page: Page) =>
  page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab')
export const destination = (page: Page, module: ModuleId) =>
  module === 'requests' ? requestsRow(page) : page.locator(`.nav-item.module-${module}`)

export async function choose(page: Page, name: RegExp | string) {
  const choice = visibleWorkspace(page).getByRole('radio', { name, exact: true })
  await choice.click()
  await expect(choice).toBeChecked()
}

/** The same of a choice said as a list, which a bar short of room says its segments as. */
export async function chooseInList(page: Page, list: string, name: RegExp) {
  const trigger = visibleWorkspace(page).getByRole('combobox', { name: list, exact: true })
  await trigger.click()
  await page.getByRole('option', { name }).click()
  await expect(trigger).toHaveText(name)
}

export async function serveSections(page: Page) {
  await page.clock.setSystemTime(NOW)
  await serveTwoSpaces(page, undefined, 12)
  // The first space's own board, long enough to scroll.
  await page.route('**/api/planning?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('space_key') !== spaceRef.space_key) return route.fallback()
    const read = planningReadFor(
      query,
      false,
      CARDS.map((card) => ({ ...planningReadModel.work_items[1], ...card })),
    )
    return route.fulfill({ status: read.status, json: read.body })
  })
  await page.route('**/api/modules/planning/work-item?*', (route) => {
    const reference = new URL(route.request().url()).searchParams.get('reference')
    const card = CARDS.find((one) => one.reference === reference)
    return card
      ? route.fulfill({
          json: itemAnswer(
            spaceScope,
            { space_ref: spaceRef, reference: card.reference },
            { ...workItem, ...card },
          ),
        })
      : route.fallback()
  })
  await installQuestions(
    page,
    CARDS.map(({ work_item_id, reference, title }, index) => ({
      ...asked({
        request_id: identity(1000 + index),
        work_item_id,
        reference,
        title,
        prompt: `What of part ${index + 1}?`,
      }),
      target: { space_ref: spaceRef, reference, writable: true },
    })),
  )
  const decisions = decisionsDouble(decisionsBack(60, NOW))
  await page.route('**/api/planning/decisions?*', (route) =>
    route.fulfill({ json: decisions.read(new URL(route.request().url()).searchParams) }),
  )
  await page.route('**/api/planning/volumes?*', (route) =>
    route.fulfill({
      json: volumesAnswer({
        goals: Array.from({ length: 20 }, (_, index) =>
          goalRow({ reference: `MAIN-${index + 10}`, total: 1 }),
        ),
        outside: {
          byProject: Array.from({ length: 30 }, (_, index) => ({
            project: `alpha-${index}`,
            tasks: 1,
          })),
        },
      }),
    }),
  )
  await page.route('**/api/analytics/quota', (route) =>
    route.fulfill({ json: quotaAnswer(quotaAt(NOW)) }),
  )
  await page.route('**/api/analytics/usage?*', (route) =>
    route.fulfill({ json: answerUsage(WORLD, new URL(route.request().url()).searchParams) }),
  )
  await serveSessionNames(page, [namedSession(SESSION, { title: CONVERSATION })])
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: Array.from({ length: 60 }, (_, index) => ({
          id: `entry-${index}`,
          kind: 'user',
          text: `Message ${index}`,
        })),
      },
    }),
  )
  return installLiveStreams(page)
}

/** Where the conversation runs, which the panel calls it by while nobody has named it. */
export const FOLDER = 'example-project'

/** The panel lists the conversation by its title, or by its folder, and a press opens it. */
export async function openConversation(
  page: Page,
  streams: LiveStreams,
  title: string | null = CONVERSATION,
) {
  await streams.live(
    liveFrame([
      liveSpace(spaceRef.space_key, [], {
        sessions: [liveSession(SESSION, { title, folder: FOLDER })],
      }),
    ]),
  )
  await rowName(sessionRow(page, SESSION), title ?? FOLDER).click()
  await expect(page.locator('.transcript-feed')).toBeVisible()
}

/** The section, its tab, what is chosen in it and how far each part of it is scrolled. */
export function place(page: Page) {
  return page.evaluate(() => {
    const panel = [...document.querySelectorAll('[data-workspace-panel]')].find(
      (node) => !node.hasAttribute('inert'),
    )
    const chosen =
      panel?.querySelectorAll('[aria-checked="true"], [aria-selected="true"], [role="combobox"]') ??
      []
    const boxes = panel ? [panel, ...panel.querySelectorAll('*')] : []
    return {
      address: location.pathname + location.search,
      tab: document.querySelector('[data-workspace-tabs] [aria-selected="true"]')?.textContent,
      chosen: [...chosen].map((node) => node.textContent),
      scrolled: boxes.map((node) => Math.round(node.scrollTop)).filter((top) => top > 0),
    }
  })
}

/** Scroll the section's own long part a little, and say whether it has one. */
export function scrollSome(page: Page) {
  return visibleWorkspace(page).evaluate((panel) => {
    const long = [panel, ...panel.querySelectorAll('*')]
      .filter((node) => {
        const flow = getComputedStyle(node).overflowY
        return (flow === 'auto' || flow === 'scroll') && node.scrollHeight - node.clientHeight > 60
      })
      .toSorted((one, other) => other.clientHeight - one.clientHeight)[0]
    long?.scrollTo({ top: 60 })
    return Boolean(long)
  })
}
