/**
 * The Agent decisions page over a double of the server's summary (`decisionsDouble`), for the
 * specs that open it: its words in both languages, the decisions of the last hours with one a
 * reader looks for among them, and the page opened on them.
 */
import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { serveTask } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'

export const WORDS = {
  en: {
    all: 'Show all 1,000',
    count: (count: number) => `${count.toLocaleString('en')} decisions`,
    mark: 'Agent’s own decision · Goal closed',
    empty: 'No decisions match these filters',
    events: 'History',
    overview: 'Overview',
    open: `Open card ${workItemRef.reference}`,
    event: /^Open the decision event for MAIN-/u,
    exact: 'Linked history event #1',
    sort: 'Sort',
    refresh: 'Refresh',
    point: 'Kind of decision',
    pointWord: 'Goal closed',
    weeks4: 'Past 4 weeks',
    when: 'When',
    item: 'Task',
    session: 'Session',
    ascending: 'Sort ascending',
  },
  ru: {
    all: /^Показать все 1\s000$/u,
    count: (count: number) => `${count.toLocaleString('ru')} решений`,
    mark: 'Решение агента · Закрытие цели',
    empty: 'По этим условиям решений нет',
    events: 'История',
    overview: 'Обзор',
    open: `Открыть карточку ${workItemRef.reference}`,
    event: /^Открыть событие решения по MAIN-/u,
    exact: 'Событие истории №1',
    sort: 'Сортировка',
    refresh: 'Обновить',
    point: 'Вид решения',
    pointWord: 'Закрытие цели',
    weeks4: '4 недели',
    when: 'Когда',
    item: 'Задача',
    session: 'Сессия',
    ascending: 'Сортировать по возрастанию',
  },
} as const

/** The address of every decision, for the cases about the table rather than what it opens on. */
export const EVERY = { group: 'all' }

/** What a call that proved nobody carries on an event. */
const UNPROVED = { state: 'unconfirmed', source: null, session_id: null, agent_id: null }

/** The card's history: its claim, and the goal's close the sought decision recorded. */
function cardEvents(at: string) {
  return [
    { action: 'claimed', detail: '', author: 'codex', at, identity: UNPROVED },
    {
      action: 'transitioned',
      detail: 'dev -> done',
      author: 'codex',
      at,
      identity: UNPROVED,
      point: 'goal_close',
    },
  ]
}

export const pageAt = (state: Record<string, string> = {}) =>
  serializePlatformRoute({ module_id: 'decisions', scope: spaceScope, state })

/**
 * The decisions of the last hours, and one older than any week that closed a goal on the
 * fixture's card: the decision a reader looks for, which only the past four weeks reach.
 */
export function withSought() {
  const now = new Date()
  const recent = decisionsBack(30, new Date(now.getTime() - 60_000)).map((one) => ({
    ...one,
    point: one.point === 'goal_close' ? ('decision' as const) : one.point,
  }))
  const sought = {
    ...decisionsBack(1, new Date(now.getTime() - 10 * 86_400_000))[0],
    point: 'goal_close' as const,
    event_id: 1,
    item: { reference: workItemRef.reference, title: workItem.title, space: 'MAIN', projects: [] },
    what: `closed ${workItemRef.reference}`,
  }
  return [...recent.map((one) => ({ ...one, event_id: one.event_id + 1 })), sought]
}

export async function openPage(
  page: Page,
  size: { height: number; lang: string; width: number },
  decisions: ReturnType<typeof decisionsBack>,
  state: Record<string, string> = {},
) {
  const double = decisionsDouble(decisions)
  const sought = decisions.find((one) => one.item.reference === workItemRef.reference)
  await installBackend(page, {
    decisions: (query) => double.read(query),
    ...(sought ? { events: cardEvents(sought.at) } : {}),
  })
  await serveTask(page)
  if (sought) {
    await page.route(
      (url) => url.pathname === '/api/planning/work-item' && url.searchParams.has('event_id'),
      (route) => {
        const query = new URL(route.request().url()).searchParams
        if (
          query.get('id') !== workItem.work_item_id ||
          query.get('event_id') !== String(sought.event_id)
        )
          return route.fulfill({ status: 404, json: {} })
        return route.fulfill({
          json: {
            work_item: {
              reference: sought.item.reference,
              events: [{ ...cardEvents(sought.at)[1], event_id: sought.event_id }],
            },
          },
        })
      },
    )
  }
  await page.setViewportSize({ width: size.width, height: size.height })
  await page.goto(pageAt(state))
  await expect(page.locator('.decisions-page')).toBeVisible()
  return double
}

export async function shoot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' })
}
