/**
 * Losing the server is background state: it is said where the connection is
 * already said, and it never moves the work on screen. A healthy connection says
 * nothing at all: the rail's foot holds the connection and its refresh only while
 * the connection is lost.
 *
 * A paragraph about paused updates used to be put into the flow above the
 * views when the stream dropped, which pushed the board's columns and the
 * graph's field down by its height for as long as the server was away, and up
 * again when it came back. Its words asked the operator to refresh to
 * reconnect, while the app reconnects by itself.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { answerUsage } from '../fixtures/analytics.ts'
import { deferred } from '../fixtures/workItem.ts'
import { ONE_VALUE, openReport, serve } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { installStreamDouble, pressWorkspaceRefresh } from './streamDouble.ts'
import { test } from './test.ts'

const LOST = 'No connection to the local service.'

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  for (const view of ['kanban', 'graph'] as const) {
    test(`a lost and regained connection leaves the ${view} where it was at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport)
      await installBackend(page)
      const stream = await installStreamDouble(page)
      const read = page.waitForResponse((response) => response.url().includes('/api/planning?'))
      await page.goto(
        serializePlatformRoute({ module_id: 'planning', scope: spaceScope, state: { view } }),
      )
      const response = await read
      const model = await response.text()
      await stream.deliver(model)
      const rail = page.locator('.nav-refresh')
      await expect(rail).toHaveCount(0)
      const stage = page.locator('.workspace-stage')
      const drawn = page.locator(view === 'kanban' ? '.work-item-column' : '.vue-flow').first()
      // The graph's bar gains its options button once the field is laid out, 4px at a
      // phone width: the place to hold is the one the field has from then on.
      await expect(
        page.locator(view === 'kanban' ? '.work-item-column' : '.graph-canvas.settled').first(),
      ).toBeVisible()
      const place = async () => {
        const [stageBox, drawnBox] = await Promise.all([stage.boundingBox(), drawn.boundingBox()])
        return { stage: stageBox?.y, drawn: drawnBox?.y }
      }
      const before = await place()

      await stream.drop()
      await expect(rail).toHaveAttribute('data-tone', 'warning')
      await expect(rail).toBeInViewport({ ratio: 1 })
      expect(await place()).toEqual(before)
      // Said where the connection is said, and to assistive technology once.
      await expect(page.getByRole('status').filter({ hasText: LOST })).toHaveCount(1)
      await expect(rail).toHaveAccessibleDescription(new RegExp(LOST.replaceAll('.', '\\.'), 'u'))

      await stream.deliver(model)
      await expect(rail).toHaveCount(0)
      await expect(page.getByRole('status').filter({ hasText: LOST })).toHaveCount(0)
      expect(await place()).toEqual(before)
    })
  }

  test(`a card read while the server is away names the connection at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await installBackend(page)
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.route('**/api/modules/planning/work-item?*', (route) =>
      route.abort('connectionrefused'),
    )
    await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
    const panel = page.locator('.drawer .platform-state-panel')
    await expect(panel).toContainText(LOST)
    await expect(panel).not.toContainText('The work item could not be loaded.')
    await expect(panel.getByRole('button', { name: 'Retry' })).toBeVisible()
  })
}

/**
 * On a narrow rail the word is hidden and the dot is all there is. A press on a
 * lost connection says why, and the panel keeps the refresh; Escape closes it
 * and gives focus back to the dot. The name stays complete for assistive
 * technology, and the status region still says the sentence once.
 */
test('a press on a lost connection on a narrow rail says why, and Escape closes it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const stream = await installStreamDouble(page)
  const read = page.waitForResponse((response) => response.url().includes('/api/planning?'))
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  const response = await read
  const model = await response.text()
  await stream.deliver(model)
  const rail = page.locator('.nav-refresh')
  await expect(rail).toHaveCount(0)

  await stream.drop()
  await expect(rail).toHaveAttribute('data-tone', 'warning')
  await expect(page.locator('.connection-copy')).toBeHidden()
  // Named by the state it shows, which the narrow rail does not draw, and described by why.
  await expect(rail).toHaveAccessibleName('Reconnecting')
  await expect(rail).toHaveAccessibleDescription(new RegExp(LOST.replaceAll('.', '\\.'), 'u'))

  await rail.click()
  const panel = page.getByRole('dialog').filter({ hasText: LOST })
  await expect(panel).toBeVisible()
  await expect(rail).toHaveAttribute('aria-expanded', 'true')
  // The panel offers the refresh the press used to be.
  await expect(panel.getByRole('button')).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(rail).toBeFocused()
  await expect(rail).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('status').filter({ hasText: LOST })).toHaveCount(1)

  // Enter opens the same panel from the keyboard, and Escape returns the focus.
  await page.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(rail).toBeFocused()

  await stream.deliver(model)
  await expect(rail).toHaveCount(0)
  await expect(page.locator('.nav-destinations')).toBeFocused()
})

/** Where the word is shown, the press is still the refresh: the panel is for the narrow rail only. */
test('on a wide rail a press on a lost connection refreshes and opens nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const stream = await installStreamDouble(page)
  const read = page.waitForResponse((response) => response.url().includes('/api/planning?'))
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  const response = await read
  await stream.deliver(await response.text())
  const rail = page.locator('.nav-refresh')
  await stream.drop()
  await expect(rail).toHaveAttribute('data-tone', 'warning')

  const refreshed = page.waitForResponse((response) => response.url().includes('/api/planning?'))
  await rail.click()
  await refreshed
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

/** The connection coming back takes the control away, and focus on it goes to the space on show. */
test('a connection regained under focus hands focus to the entry on show', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const stream = await installStreamDouble(page)
  const read = page.waitForResponse((response) => response.url().includes('/api/planning?'))
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  const response = await read
  const model = await response.text()
  await stream.deliver(model)
  await stream.drop()
  const rail = page.locator('.nav-refresh')
  await rail.focus()
  await stream.deliver(model)
  await expect(rail).toHaveCount(0)
  await expect(page.locator('[data-nav-space="MAIN"]').getByRole('link')).toBeFocused()
})

for (const { width, locale, done, failed } of [
  {
    width: 1440,
    locale: 'en',
    done: 'Refreshed workspace context, usage, context composition and quota.',
    failed: 'The report could not be refreshed.',
  },
  {
    width: 390,
    locale: 'ru',
    done: 'Обновлены контекст рабочего пространства, расход, состав контекста и квоты.',
    failed: 'Не удалось обновить отчёт.',
  },
]) {
  test(`workspace refresh waits for the open report and recovers after failure at ${width}px`, async ({
    page,
  }) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await serve(page, ONE_VALUE.slice(0, 1))
    const stream = await installStreamDouble(page)
    const analytics = await openReport(page, width)
    const time = analytics.locator('.tile-figure[data-measure="time"]')
    await expect(time).toHaveText(/^1\s[hч]$/u)

    await stream.drop()
    const rail = page.locator('.nav-refresh')
    await expect(rail).toBeVisible()
    const notice = page.locator('.notice-message')
    const pending = deferred<void>()
    const release = deferred<void>()
    const usage = '**/api/analytics/usage?*'
    await page.route(usage, async (route) => {
      pending.resolve()
      await release.promise
      await route.fulfill({ status: 503, json: {} })
    })
    try {
      await pressWorkspaceRefresh(page)
      await pending.promise
      await expect(rail).toBeDisabled()
      await expect(time).toHaveText(/^1\s[hч]$/u)
      await expect(notice).toHaveCount(0)
    } finally {
      release.resolve()
    }
    await expect(notice).toContainText(failed)
    await expect(time).toHaveText(/^1\s[hч]$/u)
    await expect(rail).toBeEnabled()

    await page.route(usage, (route) =>
      route.fulfill({ json: answerUsage(ONE_VALUE, new URL(route.request().url()).searchParams) }),
    )
    await pressWorkspaceRefresh(page)
    await expect(notice).toHaveText(done)
    await expect(time).toHaveText(/^6\s[hч]$/u)
  })
}
