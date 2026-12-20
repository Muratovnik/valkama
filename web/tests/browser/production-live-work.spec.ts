/**
 * The rail's list of work going on now, in the built app: one stream per tab wherever
 * the reader is, a row that opens its card in its own space with the view kept, the
 * row on show, the pin, and the disclosure keys.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame, liveRow as frameRow, liveFrame } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { installLiveStreams, liveRow, servePins } from './liveWorkPage.ts'
import {
  blockedWorkItem,
  dataScopeId,
  globalScope,
  planningReadModel,
  projectId,
  spaceScope,
  workItemRef,
} from './planningFixtures.ts'
import { test } from './test.ts'
import { firstSpace, serveTwoSpaces } from './twoSpaces.ts'
import { visibleCard } from './workspacePage.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const PORTFOLIO = serializePlatformRoute({ module_id: 'planning', scope: globalScope })

/** The busy frame with the fixture's own card among the rows. */
function frameWithCard() {
  const frame = busyFrame()
  frame.spaces[0].rows.push(frameRow(workItemRef.reference, { state: 'working', title: 'Card' }))
  return frame
}

async function shown(page: Page, streams: Awaited<ReturnType<typeof installLiveStreams>>) {
  await expect(page.locator('.app-nav-shell')).toBeVisible()
  // The frame first: a space's stream is sent it as it opens, and the stream the
  // shell started with closes then.
  await streams.live(busyFrame())
  await expect.poll(() => streams.open()).toHaveLength(1)
  await expect(liveRow(page, 'MAIN-12')).toBeVisible()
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
    ['the portfolio', PORTFOLIO, ['live']],
  ] as const)
    test(`holds exactly one EventSource on ${where}, and the list reads from it`, async ({
      page,
    }) => {
      await installBackend(page)
      const streams = await installLiveStreams(page)
      await page.goto(address)
      await expect(page.locator('.app-nav-shell')).toBeVisible()
      await expect.poll(async () => views(await streams.made())).toEqual(made)
      await streams.live(busyFrame())
      await expect(liveRow(page, 'MAIN-12')).toBeVisible()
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
    await expect(liveRow(page, 'MAIN-12')).toBeVisible()
    await page.locator('.nav-item.module-planning').click()
    // Spaces opens the overview. Only the original board needs a space stream.
    await expect(page).toHaveURL(PORTFOLIO)
    await expect.poll(() => streams.open()).toEqual(['/api/events?view=live&turns=1'])
    await page.getByRole('tab', { name: /Work MAIN/u }).click()
    await expect(page).toHaveURL(firstSpace())
    await expect.poll(() => streams.open()).toEqual([expect.stringContaining('view=planning')])
  })
})

const projectScope = { ...spaceScope, project_ref: { project_id: projectId } }

for (const [width, within] of [
  [390, '.side-panel-body'],
  [1280, '.nav-work-list'],
] as const)
  for (const reference of [workItemRef.reference, blockedWorkItem.reference])
    test(`a live row opens ${reference} over the selected project and Back restores it at ${width}`, async ({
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
      frame.spaces[0].rows.push(
        frameRow(blockedWorkItem.reference, { state: 'working', title: blockedWorkItem.title }),
      )
      await streams.live(frame)
      await openLiveRow(page, within, reference)
      await expect(visibleCard(page)).toBeVisible()
      const route = parsePlatformRoute(page.url())
      expect(route.scope).toEqual(projectScope)
      expect(route.entity).toEqual(planningWorkItemEntity({ ...workItemRef, reference }))
      expect(route.state).toMatchObject({ query: workItemRef.reference })
      await page.goBack()
      await expect(page).toHaveURL(address)
      await expect(tile).toBeVisible()
    })

async function openLiveRow(page: Page, within: string, reference: string) {
  if (within === '.side-panel-body') await page.locator('.nav-work-rail').click()
  await liveRow(page, reference, within).locator('.nav-row-link').click()
}

test('a row of another space opens its card there and keeps the view', async ({ page }) => {
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  await page.goto(
    serializePlatformRoute({ module_id: 'planning', scope: projectScope, state: { view: 'list' } }),
  )
  await expect(page.locator('.work-item-list')).toBeVisible()
  await shown(page, streams)
  await liveRow(page, 'NEXT-5').locator('.nav-row-link').click()
  await expect(page).toHaveURL(new RegExp(`/modules/planning/space/${dataScopeId}/NEXT\\?`, 'u'))
  const route = parsePlatformRoute(new URL(page.url()).pathname + new URL(page.url()).search)
  expect(route.state).toEqual({ view: 'list' })
  expect(route.scope).toEqual({
    kind: 'space',
    space_ref: { data_scope_id: dataScopeId, space_key: 'NEXT' },
  })
  expect(route.entity?.kind).toBe('work-item')
  await expect(liveRow(page, 'NEXT-5').locator('.nav-row-link')).toHaveAttribute(
    'aria-current',
    'page',
  )
})

test('one press on another rail row keeps the previous task and list available in tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page)
  await page.goto(firstSpace({ view: 'list' }))
  const list = page.locator('.work-item-list:visible')
  await expect(list).toBeVisible()
  await shown(page, streams)

  const first = liveRow(page, 'MAIN-12').locator('.nav-row-link')
  const second = liveRow(page, 'NEXT-5').locator('.nav-row-link')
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

test('marks the open card’s row as the page, and the entry it stands under as the place', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  await expect(page.locator('.drawer')).toBeVisible()
  await streams.live(frameWithCard())
  const row = liveRow(page, workItemRef.reference).locator('.nav-row-link')
  await expect(row).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('nav [aria-current="page"]')).toHaveCount(1)
  await expect(page.locator('.nav-item.module-planning')).toHaveAttribute('aria-current', 'true')
})

test('pins from a row under the pointer, and the pinned row keeps its pin in sight', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  const sent = await servePins(page, () => {
    const frame = busyFrame()
    const at = frame.spaces[0].rows.findIndex((row) => row.reference === 'MAIN-12')
    frame.spaces[0].rows[at] = { ...frame.spaces[0].rows[at], pinned: true }
    return frame
  })
  await page.goto(SETTINGS)
  await shown(page, streams)
  const row = liveRow(page, 'MAIN-12')
  const pin = row.locator('.nav-row-pin')
  // Out of sight, it keeps its place and stays a stop for the keyboard (`reveal.css`).
  await expect(pin).toHaveCSS('opacity', '0')
  await row.hover()
  await expect(pin).toHaveCSS('opacity', '1')
  await expect(pin).toHaveAccessibleName('Pin to the live queue')
  await pin.click()
  await expect.poll(() => sent).toEqual([{ id: 'MAIN-12', pinned: true, turns: true }])
  await page.mouse.move(900, 600)
  await expect(pin).toHaveCSS('opacity', '1')
  await expect(pin).toHaveAccessibleName('Pinned to the live queue: press to remove the pin')
})

test('the disclosure keys: Tab reaches folds and links, Enter and Space fold, Escape folds back', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await shown(page, streams)
  const workFold = page.locator('.nav-entry-fold')
  await workFold.focus()
  await page.keyboard.press('Tab')
  const toggle = page.getByRole('button', { name: 'Filter the live queue' })
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Move Live queue', exact: true })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Enter')
  const search = page.getByRole('searchbox', { name: 'Filter the live queue' })
  await expect(search).toBeFocused()
  await search.fill('Quiet claim')
  await expect(liveRow(page, 'MAIN-14')).toBeVisible()
  await expect(liveRow(page, 'MAIN-12')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(liveRow(page, 'MAIN-14')).toBeHidden()
  await expect(liveRow(page, 'MAIN-12')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await expect(search).toBeHidden()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Move Live queue', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  const spaceFold = page.locator('.nav-tree-fold').first()
  await expect(spaceFold).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('.nav-tree-space-link').first()).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(spaceFold).toHaveAttribute('aria-expanded', 'false')
  await expect(liveRow(page, 'MAIN-12')).toBeHidden()
  await page.keyboard.press('Space')
  await expect(spaceFold).toHaveAttribute('aria-expanded', 'true')
  // The quiet rows' fold opens with Enter, and Escape in its rows folds them back.
  const quietFold = page.locator('.nav-fold-toggle').first()
  await quietFold.focus()
  await page.keyboard.press('Enter')
  await expect(quietFold).toHaveAttribute('aria-expanded', 'true')
  await expect(liveRow(page, 'MAIN-13')).toBeVisible()
  await liveRow(page, 'MAIN-13').locator('.nav-row-link').focus()
  await page.keyboard.press('Escape')
  await expect(quietFold).toBeFocused()
  await expect(quietFold).toHaveAttribute('aria-expanded', 'false')
  await expect(liveRow(page, 'MAIN-13')).toBeHidden()
  // A keyboard fold rings, as focus moved by the interface for a key does.
  expect(await quietFold.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  // Escape on a row of the work at hand folds its space.
  await liveRow(page, 'MAIN-12').locator('.nav-row-link').focus()
  await page.keyboard.press('Escape')
  await expect(spaceFold).toBeFocused()
  await expect(spaceFold).toHaveAttribute('aria-expanded', 'false')
})

test('says nobody is working when the frame is empty, in the room a row takes', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(liveFrame([]))
  await expect(page.locator('.nav-work-list')).toHaveText('Nobody is working right now')
})
