/**
 * The conversations' own controls in the left panel of the built app: a row's menu and its pin,
 * the search and the folds by the keyboard, what the list says while there is nothing or the
 * stream is lost, the panel a phone opens over the page, and how the whole panel scrolls.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { feed, reviewRow, serveTranscripts, shown } from './conversationsPage.ts'
import { settled } from './documentBeside.ts'
import {
  conversationList,
  conversationsButton,
  conversationSheet,
  installLiveStreams,
  openRowMenu,
  panelScrollers,
  rowName,
  servePins,
  sessionRow,
  taskRow,
} from './liveWorkPage.ts'
import { dataScopeId, globalScope, identity, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const SEARCH = 'Find a conversation or its task'
const ROWS = '[data-nav-conversation]'
const FIRST = identity(101)
const SECOND = identity(202)

test('a row’s menu comes up under the pointer and pins its task, and unpins it', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  const sent = await servePins(page, (body) => {
    const frame = busyFrame()
    const at = frame.spaces[0].rows.findIndex((row) => row.reference === 'MAIN-12')
    const { pinned } = body as { pinned: boolean }
    frame.spaces[0].rows[at] = { ...frame.spaces[0].rows[at], pinned }
    return frame
  })
  await page.goto(SETTINGS)
  await shown(page, streams)
  const row = taskRow(page, 'MAIN-12')
  const menu = row.getByRole('button', { name: 'What to do with the conversation', exact: true })
  const inSight = () => menu.evaluate((node) => node.checkVisibility({ opacityProperty: true }))
  // Out of sight, it keeps its place and stays a stop for the keyboard (`reveal.css`).
  await page.mouse.move(900, 600)
  await expect.poll(inSight).toBe(false)
  await row.hover()
  await expect.poll(inSight).toBe(true)
  const entries = await openRowMenu(row)
  await entries.getByRole('menuitem', { name: 'Pin to the top', exact: true }).click()
  await expect.poll(() => sent).toEqual([{ id: 'MAIN-12', pinned: true, turns: true }])
  // Pinned, it stands among the first, over what is at work.
  await expect(page.locator('[data-nav-conversation]').first()).toHaveAttribute(
    'data-nav-conversation',
    /^item:MAIN-(?:7|12)$/u,
  )
  await openRowMenu(row)
  await entries.getByRole('menuitem', { name: 'Unpin', exact: true }).click()
  await expect.poll(() => sent.at(-1)).toEqual({ id: 'MAIN-12', pinned: false, turns: true })
  expect(sent).toHaveLength(2)
})

test('the keyboard folds each section, opens the search, clears it by Escape and closes it by another', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await shown(page, streams)
  const heading = page.getByRole('button', { name: 'Conversations', exact: true })
  const toggle = page.getByRole('button', { name: SEARCH, exact: true })
  const search = page.getByRole('searchbox', { name: SEARCH })
  // The grip that moves the section is the pointer's, and Tab passes it by.
  await expect(page.getByRole('button', { name: 'Move Conversations', exact: true })).toHaveCount(1)
  await heading.focus()
  await page.keyboard.press('Tab')
  await expect(toggle).toBeFocused()
  await expect(search).toBeHidden()
  await page.keyboard.press('Enter')
  await expect(search).toBeFocused()
  await search.fill('Quiet claim')
  await expect(taskRow(page, 'MAIN-14')).toBeVisible()
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(1)
  // By its number too, and by nothing that is not there.
  await search.fill('NEXT-5')
  await expect(taskRow(page, 'NEXT-5')).toBeVisible()
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(1)
  await search.fill('nobody named it so')
  await expect(conversationList(page).getByText('No matches', { exact: true })).toBeVisible()
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(reviewRow(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()
  await expect(toggle).toBeFocused()
  // The heading folds the list by either key and stays under the keyboard, ringed.
  await heading.focus()
  await page.keyboard.press('Enter')
  await expect(heading).toHaveAttribute('aria-expanded', 'false')
  await expect(reviewRow(page)).toBeHidden()
  await page.keyboard.press('Space')
  await expect(heading).toHaveAttribute('aria-expanded', 'true')
  await expect(reviewRow(page)).toBeVisible()
  await expect(heading).toBeFocused()
  expect(await heading.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
})

test('says there are no conversations at work when the frame is empty', async ({ page }) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(liveFrame([]))
  await expect(conversationList(page).getByRole('status')).toHaveText('No conversations at work')
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(0)
})

test('a lost stream keeps the rows, says their state is unknown and draws no sign of it', async ({
  page,
}) => {
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await shown(page, streams)
  const row = sessionRow(page, FIRST)
  const signs = conversationList(page).locator('.session-sign')
  await expect(signs).not.toHaveCount(0)
  await streams.drop()
  await expect(row).toContainText('Activity unavailable')
  await expect(rowName(row, 'Session 0101')).toHaveAccessibleDescription(/Activity unavailable/u)
  await expect(signs).toHaveCount(0)
  // The next frame brings them back.
  await streams.live(busyFrame())
  await expect(signs).not.toHaveCount(0)
  await expect(row).not.toContainText('Activity unavailable')
})

test('of two conversations of one name the one that asks stands first and opens as itself', async ({
  page,
}) => {
  await installBackend(page)
  await serveTranscripts(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  const title = 'Check the import plan'
  const finished = liveSession(FIRST, { title })
  const asking = liveSession(SECOND, { title, asks: true, wait_reason: 'question' })
  await streams.live({
    ...liveFrame([liveSpace('MAIN', [], { sessions: [finished, asking] })]),
    turns: { [FIRST]: { state: 'waiting', since: finished.since } },
  })
  const rows = page.locator('[data-nav-conversation]')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('awaiting an answer')
  await expect(rows.last()).toContainText('answered')
  await rowName(rows.first(), title).click()
  await expect(feed(page)).toContainText(SECOND)
  await expect(rowName(sessionRow(page, SECOND), title)).toHaveAttribute('aria-current', 'page')
  await expect(rowName(sessionRow(page, FIRST), title)).not.toHaveAttribute('aria-current')
})

test('a phone opens the conversations in a panel that holds the focus and gives it back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(busyFrame())
  const button = conversationsButton(page)
  await expect(conversationList(page)).toHaveCount(0)
  // The tasks at work and the session, none of the held, quiet and pinned.
  await expect(button).toHaveAccessibleName('Conversations, 4 at work')
  await expect(button).toContainText('4')

  await button.click()
  const panel = conversationSheet(page)
  await expect(panel).toBeVisible()
  // Measured where it comes to rest: it slides in from the edge.
  await settled(panel)
  expect(await panel.boundingBox()).toMatchObject({ x: 0, width: 340 })
  expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  await expect(page.locator('[data-nav-conversation]')).not.toHaveCount(0)
  // Escape clears the words before it closes the panel.
  const search = panel.getByRole('searchbox', { name: SEARCH })
  await search.fill('Notes for the owner')
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(panel).toBeVisible()
  // Focus is held in the panel however far Tab goes.
  for (let press = 0; press < 60; press += 1) {
    await page.keyboard.press('Tab')
    expect(await panel.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  }
  // From the empty search, where no hint is up for Escape to close first.
  await search.focus()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()

  await button.click()
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()

  await button.click()
  await settled(panel)
  await page.mouse.click(370, 600)
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()

  await button.click()
  await reviewRow(page).click()
  await expect(panel).toBeHidden()
  await expect(page).toHaveURL(/\/modules\/planning\/space\/[^/]+\/MAIN\?entity=/u)
})

test('a conversation opened from the phone’s panel takes the page and the focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 750 })
  await installBackend(page)
  await serveTranscripts(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(busyFrame())
  await conversationsButton(page).click()
  await settled(conversationSheet(page))
  await rowName(sessionRow(page, FIRST), 'Session 0101').click()
  await expect(conversationSheet(page)).toBeHidden()
  await expect(feed(page)).toContainText(FIRST)
  await expect(feed(page)).toBeInViewport()
  await expect(feed(page)).toBeFocused()
})

/** Eight spaces, and thirty tasks at work in the first. */
async function crowded(page: Page, size: { height: number; width: number }) {
  await page.setViewportSize(size)
  const keys = Array.from({ length: 7 }, (_, index) => `SP${index}`)
  await installBackend(page, {
    contextSpaces: [
      shellSpaceFor(spaceRef),
      ...keys.map((space_key) => ({
        ...shellSpaceFor({ data_scope_id: dataScopeId, space_key }),
        name: `Example ${space_key}`,
      })),
    ],
  })
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  const rows = Array.from({ length: 30 }, (_, index) =>
    liveRow(`MAIN-${index + 1}`, { state: 'working' }),
  )
  await streams.live(liveFrame([liveSpace('MAIN', rows)]))
  await expect(page.locator(ROWS)).toHaveCount(10)
}

test('the panel scrolls as one, with the brand and Settings standing where they are', async ({
  page,
}) => {
  await crowded(page, { width: 1280, height: 800 })
  await page.getByRole('button', { name: '20 more', exact: true }).click()
  await expect(page.locator(ROWS)).toHaveCount(30)
  expect(await panelScrollers(page)).toEqual([{ across: 0, holdsBoth: true }])
  const still = () =>
    Promise.all(
      ['.app-brand', '.nav-item.module-settings'].map((part) => page.locator(part).boundingBox()),
    )
  const before = await still()
  for (const box of before)
    expect((box?.y ?? Infinity) + (box?.height ?? 0)).toBeLessThanOrEqual(800)
  const space = page.locator('[data-nav-space]').first()
  await space.scrollIntoViewIfNeeded()
  await expect(space).toBeInViewport()
  await page.locator(ROWS).last().scrollIntoViewIfNeeded()
  await expect(page.locator(ROWS).last()).toBeInViewport()
  await expect(space).not.toBeInViewport()
  expect(await still()).toEqual(before)
})

test('at 1440×900 the first spaces and the first conversations are in sight together', async ({
  page,
}) => {
  await crowded(page, { width: 1440, height: 900 })
  const spaces = page.locator('[data-nav-space]')
  await expect(spaces).toHaveCount(5)
  await expect(page.getByRole('button', { name: '3 more', exact: true })).toBeVisible()
  await expect(spaces.last()).toBeInViewport({ ratio: 1 })
  // Four whole, and the start of a fifth, which says that the list goes on.
  await expect(page.locator(ROWS).nth(3)).toBeInViewport({ ratio: 1 })
  await expect(page.locator(ROWS).nth(4)).toBeInViewport({ ratio: 0.5 })
})
