/**
 * The board's browser-spec harness: a server for one space that the board reads and writes,
 * the board's route, and the reads and drags the board specs share.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

export { MOVE_CONFLICT, serve } from './boardBackend.ts'
import { requireBackend } from './browserDoubles.ts'
import { spaceScope } from './planningFixtures.ts'

export function boardRoute(state: Record<string, unknown> = {}) {
  return serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    state: { view: 'kanban', ...state },
  })
}

/** What the address's module state says, decoded. */
export function routeState(page: Page): Record<string, unknown> {
  const encoded = new URL(page.url()).searchParams.get('state')
  return encoded === null
    ? {}
    : (JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>)
}

export function shot(info: TestInfo, name: string) {
  return { path: info.outputPath(name), animations: 'disabled' as const }
}

export const lane = (page: Page, title: string) =>
  page.getByRole('region', { name: title, exact: true })
export const cell = (where: Locator, state: string) => where.locator(`ul[data-state="${state}"]`)
/** A placement has its own live region beside the board, separate from read progress. */
export const placementNotice = (page: Page) =>
  page.locator('[data-board-placement][role="status"][aria-live="polite"]')
export const tiles = (where: Locator) =>
  where
    .locator('li[data-reference]')
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.reference))

export async function openBoard(page: Page, state: Record<string, string> = { group: 'goal' }) {
  requireBackend(page, 'openBoard')
  await page.goto(boardRoute(state))
  await expect(page.locator('.work-item-board')).toBeVisible()
  await expect(page.locator('.work-item-board [data-reference]').first()).toBeVisible()
}

/** Dropping on Done asks on the card before it sends a transition. */
export async function confirmDrop(page: Page, writes: readonly unknown[]) {
  const prompt = page.locator('.state-move-prompt')
  await expect(prompt).toContainText('Close MAIN-402 as “Done”?')
  expect(writes).toHaveLength(0)
  await prompt.getByRole('button', { name: 'Close task' }).click()
}

/** The state and its total stand on one line, each whole, and nothing counts agents there. */
export async function expectColumnTotal(
  header: Locator,
  expected: { count: string; state: string },
) {
  const state = header.locator('[data-dimension="work-item-state"][data-state="active"]')
  const name = state.getByText(expected.state, { exact: true })
  const total = header.locator('[data-column-total]')
  await expect(total).toHaveText(expected.count)
  await expect(total).toBeVisible()
  await expect(name).toBeVisible()
  await expect(header).not.toContainText(/Agents|Агенты/u)
  await header.page().evaluate(() => document.fonts.ready)
  const [frame, stage, totalBox] = await Promise.all(
    [header, state, total].map((part) => part.boundingBox()),
  )
  if (!frame || !stage || !totalBox) throw new Error('The active column lost its heading')
  for (const word of [name, total]) {
    expect(await word.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
  for (const box of [stage, totalBox]) {
    expect(box.x).toBeGreaterThanOrEqual(frame.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 1)
  }
  expectBeside(stage, totalBox)
}

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>

function expectBeside(a: Box, b: Box) {
  const gap = b.x - (a.x + a.width)
  expect(gap).toBeGreaterThanOrEqual(4)
  expect(gap).toBeLessThanOrEqual(12)
  expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThanOrEqual(1)
}

/** The middle of something on screen, where a hand picks it up. */
export async function centre(what: Locator) {
  const box = await what.boundingBox()
  if (!box) throw new Error('nothing to pick up on screen')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** The same space as a list, once its rows are drawn. */
/** The list, in the order `state` names; the queue's where it names none. */
export async function openList(page: Page, state: Record<string, unknown> = {}) {
  requireBackend(page, 'openList')
  await page.goto(boardRoute({ view: 'list', ...state }))
  await expect(page.locator('.work-item-list tbody tr').first()).toBeVisible()
}

export interface Drag {
  from: Locator
  to: Locator
  where: 'bottom' | 'top'
  /**
   * Come in from the side at the drop's height rather than on a slant, which crosses the
   * target's upper tiles first.
   */
  level?: boolean
  /** Where the screenshot of the held tile goes, when one is wanted. */
  midway?: TestInfo
  /**
   * The tile is carried where it takes no place: another lane, which cannot take it,
   * or its own stack, where nothing places a tile by hand.
   */
  refused?: boolean
}

/** The column or cell a held tile would land in, as the board marks it; none where it takes none. */
export const dropMark = (page: Page) => page.locator('[data-tile-drop]')

/** Drag `from` by the pointer to the top or bottom edge of `to`, a tile or a stack, as a hand does. */
export async function drag(page: Page, { from, level, midway, refused, to, where }: Drag) {
  const start = await from.boundingBox()
  if (!start) throw new Error('a tile to drag is not on screen')
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  // Once a drag is under way every cell of the lane stands as tall as the lane,
  // so the target is measured then, as the hand sees it.
  await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2 + 8, {
    steps: 4,
  })
  const end = await to.boundingBox()
  if (!end) throw new Error('a place to drop on is not on screen')
  const y = where === 'top' ? end.y + 6 : end.y + end.height - 6
  if (level) await page.mouse.move(start.x + start.width / 2 + 8, y, { steps: 8 })
  await page.mouse.move(end.x + end.width / 2, y, { steps: 16 })
  await page.mouse.move(end.x + end.width / 2, y + (where === 'top' ? 1 : -1), { steps: 2 })
  const state = await to.evaluate((node) => node.closest('ul')?.dataset.state ?? '')
  if (refused) await expect(dropMark(page)).toHaveCount(0)
  else await expect(dropMark(page)).toHaveAttribute('data-state', state)
  if (midway) {
    // The copy under the pointer is a list item outside its list: no marker.
    const copy = page.locator('[data-drag-ghost]')
    await expect(copy).toHaveAttribute('aria-hidden', 'true')
    await expect(copy).toHaveCSS('pointer-events', 'none')
    await expect(copy).toHaveCSS('list-style-type', 'none')
    await expect(copy).toHaveCSS('opacity', '1')
    await page.screenshot(shot(midway, 'w-board-drag-1440.png'))
  }
  await page.mouse.up()
}

/**
 * Where the board `where` stands across, whether the open column or strip of `state`, the control focus
 * is on and its ring (null when none is drawn) stand inside the board's frame, and how far the
 * column's end stands from the frame's.
 */
export async function sight(where: Locator, state: string) {
  return where.evaluate((node, key) => {
    const frame = node.getBoundingClientRect()
    const start = frame.left + node.clientLeft
    const end = start + node.clientWidth
    const inside = (left: number, right: number) => left >= start - 0.5 && right <= end + 0.5
    const column = node
      .querySelector(`.work-item-column[data-state="${key}"], .column-fold[data-state="${key}"]`)
      ?.getBoundingClientRect()
    const focused = document.activeElement
    const box = focused?.getBoundingClientRect()
    const style = focused?.matches(':focus-visible') ? getComputedStyle(focused) : null
    const reach = (value: CSSStyleDeclaration) =>
      Math.max(0, Number.parseFloat(value.outlineWidth) + Number.parseFloat(value.outlineOffset))
    const ring =
      box && style && style.outlineStyle !== 'none'
        ? inside(box.left - reach(style), box.right + reach(style))
        : null
    return {
      across: Math.round(node.scrollLeft),
      track: column ? inside(column.left, column.right) : null,
      end: column ? Math.round(end - column.right) : null,
      focus: box ? inside(box.left, box.right) : null,
      ring,
    }
  }, state)
}
