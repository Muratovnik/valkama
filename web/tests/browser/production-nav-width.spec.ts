/**
 * The rail's width is the reader's, and a name it cuts short says itself whole.
 *
 * The rail stood at 260px with no way to widen it, and most names in the list of work
 * going on now were cut by an ellipsis whose only rescue was the browser's `title`. Its
 * The splitter remembers the expanded width, even if a deliberate drag past
 * the minimum folds the rail to icons. The top bar has no splitter.
 * A name the rail cuts says itself whole over its own place, reading on past the rail's edge
 * and inside the window, and a name it does not cut shows none.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestEntry, requestList } from '../support/inputRequests.ts'
import { busyFrame, liveRow as frameRow, liveFrame, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const LONG_NAME = 'A space whose name runs well past the rail at the width it starts at'
const LONG_LABEL = `LONG · ${LONG_NAME}`
const LONG_TITLE = 'An item whose title runs well past the rail at its narrowest'

async function open(page: Page, viewport: { height: number; width: number }) {
  await page.setViewportSize(viewport)
  // The hint's delay runs on this clock, so a test can say that no hint came after it.
  await page.clock.install()
  await installBackend(page)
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
  await expect(page.locator('.nav-tree-space-name', { hasText: LONG_NAME })).toBeVisible()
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

test('keeps moved destinations in order on the rail, its icons and the phone', async ({ page }) => {
  await open(page, { width: 1280, height: 800 })
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  const move = page.getByRole('button', { name: 'Move Analytics', exact: true })
  const analytics = page.locator('.app-nav .module-analytics')
  const first = page.locator('.app-nav .nav-item').first()
  await expect(first).toHaveText('Work')
  await expect(move).toBeVisible()
  await edge.press('Home')
  await expect(edge).toHaveAttribute('aria-valuenow', '200')
  expect((await boxOf(analytics)).right).toBeLessThanOrEqual((await boxOf(move)).x)
  await move.click()
  await page.getByRole('menuitem', { name: 'Move up' }).click()
  await expect(move).toBeFocused()
  await expect(first).toHaveText('Analytics')
  await expect(page.locator('.module-settings')).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(first).toHaveText('Analytics')
  await edge.press('End')
  await expect(edge).toHaveAttribute('aria-valuenow', '480')
  await page.getByRole('button', { name: 'Collapse navigation' }).click()
  await expect(move).toBeHidden()
  await expect(first).toHaveText('Analytics')
  await analytics.press('Alt+Shift+ArrowDown')
  await expect(analytics).toBeFocused()
  await expect(first).toHaveText('Work')
  await analytics.press('Alt+Shift+ArrowUp')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.nav-destinations').click()
  await expect(first).toHaveText('Analytics')
  await move.click()
  await page.getByRole('menuitem', { name: 'Restore default order' }).click()
  await expect(move).toBeFocused()
  await expect(first).toHaveText('Work')
  await analytics.click()
  await expect(page.locator('.nav-destinations')).toHaveAttribute('aria-expanded', 'false')
})

test('moves the queue below spaces, restores it after reload and moves it back with the keyboard', async ({
  page,
}) => {
  const { streams, frame } = await open(page, { width: 1280, height: 800 })
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  const queue = page.getByRole('button', { name: 'Work going on now: 7', exact: true })
  const spaces = page.getByRole('button', { name: 'Spaces', exact: true })
  const move = page.getByRole('button', { name: 'Move Work going on now', exact: true })
  const above = async (first: Locator, second: Locator) => {
    await expect(first).toBeVisible()
    await expect(second).toBeVisible()
    const [top, bottom] = await Promise.all([boxOf(first), boxOf(second)])
    expect(top.bottom).toBeLessThanOrEqual(bottom.y)
  }
  await above(queue, spaces)
  await edge.press('Home')
  await expect(edge).toHaveAttribute('aria-valuenow', '200')
  await move.click()
  await page.getByRole('menuitem', { name: 'Move down' }).click()
  await above(spaces, queue)
  await expect(move).toBeFocused()
  await page.reload()
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(frame)
  await above(spaces, queue)
  await queue.press('Alt+Shift+ArrowUp')
  await above(queue, spaces)
  await expect(queue).toBeFocused()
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
    const live = nav.getByRole('button', { name: /Work going on now.*7/u })
    await live.click()
    await expect(page.getByRole('dialog')).toContainText(LONG_NAME)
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
    await edge.press('Enter')
    await nav.getByRole('button', { name: 'Show spaces and conversations' }).click()
    await expect(nav.getByRole('button', { name: 'Spaces', exact: true })).toBeFocused()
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
  const menu = page.getByRole('button', { name: 'Product areas' })
  await menu.click()
  const destinations = page.getByRole('dialog', { name: 'Product areas' })
  await expect(destinations.getByRole('button', { name: 'Analytics' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(destinations).toHaveCount(0)
  await expect(menu).toBeFocused()
})

for (const [locale, resize, work, stale] of [
  ['en-US', 'Navigation width', 'Work going on now', 'Activity unavailable'],
  ['ru-RU', 'Ширина навигации', 'Работа сейчас', 'Нет свежих данных'],
] as const) {
  test.describe(`compact navigation in ${locale}`, () => {
    test.use({ locale })
    // The shorter Russian label fits even at the rail's minimum width.
    const narrow = locale === 'en-US' ? [work] : []

    test('the work switch keeps its count and arrow inside and reveals only cut words', async ({
      page,
    }) => {
      await open(page, { width: 1024, height: 800 })
      const edge = page.getByRole('separator', { name: resize })
      const fold = page.getByRole('button', { name: `${work}: 7`, exact: true })
      const whole = page.locator('.whole-text')
      await edge.press('Home')
      await expect(fold).toBeVisible()
      expect(await fold.evaluate((button) => button.scrollWidth - button.clientWidth)).toBe(0)
      const label = fold.locator('.one-line')
      const clipped = () => label.evaluate((node) => node.scrollWidth > node.clientWidth)
      expect(await clipped()).toBe(narrow.length > 0)
      await fold.hover()
      await expect(whole).toHaveText(narrow)
      await edge.press('End')
      expect(await clipped()).toBe(false)
      await expect(whole).toHaveCount(0)
      await edge.press('Home')
      await expect(whole).toHaveText(narrow)
      await page.keyboard.press('Escape')
      await expect(whole).toHaveCount(0)
      await expect(edge).toBeFocused()
      await fold.press('Enter')
      await expect(fold).toHaveAttribute('aria-expanded', 'false')
      await expect(fold).toBeFocused()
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
      const queue = head.locator('.nav-work-rail')
      await expect(requests).toContainText('99+')
      await expect(queue).toContainText('99+')

      const badge = queue.locator('.nav-work-rail-count')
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
  const long = page.locator('.nav-tree-space-name', { hasText: LONG_NAME })
  const short = page.locator('.nav-tree-space-name', { hasText: 'MAIN space' })
  const whole = page.locator('.whole-text')

  await short.hover()
  await page.clock.runFor(1000)
  // The whole words are shown present below, the hint where a rail label is hidden in
  // production-hidden-labels.spec.ts.
  await expect(whole).toHaveCount(0)
  await expect(page.locator('.tooltip-hint')).toHaveCount(0)

  await long.hover()
  await page.clock.runFor(1000)
  await expect(whole).toHaveText(LONG_LABEL)
  await expect(page.locator('.tooltip-hint')).toHaveCount(0)
  const [rail, name, shown] = await Promise.all([
    boxOf(page.locator('.app-nav-shell')),
    boxOf(long),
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
  await expect(page.locator('.nav-work-list')).toBeVisible()
})

test('a title the rail cuts says itself whole over its place, without its number', async ({
  page,
}) => {
  await open(page, { width: 1280, height: 800 })
  const title = page
    .locator('.nav-row', { has: page.locator('[aria-label^="LONG-1 "]') })
    .locator('.nav-row-title')
  const whole = page.locator('.whole-text')
  await page.getByRole('separator', { name: 'Navigation width' }).focus()
  await page.keyboard.press('Home')
  await title.hover()
  await page.clock.runFor(1000)
  // The row draws its number, so the whole words are the title alone: the words the rail cuts.
  await expect(whole).toHaveText(LONG_TITLE)
  await expect(whole).not.toContainText('LONG-1')
  // A clamped title keeps its column and reveals the remaining lines below the cut.
  const [rail, line, shown] = await Promise.all([
    boxOf(page.locator('.app-nav-shell')),
    boxOf(title),
    boxOf(whole),
  ])
  expect(await title.evaluate((node) => node.scrollHeight > node.clientHeight + 1)).toBe(true)
  expect(shown.x).toBeLessThan(line.x)
  expect(shown.right).toBeGreaterThanOrEqual(line.right)
  expect(shown.right).toBeLessThanOrEqual(rail.right)
  expect(shown.y).toBeLessThanOrEqual(line.y)
  expect(shown.bottom).toBeGreaterThan(line.bottom)
  expect(await whole.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0)
})

test('focus brought by a key shows an icon’s hint, and a press shows none', async ({ page }) => {
  await open(page, { width: 1280, height: 800 })
  const fold = page.locator('.nav-tree-fold').first()
  const words = page.getByRole('tooltip')
  // The fold is named by its words, so the hint describes nothing more.
  const label = await fold.getAttribute('aria-label')
  expect(await fold.getAttribute('aria-describedby')).toBeNull()

  await page.locator('.nav-tree-space-name').first().focus()
  await page.keyboard.press('Shift+Tab')
  await expect(fold).toBeFocused()
  await expect(words).toHaveText(label ?? '')
  // Escape closes the hint and goes no further; with no hint up, it reaches the list, which
  // folds the space back.
  await page.keyboard.press('Escape')
  await expect(words).toHaveCount(0)
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(fold).toHaveAttribute('aria-expanded', 'true')

  await fold.click()
  await page.mouse.move(900, 400)
  await page.clock.runFor(1000)
  await expect(words).toHaveCount(0)
})
