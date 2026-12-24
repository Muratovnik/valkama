/**
 * The way from the home page to the questions and back, in the real app: the panel's «Needs my
 * answer» opens them, a space chosen there keeps its own, what is new stands one tab away, and
 * the home page and a space's board are left as they stood.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestList } from '../support/inputRequests.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import {
  chooseInMenu,
  firstOnShow,
  inboxMenu,
  inboxTab,
  leaveQuestion,
  requestsRow,
  requestsSection,
  showList,
  showQuestion,
} from './inboxPage.ts'
import { heldSessions, IN_DESKTOP, openPlanFor } from './openSessionFixtures.ts'
import { openedLinks, restOn } from './openSessionPage.ts'
import {
  globalScope,
  planningReadyFor,
  shellSpaceFor,
  spaceRef,
} from './planningFixtures.ts'
import { asked, installQuestions, routeField, send } from './questionBackend.ts'
import { test } from './test.ts'

test.describe('space ownership across a shared project', () => {
  test.use({ hasTouch: true })
  for (const sample of [
    {
      locale: 'ru',
      width: 390,
      height: 844,
      theme: 'dark',
      space: 'Разработка и сопровождение клиентских приложений',
      own: 'Вопросы в пространстве «Разработка и сопровождение клиентских приложений»',
      only: 'Только карточки этого пространства',
      back: /Показать вопросы всех пространств/u,
    },
    {
      locale: 'en',
      width: 1280,
      height: 720,
      theme: 'light',
      space: 'Development and maintenance of customer applications',
      own: 'Questions in Development and maintenance of customer applications',
      only: 'Only this space’s own cards',
      back: /Show every space’s questions/u,
    },
  ] as const) {
    test(`${sample.locale} keeps each question in its own space`, async ({ page }) => {
      const { locale, width, height, theme, space, own, only, back } = sample
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
      const other = { ...spaceRef, space_key: 'AWAY' }
      const spaces = [
        { ...shellSpaceFor(spaceRef), name: space },
        { ...shellSpaceFor(other), name: 'Partner' },
      ]
      await installBackend(page, { contextSpaces: spaces })
      const main = asked({ prompt: 'Keep original?', fields: [routeField] })
      const away = asked({
        prompt: 'Choose another?',
        request_id: '88888888-8888-4888-8888-888888888888',
        reference: 'AWAY-3',
        work_item_id: '55555555-5555-4555-8555-555555555555',
        fields: [routeField],
      })
      away.target = { space_ref: other, reference: 'AWAY-3', writable: true }
      await page.route('**/api/modules/planning/requests?*', (route) => {
        const query = new URL(route.request().url()).searchParams
        const local = query.has('other_spaces') ? null : query.get('space_key')
        const items = [main, away].filter(
          (item) => !local || local === item.target.space_ref.space_key,
        )
        return route.fulfill({ json: { ...requestList(items), coverage: [] } })
      })
      await page.route('**/api/platform/planning?*', (route) => {
        const directory = planningReadyFor()
        directory.spaces = spaces.map(({ space_key, name }) => {
          const [row] = planningReadyFor({ ...spaceRef, space_key }).spaces
          if (!row) throw new Error('Missing space')
          return { ...row, title: name }
        })
        return route.fulfill({
          json: {
            interface_version: 'valkama-planning',
            scope: globalScope,
            state: { interface_version: 'valkama-ui-state', status: 'ready', payload: directory },
          },
        })
      })
      await page.goto(home)
      const hub = requestsSection(page)
      await requestsRow(page).tap()
      await expect(hub.locator('.request-row')).toHaveCount(2)
      await chooseInMenu(hub, 'space', space)
      await expect(hub.locator('.request-row')).toHaveCount(2)
      await inboxMenu(hub).tap()
      await page.getByRole('menuitemcheckbox', { name: only }).tap()
      await expect(hub.getByText(own)).toBeVisible()
      await expect(hub.locator('.request-row')).toHaveCount(1)
      await firstOnShow(hub)
      await expect(hub.locator('.request-prompt')).toHaveText('Keep original?')
      await showList(hub)
      expect(await hub.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      await hub.getByRole('button', { name: back }).tap()
      await expect(hub.getByText(own)).toHaveCount(0)
      await expect(hub.locator('.request-row')).toHaveCount(2)
      await page.goBack()
      await requestsRow(page).click()
      await expect(hub.locator('[data-part="scope"]')).toHaveCount(0)
      await showQuestion(hub, 'Choose another?')
    })
  }
})

const home = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
async function waitingLast(page: Page) {
  const pending = asked({ fields: [routeField] })
  const [main] = planningReadyFor().spaces
  if (!main) throw new Error('Expected the workspace directory')
  const idle = Array.from({ length: 7 }, (_, index) => ({
    ...main,
    title: `Earlier project ${index + 1}`,
    space_ref: { ...spaceRef, space_key: `READ${index}` },
    work_item_count: 0,
    default_project: null,
    projects: [],
  }))
  const contextSpaces = [
    ...idle.map((space) => ({
      ...space.space_ref,
      name: space.title,
      projects: [],
      default_project: null,
      other_space_projects: [],
    })),
    shellSpaceFor(spaceRef),
  ]
  await installBackend(page, { contextSpaces })
  const requests = await installQuestions(page, [pending])
  await page.route('**/api/planning/turn-results*', (route) =>
    route.fulfill({ json: { items: [], has_more: false } }),
  )
  await page.route('**/api/platform/planning?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('directory_only') !== 'true')
      return route.fallback()
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: { spaces: [...idle, main], planning_spaces: [] },
        },
      },
    })
  })
  await page.goto(home)
  return requests
}

test('retry saves the opened turn without reopening it or answering a question', async ({
  page,
}) => {
  await installBackend(page, { openPlan: openPlanFor, sessionNames: heldSessions() })
  const requests = await installQuestions(page, [asked({ fields: [routeField] })])
  const turn = {
    session: IN_DESKTOP,
    client: 'claude',
    at: '2026-03-05T05:42:00Z',
    reference: 'MAIN-264',
    task: 'Sample task',
    folder: 'sample',
    title: 'Sample session',
  }
  const receipts: unknown[] = []
  await page.route('**/api/planning/turn-results**', (route) => {
    if (route.request().method() === 'POST') {
      receipts.push(route.request().postDataJSON())
      return route.fulfill(
        receipts.length === 1 ? { status: 503, json: {} } : { json: { event_id: 31 } },
      )
    }
    const row =
      receipts.length < 2
        ? { event_id: 31, message: 'First turn' }
        : { event_id: 32, message: 'Following turn' }
    return route.fulfill({ json: { items: [{ ...turn, ...row }], has_more: false } })
  })
  await page.goto(home)
  await requestsRow(page).click()
  const hub = requestsSection(page)
  await expect(inboxTab(hub, 'news')).toHaveText('New 1')
  await inboxTab(hub, 'news').click()
  const first = hub.getByRole('listitem').filter({ hasText: 'First turn' })
  const session = await restOn(first, IN_DESKTOP)
  await session.locator('button.open-action').click()
  await expect.poll(() => openedLinks(page)).toHaveLength(1)
  await first.getByRole('button', { name: 'Mark as read' }).click()
  await expect(hub.getByText(/The read mark could not be saved/u)).toBeVisible()
  await hub.getByRole('button', { name: 'Retry' }).click()
  await expect(hub.getByText(/Following turn/u)).toBeVisible()
  expect(await openedLinks(page)).toHaveLength(1)
  const receipt = { event_id: 31, session: IN_DESKTOP }
  expect(receipts).toEqual([receipt, receipt])
  await inboxTab(hub, 'answer').click()
  await expect(hub.locator('.request-row')).toHaveCount(1)
  expect(requests.writes).toHaveLength(0)
})

for (const size of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  const { width } = size

  test(`the menu narrows the questions to a space and the way home and back keeps both at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(size)
    const requests = await waitingLast(page)
    await expect(page.locator('[data-part="open-space"]')).toHaveCount(8)
    const main = page.locator('[data-space="MAIN"]').getByRole('link')
    await expect(main).toBeVisible()
    const inbox = requestsRow(page)
    await expect(inbox).toBeInViewport({ ratio: 1 })
    await expect(page.locator('[data-part="new-space"]')).toBeVisible()
    await page.screenshot(shot(info, `waiting-${width}.png`))
    await inbox.press('Enter')
    const hub = requestsSection(page)
    await expect(hub).toBeVisible()
    // The rail stays beside the tab it opened, and so does the keyboard on it, there and back.
    await expect(inbox).toBeFocused()
    await page.goBack()
    await expect(main).toBeVisible()
    await expect(inbox).toBeFocused()
    await inbox.press('Enter')
    const selected = hub.getByRole('tab', { selected: true })
    await expect(selected).toHaveText('Answer 1')
    await chooseInMenu(hub, 'space', 'Main')
    await firstOnShow(hub)
    const choice = hub.getByRole('radio', { name: 'Keep the comments', exact: true })
    await expect(choice).toBeVisible()
    const scope = requests.reads
      .map((raw) => new URLSearchParams(raw))
      .find((query) => query.get('scope_kind') === 'space')
    expect(scope?.get('data_scope_id')).toBe(spaceRef.data_scope_id)
    expect(scope?.get('space_key')).toBe('MAIN')
    expect(scope?.get('other_spaces')).toBe('true')
    await showList(hub)
    await expect(hub.getByText('On the board of Main')).toBeVisible()
    await inboxTab(hub, 'news').click()
    await expect(hub.getByText('No unopened turn results.')).toBeVisible()
    await inboxTab(hub, 'answer').click()
    await hub
      .getByRole('button', { name: 'Show every space’s questions, not only those of Main' })
      .click()
    await expect(hub.locator('[data-part="scope"]')).toHaveCount(0)
    expect(scope?.has('project_id')).toBe(false)
    await firstOnShow(hub)
    await choice.check()
    await send(hub).click()
    await expect(hub.locator('.request-state')).toContainText('You answered')
    expect(requests.writes).toHaveLength(1)
    const tabs = page.getByRole('tablist', { name: 'Open tabs' })
    const start = tabs.getByRole('tab', { name: 'Home', exact: true })
    await start.click()
    await expect(hub).toBeHidden()
    await inbox.click()
    await leaveQuestion(hub)
    await expect(selected).toHaveText('Answer 0')
    await inboxTab(hub, 'news').click()
    await expect(selected).toHaveText('New 0')
    await expect(hub.getByText('No unopened turn results.')).toBeVisible()
    // The tab is left as it stood: what is new is still on show.
    await start.click()
    await inbox.click()
    await expect(selected).toHaveText('New 0')
    await expect(tabs.getByRole('tab', { name: 'Needs my answer', exact: true })).toHaveCount(1)
    await start.click()
    await main.click()
    const filter = page.getByRole('combobox', { name: 'Filter work' })
    await filter.fill('MAIN-264')
    await inbox.click()
    await expect(hub).toBeVisible()
    await page.goBack()
    await expect(filter).toHaveValue('MAIN-264')
    await start.click()
    await main.click()
    await expect(filter).toHaveValue('MAIN-264')
  })
}
