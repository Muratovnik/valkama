/**
 * The conversations of the left panel in the built app: one stream per tab wherever the reader
 * is, a row that opens its conversation or its task's card with the page under it kept, and the row
 * on show. The panel's own controls are `production-conversation-panel.spec.ts`'s.
 *
 * Which conversations are listed, in what order and in what words is
 * `tests/components/navConversations.spec.ts`'s; how a row is drawn is
 * `production-conversation-rows.spec.ts`'s.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { feed, reviewRow, serveTranscripts, shown } from './conversationsPage.ts'
import {
  conversationList,
  conversationsButton,
  installLiveStreams,
  openRowMenu,
  rowName,
  sessionRow,
  taskRow,
} from './liveWorkPage.ts'
import {
  blockedWorkItem,
  dataScopeId,
  globalScope,
  identity,
  planningReadModel,
  projectId,
  spaceScope,
  workItemRef,
} from './planningFixtures.ts'
import { test } from './test.ts'
import { firstSpace, serveTwoSpaces } from './twoSpaces.ts'
import { visibleCard } from './workspacePage.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const HOME = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
const FIRST = identity(101)

/** The busy frame with the fixture's own card among the rows. */
function frameWithCard() {
  const frame = busyFrame()
  frame.spaces[0].rows.push(liveRow(workItemRef.reference, { state: 'working', title: 'Card' }))
  return frame
}

/** The views of the streams a list of addresses names, in order. */
const views = (addresses: string[]) =>
  addresses.map((address) => new URL(address, 'http://127.0.0.1').searchParams.get('view'))

test.describe('one stream for the tab', () => {
  // The shell opens `view=live` as it starts. A space page then opens its own stream, and the
  // start's closes once that one has delivered; any other page keeps the start's as its own.
  for (const [where, address, made] of [
    ['a space page', firstSpace(), ['live', 'planning']],
    ['Settings', SETTINGS, ['live']],
    ['the home page', HOME, ['live']],
  ] as const)
    test(`holds exactly one EventSource on ${where}, and the list reads from it`, async ({
      page,
    }) => {
      await installBackend(page)
      const streams = await installLiveStreams(page)
      await page.goto(address)
      await expect.poll(async () => views(await streams.made())).toEqual(made)
      await streams.live(busyFrame())
      await expect(reviewRow(page)).toBeVisible()
      await expect.poll(async () => views(await streams.open())).toEqual([made.at(-1)])
      // Not one more opened and closed again while the shell made up its mind.
      expect(views(await streams.made())).toEqual(made)
    })

  test('hands the frame from the space stream to the live view and back with one open', async ({
    page,
  }) => {
    await installBackend(page)
    const streams = await installLiveStreams(page)
    await page.goto(firstSpace())
    await shown(page, streams)
    await page.locator('.nav-item.module-settings').click()
    await expect(page).toHaveURL(/\/modules\/settings\//u)
    await expect.poll(() => streams.open()).toEqual(['/api/events?view=live&turns=1'])
    // The list stays drawn across the change of stream.
    await expect(reviewRow(page)).toBeVisible()
    await page.locator('.nav-item.module-planning').click()
    // The home page has no board. Only the original one needs a space stream.
    await expect(page).toHaveURL(HOME)
    await expect.poll(() => streams.open()).toEqual(['/api/events?view=live&turns=1'])
    await page.getByRole('tab', { name: /Work MAIN/u }).click()
    await expect(page).toHaveURL(firstSpace())
    await expect.poll(() => streams.open()).toEqual([expect.stringContaining('view=planning')])
  })
})

const projectScope = { ...spaceScope, project_ref: { project_id: projectId } }

/** The list at each width: a phone opens it over the page. */
const listOn = {
  390: (page: Page) => conversationsButton(page).click(),
  1280: (page: Page) => expect(conversationList(page)).toBeVisible(),
} as const

for (const width of [390, 1280] as const)
  for (const [reference, title] of [
    [workItemRef.reference, 'Card'],
    [blockedWorkItem.reference, blockedWorkItem.title],
  ] as const)
    test(`a task’s row opens ${reference} over the selected project and Back restores it at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await installBackend(page, {
        space: (model) => ({
          ...model,
          work_items: planningReadModel.work_items.filter(
            (item) => item.reference === workItemRef.reference,
          ),
          links: [],
          stale_claims: [],
        }),
      })
      const streams = await installLiveStreams(page)
      const address = serializePlatformRoute({
        module_id: 'planning',
        scope: projectScope,
        state: { query: workItemRef.reference },
      })
      await page.goto(address)
      const tile = page.locator('[data-board-tile]')
      await expect(tile).toHaveCount(1)
      await expect(tile).toHaveAttribute('data-board-tile', workItemRef.reference)
      const frame = frameWithCard()
      frame.spaces[0].rows.push(liveRow(blockedWorkItem.reference, { state: 'working', title }))
      await streams.live(frame)
      await listOn[width](page)
      await rowName(taskRow(page, reference), title).click()
      await expect(visibleCard(page)).toBeVisible()
      const route = parsePlatformRoute(page.url())
      expect(route.scope).toEqual(projectScope)
      expect(route.entity).toEqual(planningWorkItemEntity({ ...workItemRef, reference }))
      expect(route.state).toMatchObject({ query: workItemRef.reference })
      await page.goBack()
      await expect(page).toHaveURL(address)
      await expect(tile).toBeVisible()
    })

test('a task’s row of another space opens its card there and keeps the view', async ({ page }) => {
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  await page.goto(
    serializePlatformRoute({ module_id: 'planning', scope: projectScope, state: { view: 'list' } }),
  )
  await expect(page.locator('.work-item-list')).toBeVisible()
  await shown(page, streams)
  const row = rowName(taskRow(page, 'NEXT-5'), 'Second space work')
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/modules/planning/space/${dataScopeId}/NEXT\\?`, 'u'))
  const route = parsePlatformRoute(new URL(page.url()).pathname + new URL(page.url()).search)
  expect(route.state).toEqual({ view: 'list' })
  expect(route.scope).toEqual({
    kind: 'space',
    space_ref: { data_scope_id: dataScopeId, space_key: 'NEXT' },
  })
  expect(route.entity?.kind).toBe('work-item')
  await expect(row).toHaveAttribute('aria-current', 'page')
})

test('one press on another row keeps the previous task and list available in tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  await page.goto(firstSpace({ view: 'list' }))
  const list = page.locator('.work-item-list:visible')
  await expect(list).toBeVisible()
  await shown(page, streams)

  const first = reviewRow(page)
  const second = rowName(taskRow(page, 'NEXT-5'), 'Second space work')
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  const card = visibleCard(page)
  await first.click()
  await expect(card).toBeVisible()
  await expect(first).toHaveAttribute('aria-current', 'page')
  await expect(list).toHaveCount(0)
  await expect(page.locator('[data-overlay-scrim]')).toHaveCount(0)
  await second.click({ timeout: 5000 })
  await expect(card).toHaveCount(1)
  await expect(second).toHaveAttribute('aria-current', 'page')
  await expect(first).not.toHaveAttribute('aria-current', 'page')
  await expect(tabs.getByRole('tab', { name: 'NEXT-5' })).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.getByRole('tab', { name: 'MAIN-12' })).toHaveAttribute('aria-selected', 'false')
  await page.mouse.move(400, 50)
  await page.keyboard.press('Escape')
  await expect(tabs.getByRole('tab', { name: 'NEXT-5' })).toHaveCount(0)
  await expect(first).toHaveAttribute('aria-current', 'page')
  await expect(tabs.getByRole('tab', { name: 'MAIN-12' })).toHaveAttribute('aria-selected', 'true')
  await tabs.getByRole('tab', { name: /Work.*MAIN/ }).click()
  await expect(list).toBeVisible()
})

test('marks one row as the page, the card’s or the conversation’s, and its space as the place', async ({
  page,
}) => {
  await installBackend(page)
  await serveTranscripts(page)
  const streams = await installLiveStreams(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  await expect(visibleCard(page)).toBeVisible()
  await streams.live(frameWithCard())
  const marked = page.locator('nav [aria-current="page"]')
  const space = page.locator('[data-nav-space="MAIN"]').getByRole('link')
  await expect(rowName(taskRow(page, workItemRef.reference), 'Card')).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(marked).toHaveCount(1)
  await expect(space).toHaveAttribute('aria-current', 'location')
  const session = rowName(sessionRow(page, FIRST), 'Session 0101')
  await session.click()
  await expect(feed(page)).toContainText(FIRST)
  await expect(session).toHaveAttribute('aria-current', 'page')
  await expect(marked).toHaveCount(1)
  // A conversation stands in no space, so nothing else says where the reader is.
  await expect(space).not.toHaveAttribute('aria-current')
})

test('a conversation names all its tasks in its menu, and each opens its card', async ({
  page,
}) => {
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  await page.goto(firstSpace())
  const held = liveSession(FIRST, { state: 'working', title: 'Compare the exports' })
  const of = { executor: held.executor, state: 'working' } as const
  await streams.live(
    liveFrame([
      liveSpace(
        'MAIN',
        [
          liveRow(workItemRef.reference, { ...of, title: 'Read both files' }),
          liveRow(blockedWorkItem.reference, { ...of, title: 'List the differences' }),
        ],
        { sessions: [held] },
      ),
    ]),
  )
  // One row for the session, whatever it holds.
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(1)
  const row = sessionRow(page, FIRST)
  await expect(row).toContainText('+1')
  const entries = await openRowMenu(row)
  await expect(entries.getByRole('menuitem')).toHaveCount(4)
  await entries
    .getByRole('menuitem', { name: `${blockedWorkItem.reference} List the differences` })
    .click()
  await expect(visibleCard(page)).toBeVisible()
  expect(parsePlatformRoute(page.url()).entity).toEqual(
    planningWorkItemEntity({ ...workItemRef, reference: blockedWorkItem.reference }),
  )
})
