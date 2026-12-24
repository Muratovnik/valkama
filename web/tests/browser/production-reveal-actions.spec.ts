/**
 * The actions a row keeps out of sight until it is wanted (`reveal.css`), in the built app, in
 * both languages, at 1280 and 390, where a pointer can hover and where only a finger presses:
 * a checklist step's discussion, the menu of a conversation and of a space in the left panel, and a
 * lane heading's card and chain.
 *
 * Each keeps its place while hidden from a pointer, and is visible with a touch input. The panels a
 * phone opens are a finger's at any input, so a row's menu stands at rest there.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { openBoard, serve } from './boardPage.ts'
import { settled } from './documentBeside.ts'
import {
  conversationsButton,
  conversationSheet,
  installLiveStreams,
  rowName,
  taskRow,
} from './liveWorkPage.ts'
import { globalScope, spaceScope, workItemRef } from './planningFixtures.ts'
import { cardAnswer, TALKED_STEPS } from './served/cards.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })

interface Host {
  /** The action out of sight at rest, or the group of them. */
  action: Locator
  /** The focus stop just before the action, in the same row. */
  before: Locator
  /** The control the keyboard lands on when it reaches the action. */
  first: Locator
  row: Locator
  text: Locator
  /** One when the action is visible to an idle pointer. */
  atRest?: 1
}

async function stepHost(page: Page, width: number): Promise<Host> {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page)
  await page.route('**/api/modules/planning/work-item?*', (route) =>
    route.fulfill({
      json: cardAnswer({ checklist: TALKED_STEPS }),
    }),
  )
  await page.goto(CARD)
  const row = page.locator('.step-row').first()
  await expect(row.locator('.step-discuss')).toHaveCount(1)
  return {
    row,
    text: row.locator('.step-text'),
    action: row.locator('.step-discuss'),
    first: row.locator('.step-discuss'),
    before: row.locator('.step'),
  }
}

/** The left panel from Settings, with conversations at work; a phone opens each part of it itself. */
async function openPanel(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await installBackend(page, { includeEmptySpace: true })
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(busyFrame())
}

/** A row brought to the middle of its list, so no Tab scrolls it: only the reveal could move it. */
async function whole(row: Locator) {
  await expect(row).toBeVisible()
  await row.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(row).toBeInViewport({ ratio: 1 })
}

async function conversationHost(page: Page, width: number): Promise<Host> {
  await openPanel(page, width)
  const phone = width <= 760
  if (phone) {
    await conversationsButton(page).click()
    await settled(conversationSheet(page))
  }
  const row = taskRow(page, 'MAIN-12')
  await whole(row)
  const title = 'Answer a review in one form'
  const menu = row.locator('[aria-haspopup="menu"]')
  await expect(menu).toHaveCount(1)
  return {
    row,
    text: row.getByText(title, { exact: true }),
    action: menu,
    first: menu,
    before: rowName(row, title),
    ...(phone && { atRest: 1 as const }),
  }
}

async function spaceHost(page: Page, width: number): Promise<Host> {
  await openPanel(page, width)
  const phone = width <= 760
  if (phone) {
    await page.getByRole('button', { name: /^(?:Sections|Разделы продукта)$/u }).click()
    await settled(page.getByRole('dialog'))
  }
  const row = page.locator('[data-nav-space="MAIN"]')
  await whole(row)
  const menu = row.locator('[aria-haspopup="menu"]')
  await expect(menu).toHaveCount(1)
  const name = row.getByRole('link')
  return {
    row,
    text: name,
    action: menu,
    first: menu,
    before: name,
    ...(phone && { atRest: 1 as const }),
  }
}

async function laneHost(page: Page, width: number): Promise<Host> {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page)
  const row = page.locator('.lane-head', { has: page.locator('.lane-actions') }).first()
  return {
    row,
    text: row.locator('.lane-title'),
    action: row.locator('.lane-actions'),
    first: row.locator('.lane-actions button').first(),
    before: row.locator('.lane-toggle'),
  }
}

const HOSTS = {
  step: stepHost,
  conversation: conversationHost,
  space: spaceHost,
  lane: laneHost,
} as const

/** How much of the action is drawn: its own opacity times every ancestor's, nothing if hidden. */
const sight = (action: Locator) =>
  action.evaluate((node) => {
    if (getComputedStyle(node).visibility !== 'visible') return 0
    let shown = 1
    for (let at: Element | null = node; at; at = at.parentElement)
      shown *= Number(getComputedStyle(at).opacity)
    return shown
  })

/** Where the row and its text stand, and the room the action keeps. */
const box = (part: Locator) =>
  part.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect()
    return { x, y, width, height }
  })

async function place(host: Host) {
  return { row: await box(host.row), text: await box(host.text), action: await box(host.action) }
}

const away = (page: Page) => page.mouse.move(1, 1)

/**
 * Once nothing on the page is on its way anywhere: a drawer slides in, and a row measured on the
 * way is not at rest. A sign that runs for as long as its work does never ends, and moves nothing.
 */
const still = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (motion) =>
          motion.playState !== 'running' ||
          motion.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY,
      ),
  )

for (const locale of ['en-US', 'ru-RU']) {
  test.describe(`${locale}, where a pointer can hover`, () => {
    test.use({ locale })

    for (const width of [1280, 390])
      for (const [name, open] of Object.entries(HOSTS)) {
        test(`${name} at ${width}: keeps its place and follows the pointer and keyboard rules`, async ({
          page,
        }) => {
          const host = await open(page, width)
          await page.evaluate(() => document.fonts.ready)
          await away(page)
          await expect.poll(() => sight(host.action)).toBe(host.atRest ?? 0)
          await still(page)
          const rest = await place(host)
          expect(rest.action.width).toBeGreaterThan(0)

          await host.text.hover()
          await expect.poll(() => sight(host.action)).toBe(1)
          const hovered = await place(host)
          test.info().annotations.push({
            type: 'measured',
            description: JSON.stringify({ rest, hovered }),
          })
          expect(hovered, 'nothing moves when it comes up').toEqual(rest)

          await away(page)
          await expect.poll(() => sight(host.action)).toBe(host.atRest ?? 0)

          // From the row's stop before it, Tab lands on it and brings it up.
          await host.before.focus()
          await page.keyboard.press('Tab')
          await expect(host.first).toBeFocused()
          await expect.poll(() => sight(host.action)).toBe(1)
          expect(await place(host)).toEqual(hovered)

          // From the stop after it, Shift+Tab comes back to it: out of sight is still a stop.
          await page.keyboard.press('Tab')
          await expect(host.first).not.toBeFocused()
          await page.keyboard.press('Shift+Tab')
          await expect(host.first).toBeFocused()
          await expect.poll(() => sight(host.action)).toBe(1)
        })
      }
  })

  test.describe(`${locale}, where only a finger presses`, () => {
    test.use({ locale, hasTouch: true, isMobile: true })

    for (const width of [1280, 390])
      for (const [name, open] of Object.entries(HOSTS)) {
        test(`${name} at ${width}: stands at rest`, async ({ page }) => {
          const host = await open(page, width)
          await expect
            .poll(() => page.evaluate(() => matchMedia('(hover: none)').matches))
            .toBe(true)
          await expect.poll(() => sight(host.action)).toBe(1)
          await expect(host.first).toBeVisible()
        })
      }
  })
}
