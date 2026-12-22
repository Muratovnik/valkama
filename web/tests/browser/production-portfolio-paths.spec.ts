import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestList } from '../support/inputRequests.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { chooseInMenu, inboxMenu, inboxTab } from './inboxPage.ts'
import { IN_DESKTOP, openPlanFor } from './openSessionFixtures.ts'
import { openedLinks } from './openSessionPage.ts'
import {
  globalScope,
  planningReadyFor,
  projectId,
  shellSpaceFor,
  spaceRef,
  workItem,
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
      title: 'Ждут моего ответа',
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
      title: 'Needs my answer',
      own: 'Questions in Development and maintenance of customer applications',
      only: 'Only this space’s own cards',
      back: /Show every space’s questions/u,
    },
  ] as const) {
    test(`${sample.locale} keeps each question in its own space`, async ({ page }) => {
      const { locale, width, height, theme, space, title, own, only, back } = sample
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
          return { ...row, title: name, numbers: { ...row.numbers, waiting_owner: 1 } }
        })
        return route.fulfill({
          json: {
            interface_version: 'valkama-planning',
            scope: globalScope,
            state: { interface_version: 'valkama-ui-state', status: 'ready', payload: directory },
          },
        })
      })
      await page.goto(portfolio)
      const hub = page.getByRole('dialog', { name: title })
      await page.getByRole('button', { name: new RegExp(title, 'u') }).tap()
      await expect(hub.locator('[data-request-waiting]')).toHaveCount(2)
      await chooseInMenu(hub, 'space', space)
      await expect(hub.locator('[data-request-waiting]')).toHaveCount(2)
      await inboxMenu(hub).tap()
      await page.getByRole('menuitemcheckbox', { name: only }).tap()
      await expect(hub.getByText(own)).toBeVisible()
      await expect(hub.locator('[data-request-waiting]')).toHaveCount(1)
      await expect(hub.getByText('Keep original?')).toBeVisible()
      expect(await hub.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      await hub.getByRole('button', { name: back }).tap()
      await expect(hub.getByText(own)).toHaveCount(0)
      await expect(hub.locator('[data-request-waiting]')).toHaveCount(2)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: new RegExp(title, 'u') }).click()
      await expect(hub.locator('[data-part="scope"]')).toHaveCount(0)
      await expect(hub.getByText('Choose another?')).toBeVisible()
    })
  }
})

const portfolio = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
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
    numbers: { triage: 0, ready: 0, active: 0, review: 0, blocked: 0, waiting_owner: 0 },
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
    const numbers = {
      triage: 1,
      ready: 0,
      active: 2,
      review: 0,
      blocked: 0,
      waiting_owner: Number(pending.request.status === 'pending'),
    }
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: { spaces: [...idle, { ...main, numbers }], planning_spaces: [] },
        },
      },
    })
  })
  await page.goto(portfolio)
  return requests
}

test('retry saves the opened turn without reopening it or answering a question', async ({
  page,
}) => {
  await installBackend(page, { openPlan: openPlanFor })
  const requests = await installQuestions(page, [asked({ fields: [routeField] })])
  const turn = {
    session: IN_DESKTOP,
    client: 'claude',
    at: '2026-03-05T05:42:00Z',
    reference: 'MAIN-264',
    task: 'Sample task',
    folder: 'sample',
    message: null,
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
        ? { event_id: 31, title: 'First turn' }
        : { event_id: 32, title: 'Following turn' }
    return route.fulfill({ json: { items: [{ ...turn, ...row }], has_more: false } })
  })
  await page.goto(portfolio)
  await page.getByRole('button', { name: /^Needs my answer/u }).click()
  const hub = page.getByRole('dialog', { name: 'Needs my answer' })
  await expect(inboxTab(hub, 'news')).toHaveText('New 1')
  await inboxTab(hub, 'news').click()
  const first = hub.getByRole('listitem').filter({ hasText: 'First turn' })
  await first.getByRole('button', { name: /^Open /u }).press('Enter')
  await first.getByRole('button', { name: 'Mark as read' }).click()
  await expect(hub.getByText(/The read mark could not be saved/u)).toBeVisible()
  await hub.getByRole('button', { name: 'Retry' }).click()
  await expect(hub.getByText(/Following turn/u)).toBeVisible()
  expect(await openedLinks(page)).toHaveLength(1)
  const receipt = { event_id: 31, session: IN_DESKTOP }
  expect(receipts).toEqual([receipt, receipt])
  await inboxTab(hub, 'answer').click()
  await expect(hub.locator('[data-request-waiting]')).toHaveCount(1)
  expect(requests.writes).toHaveLength(0)
})

for (const size of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  const { width } = size

  test(`the menu narrows the window to a space, with what is new one tab away at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(size)
    const requests = await waitingLast(page)
    const cards = page.locator('.portfolio-space')
    await expect(cards).toHaveCount(8)
    const main = cards.first()
    await expect(main.locator('.space-key')).toHaveText('MAIN')
    const inbox = page.getByRole('button', { name: /^Needs my answer/u })
    await expect(inbox).toBeInViewport({ ratio: 1 })
    const details = main.getByRole('button', { name: 'Space contents' })
    await details.click()
    await expect(main.getByText('Own cards: 2', { exact: true })).toBeVisible()
    await details.click()
    await expect(page.locator('[data-part="new-space"]')).toBeVisible()
    await page.screenshot(shot(info, `waiting-${width}.png`))
    await inbox.press('Enter')
    const hub = page.getByRole('dialog', { name: 'Needs my answer' })
    const selected = hub.getByRole('tab', { selected: true })
    await expect(selected).toHaveText('Answer 1')
    await chooseInMenu(hub, 'space', 'Main')
    const choice = hub.getByRole('radio', { name: 'Keep the comments', exact: true })
    await expect(choice).toBeVisible()
    const scope = requests.reads
      .map((raw) => new URLSearchParams(raw))
      .find((query) => query.get('scope_kind') === 'space')
    expect(scope?.get('data_scope_id')).toBe(spaceRef.data_scope_id)
    expect(scope?.get('space_key')).toBe('MAIN')
    expect(scope?.get('other_spaces')).toBe('true')
    await expect(hub.getByText('On the board of Main')).toBeVisible()
    await inboxTab(hub, 'news').click()
    await expect(hub.getByText('No unopened turn results.')).toBeVisible()
    await inboxTab(hub, 'answer').click()
    await hub
      .getByRole('button', { name: 'Show every space’s questions, not only those of Main' })
      .click()
    await expect(hub.locator('[data-part="scope"]')).toHaveCount(0)
    expect(scope?.has('project_id')).toBe(false)
    await choice.check()
    await send(hub).click()
    await expect(hub.locator('.request-state')).toContainText('You answered')
    expect(requests.writes).toHaveLength(1)
    await page.keyboard.press('Escape')
    await expect(hub).toBeHidden()
    await expect(inbox).toBeFocused()
    const resume = main.getByRole('button', { name: 'Open space MAIN' })
    await inbox.click()
    await expect(selected).toHaveText('Answer 0')
    await inboxTab(hub, 'news').click()
    await expect(selected).toHaveText('New 0')
    await expect(hub.getByText('No unopened turn results.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(inbox).toBeFocused()
    await page.getByRole('button', { name: /^Needs my answer/u }).click()
    await expect(selected).toHaveText('Answer 0')
    await page.keyboard.press('Escape')
    await resume.click()
    const filter = page.getByRole('combobox', { name: 'Filter work' })
    await filter.fill('MAIN-264')
    await inbox.click()
    await expect(hub).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(filter).toHaveValue('MAIN-264')
    await page
      .getByRole('tablist', { name: 'Open tabs' })
      .getByRole('tab', { name: 'Spaces', exact: true })
      .click()
    await resume.click()
    await expect(filter).toHaveValue('MAIN-264')
  })
}

test('«Awaiting answer» on a card opens the window on that space and a zero takes no row', async ({
  page,
}) => {
  const requests = await waitingLast(page)
  const main = page.getByRole('article').first()
  await expect(main.locator('[data-number]')).toHaveCount(4)
  await expect(page.getByRole('article').nth(1).locator('[data-number]')).toHaveCount(3)
  const row = main.locator('[data-number="waiting_owner"]')
  await expect(row).toHaveAccessibleName('Awaiting answer (1) · Open what waits for you in MAIN')
  await row.press('Enter')
  const hub = page.getByRole('dialog', { name: 'Needs my answer' })
  await expect(hub.getByText('On the board of Main')).toBeVisible()
  await expect(hub.getByRole('tab', { selected: true })).toHaveText('Answer 1')
  const read = requests.reads
    .map((raw) => new URLSearchParams(raw))
    .find((query) => query.get('scope_kind') === 'space')
  expect([read?.get('space_key'), read?.get('other_spaces')]).toEqual(['MAIN', 'true'])
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
})

test('a card unfolds alone and the others keep the height they rest at', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await waitingLast(page)
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(8)
  const heights = () =>
    cards.evaluateAll((all) => all.map((card) => Math.round(card.getBoundingClientRect().height)))
  const rest = await heights()
  expect(new Set(rest).size).toBe(1)
  const main = cards.first()
  await main.getByRole('button', { name: 'Space contents' }).click()
  await expect(main.getByText('Own cards: 2', { exact: true })).toBeVisible()
  const [opened, ...others] = await heights()
  expect(opened).toBeGreaterThan(rest[0])
  expect(others).toEqual(rest.slice(1))
  // Narrower, the cards rest at another height, and still the open one alone stands taller.
  await page.setViewportSize({ width: 900, height: 900 })
  const shapes = async () => {
    const [first, ...rows] = await heights()
    return { alone: first > rows[0], heights: new Set(rows).size }
  }
  await expect.poll(shapes).toEqual({ alone: true, heights: 1 })
  await main.getByRole('button', { name: 'Space contents' }).click()
  await expect.poll(async () => new Set(await heights()).size).toBe(1)
})

test('a status opens its board filter and reset brings the other categories back', async ({
  page,
}) => {
  await installBackend(page)
  await page.route('**/api/platform/planning?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('directory_only') !== 'true')
      return route.fallback()
    const { spaces } = planningReadyFor()
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: {
            spaces: spaces.map((space) => ({
              ...space,
              numbers: { ...space.numbers, triage: 0, active: 2 },
            })),
            planning_spaces: [],
          },
        },
      },
    })
  })
  await page.goto(portfolio)
  await page.locator('[data-number="triage"]').press('Enter')
  await expect(
    page.getByRole('button', { name: 'Remove from filter: State: Triage' }),
  ).toBeVisible()
  await expect(page.getByText('The filter hides all 2 tasks.')).toBeVisible()
  await expect(page.getByText(workItem.title, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(page.getByText(workItem.title, { exact: true }).first()).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-number="active"]')).toBeVisible()
  await page.locator('[data-number="active"]').click()
  await expect(
    page.getByRole('button', { name: 'Remove from filter: State: In progress' }),
  ).toBeVisible()
  await expect(page.getByText(workItem.title, { exact: true }).first()).toBeVisible()
})

test('select a project from a long list and return to the overview', async ({ page }) => {
  const local = shellSpaceFor(spaceRef)
  const projects = [
    ...Array.from({ length: 5 }, (_, i) => ({
      project_id: `item-${i}`,
      display_name: `Sample ${i}`,
    })),
    ...local.projects,
  ]
  await installBackend(page, { contextSpaces: [{ ...local, projects }] })
  await page.route('**/api/platform/planning?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('directory_only') !== 'true')
      return route.fallback()
    const directory = planningReadyFor()
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: {
            spaces: directory.spaces.map((space) => ({ ...space, projects })),
            planning_spaces: [],
          },
        },
      },
    })
  })
  await page.goto(portfolio)
  const list = page.getByRole('button', { name: 'Projects in MAIN (6)' })
  await list.press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Example Project' }).press('Enter')
  await expect(page.locator('[data-scope-choice="board"]')).toContainText('Example Project')
  await expect(page).toHaveURL(
    serializePlatformRoute({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: spaceRef, project_ref: { project_id: projectId } },
    }),
  )
  await page.goBack()
  await expect(list).toBeVisible()
})
