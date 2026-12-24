/**
 * The rail's width is the reader's, and a name it cuts short says itself whole.
 *
 * The rail stood at 260px with no way to widen it, and most names in it were cut by an
 * ellipsis whose only rescue was the browser's `title`. The splitter remembers the expanded width, even if a deliberate drag past
 * the minimum folds the rail to icons. The top bar has no splitter.
 * A space's name the rail cuts says itself whole over its own place, reading on past the rail's edge
 * and inside the window, and a name it does not cut shows none.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestEntry, requestList } from '../support/inputRequests.ts'
import { busyFrame, liveRow as frameRow, liveFrame, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import {
  conversationList,
  conversationsButton,
  conversationSheet,
  installLiveStreams,
  taskRow,
} from './liveWorkPage.ts'
import { dataScopeId, globalScope, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const LONG_NAME = 'A space whose name runs well past the rail at the width it starts at'
const LONG_TITLE = 'An item whose title runs well past the rail at its narrowest'

async function open(page: Page, viewport: { height: number; width: number }) {
  await page.setViewportSize(viewport)
  // The hint's delay runs on this clock, so a test can say that no hint came after it.
  await page.clock.install()
  const long = shellSpaceFor({ data_scope_id: dataScopeId, space_key: 'LONG' })
  await installBackend(page, {
    contextSpaces: [shellSpaceFor(spaceRef), { ...long, name: LONG_NAME }],
  })
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  const frame = busyFrame()
  frame.spaces.push({
    key: 'LONG',
    name: LONG_NAME,
    projects: [{ project_id: 'example-project', display_name: 'Example project' }],
    default_project: 'example-project',
    rows: [frameRow('LONG-1', { title: LONG_TITLE, state: 'working' })],
    sessions: [],
  })
  await streams.live(frame)
  await expect(taskRow(page, 'LONG-1')).toBeAttached()
  return { streams, frame }
}

/** Where an element stands, read in the page so that a missing one fails there. */
const boxOf = (locator: Locator) =>
  locator.evaluate((node) => {
    const { bottom, height, right, x, y } = node.getBoundingClientRect()
    return { bottom, height, right, x, y }
  })

const railWidth = (page: Page) =>
  page.locator('.app-nav-shell').evaluate((node) => node.getBoundingClientRect().width)

test('moves the spaces below the conversations, keeps it after a reload and moves back by the keyboard', async ({
  page,
}) => {
  const { streams, frame } = await open(page, { width: 1280, height: 800 })
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  const chats = page.getByRole('button', { name: 'Conversations', exact: true })
  const spaces = page.getByRole('button', { name: 'Spaces', exact: true })
  const move = page.getByRole('button', { name: 'Move Spaces', exact: true })
  const above = async (first: Locator, second: Locator) => {
    await expect(first).toBeVisible()
    await expect(second).toBeVisible()
    const [top, bottom] = await Promise.all([boxOf(first), boxOf(second)])
    expect(top.bottom).toBeLessThanOrEqual(bottom.y)
  }
  await above(spaces, chats)
  await edge.press('Home')
  await expect(edge).toHaveAttribute('aria-valuenow', '200')
  await move.click()
  await page.getByRole('menuitem', { name: 'Move down' }).click()
  await above(chats, spaces)
  await expect(move).toBeFocused()
  await page.reload()
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(frame)
  await above(chats, spaces)
  await spaces.press('Alt+Shift+ArrowUp')
  await above(spaces, chats)
  await expect(spaces).toBeFocused()
})

test('the rail is resized from its edge by the keys and the pointer, and keeps its width', async ({
  page,
}) => {
  await open(page, { width: 1280, height: 800 })
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  expect(await railWidth(page)).toBe(260)
  await expect(edge).toHaveAttribute('aria-valuenow', '260')
  await expect(edge).toHaveAttribute('aria-valuemin', '200')
  await expect(edge).toHaveAttribute('aria-valuemax', '480')
  // The workspace starts where the rail ends.
  const main = () => page.locator('.app-main').evaluate((node) => node.getBoundingClientRect().x)
  expect(await main()).toBe(260)

  await edge.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  expect(await railWidth(page)).toBe(292)
  await page.keyboard.press('ArrowLeft')
  expect(await railWidth(page)).toBe(276)
  await expect(edge).toHaveAttribute('aria-valuenow', '276')
  await page.keyboard.press('Home')
  expect(await railWidth(page)).toBe(200)
  await page.keyboard.press('End')
  expect(await railWidth(page)).toBe(480)
  expect(await main()).toBe(480)

  // The ordinary minimum allows a small overshoot. A deliberate drag folds it.
  const box = await edge.boundingBox()
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 140, y, { steps: 4 })
  // The rail and the workspace follow the pointer; nothing waits for the release.
  expect(await railWidth(page)).toBe(340)
  expect(await main()).toBe(340)
  await page.mouse.up()
  expect(await railWidth(page)).toBe(340)
  await page.mouse.move(x - 140, y)
  await page.mouse.down()
  await page.mouse.move(192, y, { steps: 4 })
  await page.mouse.up()
  expect(await railWidth(page)).toBe(200)

  await page.keyboard.press('End')
  await page.reload()
  await expect(page.getByRole('separator', { name: 'Navigation width' })).toHaveAttribute(
    'aria-valuenow',
    '480',
  )
  expect(await railWidth(page)).toBe(480)
})

for (const width of [1280, 1920]) {
  test(`folding at the edge keeps the chosen width, shortcuts and destinations at ${width}`, async ({
    page,
  }) => {
    await open(page, { width, height: 895 })
    const edge = page.getByRole('separator', { name: 'Navigation width' })
    const expand = page.getByRole('button', { name: 'Expand navigation' })
    const collapse = page.getByRole('button', { name: 'Collapse navigation' })
    const nav = page.locator('[data-navigation="side"]')
    await edge.press('ArrowRight')
    const { x, right, y, bottom } = await boxOf(edge)
    const drag = async () => {
      await page.mouse.move((x + right) / 2, (y + bottom) / 2)
      await page.mouse.down()
      await page.mouse.move(70, (y + bottom) / 2, { steps: 6 })
      await expect(expand).toBeVisible()
    }
    await drag()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await railWidth(page)).toBe(276)
    await drag()
    await page.mouse.up()
    expect(await railWidth(page)).toBe(64)
    await expect(edge).toHaveAttribute('aria-valuenow', '64')
    await expect(expand).toHaveAttribute('aria-expanded', 'false')
    await expect(nav.getByRole('button', { name: 'Settings' })).toBeVisible()
    // The four tasks at work and the session, counted on the way to them.
    const live = conversationsButton(page)
    await expect(live).toHaveAccessibleName('Conversations, 5 at work')
    await live.click()
    await expect(conversationSheet(page)).toContainText(LONG_TITLE)
    await page.keyboard.press('Escape')
    await expect(live).toBeFocused()
    await page.reload()
    await expect(expand).toBeVisible()
    expect(await railWidth(page)).toBe(64)
    await page.setViewportSize({ width: 760, height: 895 })
    await expect(page.locator('[data-navigation="top"]')).toBeVisible()
    await expect(edge).toHaveCount(0)
    await expect(expand).toHaveCount(0)
    await page.setViewportSize({ width, height: 895 })
    await expand.press('Enter')
    await expect(collapse).toBeFocused()
    expect(await railWidth(page)).toBe(276)
    await collapse.click()
    await edge.press('Enter')
    expect(await railWidth(page)).toBe(276)
  })
}

test('the phone gives the workspace its full width and opens labelled destinations', async ({
  page,
}) => {
  await open(page, { width: 900, height: 800 })
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  await expect(edge).toHaveAttribute('aria-valuemax', '400')
  await edge.focus()
  await page.keyboard.press('End')
  expect(await railWidth(page)).toBe(400)

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(edge).toHaveCount(0)
  expect(await railWidth(page)).toBe(390)
  const main = await boxOf(page.locator('.app-main'))
  expect(main.x).toBe(0)
  expect(main.right - main.x).toBe(390)
  const menu = page.getByRole('button', { name: 'Sections' })
  await menu.click()
  const destinations = page.getByRole('dialog', { name: 'Sections' })
  await expect(destinations.getByRole('button', { name: 'Analytics', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(destinations).toHaveCount(0)
  await expect(menu).toBeFocused()
})

for (const { locale, resize, headings, stale } of [
  {
    locale: 'en-US',
    resize: 'Navigation width',
    headings: ['Spaces', 'Conversations'],
    stale: 'Conversations, Activity unavailable',
  },
  {
    locale: 'ru-RU',
    resize: 'Ширина навигации',
    headings: ['Пространства', 'Беседы'],
    stale: 'Беседы, Нет свежих данных',
  },
] as const) {
  test.describe(`compact navigation in ${locale}`, () => {
    test.use({ locale })

    test('both headings say their names whole and keep their controls inside at the narrowest', async ({
      page,
    }) => {
      const { streams } = await open(page, { width: 1024, height: 800 })
      const edge = page.getByRole('separator', { name: resize })
      await edge.press('Home')
      await expect(edge).toHaveAttribute('aria-valuenow', '200')
      const fits = () =>
        page
          .locator('[data-nav-spaces] > header, [data-nav-conversations] > header')
          .evaluateAll((heads) =>
            heads.map((head) => {
              const { left, right } = head.getBoundingClientRect()
              const buttons = [...head.querySelectorAll('button')].map((node) => {
                const box = node.getBoundingClientRect()
                return box.left >= left && box.right <= right
              })
              return {
                name: head.querySelector('button')?.textContent?.trim(),
                over: [...head.querySelectorAll('*')].filter(
                  (node) => node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 1,
                ).length,
                inside: buttons.length > 1 && buttons.every(Boolean),
              }
            }),
          )
      const whole = headings.map((name) => ({ name, over: 0, inside: true }))
      await expect.poll(fits).toEqual(whole)
      await page.getByRole('button', { name: headings[1], exact: true }).hover()
      await page.clock.runFor(1000)
      await expect(page.locator('.whole-text')).toHaveCount(0)
      // A lost stream takes no room from them.
      await streams.drop()
      await expect(conversationList(page).locator('.session-sign')).toHaveCount(0)
      await expect.poll(fits).toEqual(whole)
    })

    test('the top controls and both counts fit at narrow widths', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 844 })
      await installBackend(page)
      const request = requestEntry()
      const entries = Array.from({ length: 100 }, (_, index) => ({
        ...request,
        request: {
          ...request.request,
          request_id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
        },
      }))
      await page.route('**/api/modules/planning/requests?*', (route) =>
        route.fulfill({ json: requestList(entries) }),
      )
      const streams = await installLiveStreams(page)
      await page.goto(SETTINGS)
      await expect.poll(() => streams.open()).toHaveLength(1)
      const rows = Array.from({ length: 100 }, (_, index) =>
        frameRow(`MAIN-${index + 1}`, { state: 'working' }),
      )
      await streams.live(liveFrame([liveSpace('MAIN', rows)]))

      const head = page.locator('.nav-head')
      const requests = head.getByRole('button', { name: /^(Needs my answer|Ждут моего ответа)/u })
      const queue = conversationsButton(page)
      await expect(requests).toContainText('99+')
      await expect(queue).toContainText('99+')

      const badge = queue.getByText('99+', { exact: true })
      const checkWidths = async (count: number, badges: number) => {
        for (const width of [320, 341, 360, 385, 390, 456, 457, 704]) {
          await page.setViewportSize({ width, height: 844 })
          await expect
            .poll(() =>
              head.evaluate((bar) => {
                let edge = 0
                const controls = [...bar.querySelectorAll('button')].map((button) => {
                  const { left, right, width, height } = button.getBoundingClientRect()
                  const clear = left >= edge && right <= innerWidth && width >= 44 && height >= 44
                  edge = right
                  return clear
                })
                return { document: document.documentElement.scrollWidth, controls }
              }),
            )
            .toEqual({ document: width, controls: Array.from({ length: count }, () => true) })
          const aligned = await head.getByText('99+', { exact: true }).evaluateAll((nodes) =>
            nodes.map((node) => {
              const button = node.closest('button')?.getBoundingClientRect()
              const box = node.getBoundingClientRect()
              return (
                button && Math.abs((box.top + box.bottom - button.top - button.bottom) / 2) <= 1
              )
            }),
          )
          expect(aligned, `centre the counts at ${width}px`).toEqual(
            Array.from({ length: badges }, () => true),
          )
        }
      }
      await checkWidths(4, 2)
      await streams.drop()
      await expect(head.locator('.nav-refresh')).toBeVisible()
      await expect(requests).toContainText('99+')
      await expect(queue).toHaveAccessibleName(stale)
      await expect(badge).toHaveCount(0)
      await checkWidths(5, 1)
    })
  })
}

test('a name the rail cuts says itself whole over its place, and one it does not cut shows none', async ({
  page,
}) => {
  await open(page, { width: 1280, height: 800 })
  const long = page.getByRole('link', { name: LONG_NAME, exact: true })
  const short = page.locator('[data-nav-space="MAIN"]').getByRole('link')
  const whole = page.locator('.whole-text')

  await short.hover()
  await page.clock.runFor(1000)
  // The whole words are shown present below, the hint where a rail label is hidden in
  // production-hidden-labels.spec.ts.
  await expect(whole).toHaveCount(0)
  await expect(page.locator('.tooltip-hint')).toHaveCount(0)

  await long.hover()
  await page.clock.runFor(1000)
  await expect(whole).toHaveText(LONG_NAME)
  await expect(page.locator('.tooltip-hint')).toHaveCount(0)
  const [rail, name, shown] = await Promise.all([
    boxOf(page.locator('.app-nav-shell')),
    // The name's words, which start past its row's edge.
    long.evaluate((node) => {
      const words = document.createRange()
      words.selectNodeContents(node)
      const { bottom, x, y } = words.getBoundingClientRect()
      return { bottom, x, y }
    }),
    boxOf(whole),
  ])
  // Over the name's own line, reading on past the rail's edge and 8px inside the window. It
  // stood in a box past the rail's edge, the name said a second time beside its cut words.
  expect(shown.x).toBeLessThan(name.x)
  expect(shown.right).toBeGreaterThan(rail.right)
  expect(shown.right).toBeLessThanOrEqual(1280 - 8)
  expect(shown.y).toBeLessThanOrEqual(name.y)
  expect(shown.bottom).toBeGreaterThanOrEqual(name.bottom)

  await page.keyboard.press('Escape')
  await expect(whole).toHaveCount(0)
  await expect(long).toBeVisible()
})

test('focus brought by a key shows an icon’s hint, and a press shows none', async ({ page }) => {
  await open(page, { width: 1280, height: 800 })
  const words = page.getByRole('tooltip')
  const search = page.getByRole('button', { name: 'Find a conversation or its task', exact: true })
  // The icon is named by its words, so the hint describes nothing more.
  expect(await search.getAttribute('aria-describedby')).toBeNull()

  await page.getByRole('button', { name: 'Move Conversations', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(search).toBeFocused()
  await expect(words).toHaveText('Find a conversation or its task')
  await page.keyboard.press('Escape')
  await expect(words).toHaveCount(0)
  await expect(search).toBeFocused()

  const field = page.getByRole('searchbox', { name: 'Find a conversation or its task' })
  await search.click()
  await expect(field).toBeFocused()
  await page.mouse.move(900, 400)
  await page.clock.runFor(1000)
  await expect(words).toHaveCount(0)
})
