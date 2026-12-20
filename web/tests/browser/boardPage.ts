/**
 * The board's browser-spec harness: a server for one space that the board reads and writes,
 * the board's route, and the reads and drags the board specs share.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

export { serve } from './boardBackend.ts'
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

/** The total stays beside the state. Only the activity can move down in a narrow column. */
export async function expectColumnActivity(
  header: Locator,
  expected: { count: string; label: string; position: 'beside' | 'below'; state: string },
) {
  const state = header.locator('[data-dimension="work-item-state"][data-state="active"]')
  const name = state.getByText(expected.state, { exact: true })
  const total = header.locator('[data-column-total]')
  const activity = header.getByText(expected.label, { exact: true })
  await expect(total).toHaveText(expected.count)
  await expect(total).toBeVisible()
  await expect(name).toBeVisible()
  await expect(activity).toBeVisible()
  await header.page().evaluate(() => document.fonts.ready)
  const [frame, stage, totalBox, activityBox] = await Promise.all(
    [header, state, total, activity].map((part) => part.boundingBox()),
  )
  if (!frame || !stage || !totalBox || !activityBox)
    throw new Error('The active column lost its heading')
  for (const word of [name, total, activity]) {
    expect(await word.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
  for (const box of [stage, totalBox, activityBox]) {
    expect(box.x).toBeGreaterThanOrEqual(frame.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 1)
  }
  expectBeside(stage, totalBox)
  if (expected.position === 'beside') {
    expectBeside(totalBox, activityBox)
  } else {
    expect(Math.abs(activityBox.x - stage.x)).toBeLessThanOrEqual(1)
    const gap = activityBox.y - (totalBox.y + totalBox.height)
    expect(gap).toBeGreaterThanOrEqual(0)
    expect(gap).toBeLessThanOrEqual(12)
    expect(activityBox.y + activityBox.height).toBeLessThanOrEqual(frame.y + frame.height + 1)
  }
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
   * Come in from the side at the drop's height rather than on a slant. A slant
   * into another column first crosses the target's upper tiles, and the tile
   * goes in above the one it crossed, which moves the place the drop was
   * measured for; a hand corrects for that, a straight line does not.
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

/** Whether the held tile stands in the stack the drag is taking it to, which is never its own. */
function heldAt(target: Element, { home, reference }: { reference: string | null; home?: string }) {
  const stack = target.closest('ul')
  const held = stack?.querySelector(`:scope > li[data-reference="${reference}"]`)
  return Boolean(stack && held && stack.dataset.state !== home)
}

/** Drag `from` by the pointer to the top or bottom edge of `to`, a tile or a stack, as a hand does. */
export async function drag(page: Page, { from, level, midway, refused, to, where }: Drag) {
  const start = await from.boundingBox()
  if (!start) throw new Error('a tile to drag is not on screen')
  const reference = await from.getAttribute('data-reference')
  const home = await from.evaluate((node) => node.closest('ul')?.dataset.state)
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
  // The board reads where the pointer is on its own beat, every 50ms, rather than at
  // each move. A release between readings still lands in the stack under the pointer
  // (production-board-release holds that), but its place among that stack's tiles is
  // the last one read. The held tile stands in that stack once it is read, which is
  // what a hand sees before letting go.
  if (!refused) await expect.poll(() => to.evaluate(heldAt, { home, reference })).toBe(true)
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
