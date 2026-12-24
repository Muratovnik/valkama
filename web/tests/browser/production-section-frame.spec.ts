/**
 * What stands round a section, in the built application: its tab, as wide as its label asks; one
 * left edge for the content of every section, until the panel outgrows the section's column and
 * the column stands in its middle; and, on a report, one bar, which holds the choice
 * of the space beside the periods. Nothing under that bar moves while the report is read again,
 * and the choice and the space's actions are reached by a pointer and by the keyboard on a phone
 * as on a desktop.
 *
 * «Needs my answer» stood four pixels to the left of the other sections, a report gave its name
 * and its space a bar of their own over the periods', and a tab took 224px for any label.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'
import { pageAt, serve } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { globalScope, projectId, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { scopeButton, visibleWorkspace } from './workspacePage.ts'

type Report = 'analytics' | 'decisions' | 'volumes'

const SECTIONS = {
  overview: { module_id: 'planning', scope: globalScope },
  board: { module_id: 'planning', scope: spaceScope },
  requests: { module_id: 'requests', scope: globalScope },
  analytics: { module_id: 'analytics', scope: globalScope },
  decisions: { module_id: 'decisions', scope: globalScope },
  volumes: { module_id: 'volumes', scope: globalScope },
  settings: { module_id: 'settings', scope: globalScope },
} as const

/** How wide a section grows (DESIGN.md); one that is not named takes the whole panel. */
const COLUMNS: Partial<Record<keyof typeof SECTIONS, number>> = {
  overview: 1296,
  // The list, the gap and the question beside it, which stand in the middle together.
  requests: 320 + 24 + 688,
  analytics: 1296,
  decisions: 1296,
  volumes: 1296,
  settings: 800,
}

async function serveReport(page: Page, report: Report) {
  if (report === 'analytics') await serve(page)
  else await installBackend(page)
  if (report === 'volumes')
    await page.route('**/api/planning/volumes?*', (route) =>
      route.fulfill({ json: volumesAnswer() }),
    )
}

/** How far the first thing a section draws stands from its column's left edge and its panel's top. */
const contentCorner = (page: Page, column: number, inset: number) =>
  visibleWorkspace(page).evaluate(
    (panel, [column, inset]) => {
      const boxes = [
        ...panel.querySelectorAll(
          'button, input, article, h2, h3, [role=radiogroup], [role=tablist]',
        ),
      ].flatMap((part) => {
        const box = part.getBoundingClientRect()
        const seen =
          part.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          // A board opens on the state at work, its earlier columns scrolled past its edge.
          !part.closest('.visually-hidden, [data-column-track]') &&
          box.width > 3 &&
          box.top < innerHeight
        return seen ? [box] : []
      })
      const { left, top, width } = panel.getBoundingClientRect()
      const start = left + Math.max(inset, (width - column) / 2)
      return {
        left: Math.round(Math.min(...boxes.map((box) => box.left)) - start),
        top: Math.round(Math.min(...boxes.map((box) => box.top)) - top),
      }
    },
    [column, inset] as const,
  )

for (const { width, height, inset } of [
  { width: 2200, height: 1200, inset: 20 },
  { width: 1600, height: 1000, inset: 20 },
  { width: 1440, height: 900, inset: 20 },
  { width: 1024, height: 768, inset: 20 },
  { width: 390, height: 844, inset: 12 },
])
  for (const [name, address] of Object.entries(SECTIONS))
    test(`${name} starts on its column's edge and 20px under its panel's top at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await installBackend(page)
      await page.goto(serializePlatformRoute(address))
      await expect(visibleWorkspace(page).locator('button').first()).toBeVisible()
      const column = COLUMNS[name as keyof typeof SECTIONS] ?? Infinity
      await expect.poll(() => contentCorner(page, column, inset)).toEqual({ left: 0, top: 20 })
    })

test('the kinds of questions start on that edge even where they scroll sideways', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await page.goto(serializePlatformRoute(SECTIONS.requests))
  const strip = visibleWorkspace(page).locator('[data-choice-strip]').first()
  await expect
    .poll(() => strip.evaluate((row) => row.scrollWidth - row.clientWidth))
    .toBeGreaterThan(0)
  await expect(strip).toBeVisible()
  const box = await strip.boundingBox()
  expect(box?.x).toBe(12)
  // Scrolled, the way back stands whole over the start of the row.
  await strip.evaluate((row) => row.scrollTo({ left: row.scrollWidth }))
  const back = visibleWorkspace(page).getByRole('button', { name: 'Показать вкладки слева' })
  await expect(back).toBeInViewport({ ratio: 1 })
})

/** Tab to a control of the open dialog, within the few stops the dialog has. */
async function tabTo(page: Page, stop: Locator) {
  await expect(async () => {
    await page.keyboard.press('Tab')
    await expect(stop).toBeFocused({ timeout: 100 })
  }).toPass({ intervals: [0], timeout: 5000 })
}

for (const report of ['analytics', 'decisions', 'volumes'] as const)
  for (const width of [1440, 390])
    test(`${report} keeps its space in its one bar, by pointer and keyboard, at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await serveReport(page, report)
      await page.goto(serializePlatformRoute({ module_id: report, scope: spaceScope }))
      const scope = scopeButton(page)
      await expect(scope).toHaveAccessibleName(/^Space.*: MAIN/u)
      await expect(page.locator('.context-bar')).toHaveCount(0)
      await expect(visibleWorkspace(page).locator('.period-bar')).toContainText('MAIN')
      await expect(scope).toBeInViewport({ ratio: 1 })

      const dialog = page.getByRole('dialog')
      const space = dialog.getByRole('combobox', { name: 'Space', exact: true })
      const action = dialog
        .getByRole('group', { name: 'Space actions' })
        .getByRole('button')
        .first()
      await scope.click()
      await expect(space).toBeInViewport({ ratio: 1 })
      await expect(action).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(scope).toBeFocused()

      await page.keyboard.press('Enter')
      await expect(dialog).toBeVisible()
      await tabTo(page, space)
      await tabTo(page, action)
    })

for (const report of ['analytics', 'decisions', 'volumes'] as const)
  for (const width of [1920, 1600, 1440, 1024, 390])
    test(`${report} of one project names the project in its bar at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await serveReport(page, report)
      const scope = { ...spaceScope, project_ref: { project_id: projectId } }
      await page.goto(serializePlatformRoute({ module_id: report, scope }))
      const said = scopeButton(page)
      await expect(said).toHaveAccessibleName(/MAIN.* · Example Project$/u)
      // What is drawn, and not the words the bar hides for want of room.
      await expect(said).toContainText('Example', { useInnerText: true })
    })

for (const width of [1440, 1024, 390])
  test(`the choice of the space comes with Participation and moves nothing over it at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await installBackend(page)
    await page.goto(serializePlatformRoute(SECTIONS.settings))
    const sections = page.getByRole('tablist', { name: 'Settings section' })
    const panel = visibleWorkspace(page).getByRole('tabpanel')
    await expect(panel).toBeVisible()
    const tops = async () => {
      const boxes = await Promise.all([sections, panel].map((part) => part.boundingBox()))
      return boxes.map((box) => box?.y)
    }
    const before = await tops()
    await sections.getByRole('tab', { name: 'Participation' }).click()
    await expect(scopeButton(page)).toBeVisible()
    expect(await tops()).toEqual(before)
  })

/** The read each report asks its figures of. */
const READS = {
  analytics: '**/api/analytics/usage?*',
  decisions: '**/api/planning/decisions?*',
  volumes: '**/api/planning/volumes?*',
} as const

/** Where the bar, its parts and what follows it stand. */
const places = (page: Page) =>
  visibleWorkspace(page).evaluate((panel) => {
    const bar = panel.querySelector('.period-bar')
    if (!bar) throw new Error('the report has no bar')
    const after = bar.nextElementSibling ?? bar.parentElement?.nextElementSibling
    return [bar, ...bar.querySelectorAll('[data-scope-choice], [role=radiogroup]'), after].map(
      (part) => {
        const { left, top, width } = part?.getBoundingClientRect() ?? new DOMRect()
        return [left, top, width].map((side) => Math.round(side)).join(' ')
      },
    )
  })

for (const report of ['analytics', 'decisions', 'volumes'] as const)
  for (const width of [1440, 390])
    test(`nothing round the bar of ${report} moves while it is read again at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await serveReport(page, report)
      await page.goto(serializePlatformRoute({ module_id: report, scope: spaceScope }))
      const again = visibleWorkspace(page).getByRole('button', { name: 'Refresh' })
      await expect(again).toBeEnabled()
      await page.evaluate(() => document.fonts.ready)
      const resting = await places(page)
      let release: (() => void) | undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      let asked = 0
      await page.route(READS[report], async (route) => {
        asked += 1
        await held
        await route.fallback()
      })
      await again.click()
      await expect.poll(() => asked).toBeGreaterThan(0)
      expect(await places(page)).toEqual(resting)
      release?.()
      await expect(again).toBeEnabled()
      expect(await places(page)).toEqual(resting)
    })

for (const { locale, name } of [
  { locale: 'en', name: 'Analytics' },
  { locale: 'ru', name: 'Аналитика' },
])
  test(`a report's tab is as wide as its label in ${locale}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('valkama-locale', value), locale)
    await page.setViewportSize({ width: 1440, height: 900 })
    await serve(page)
    await page.goto(pageAt())
    const tab = page.locator('[data-workspace-tab]').filter({ visible: true })
    await expect(tab).toHaveCount(1)
    await page.evaluate(() => document.fonts.ready)
    const measured = await tab.getByText(name).evaluateAll((labels) => {
      const label = labels.find((part) => part.checkVisibility() && part.clientWidth > 1)
      const box = label?.closest('[data-workspace-tab]')?.getBoundingClientRect()
      if (!label || !box) return null
      const words = document.createRange()
      words.selectNodeContents(label)
      return {
        cut: label.scrollWidth - label.clientWidth,
        spare: box.width - words.getBoundingClientRect().width,
      }
    })
    expect(measured?.cut).toBeLessThanOrEqual(1)
    // The tab's own padding, its icon and its close button, and no more.
    expect(measured?.spare).toBeLessThanOrEqual(96)
  })
