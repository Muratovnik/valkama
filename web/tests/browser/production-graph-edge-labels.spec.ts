/**
 * The labels at the field's edge for the lines of the card in hand (DESIGN.md, the graph's
 * lines). While a card is open in the side panel or the keyboard stands on it, each task it is
 * linked to by a line whose far end is out of sight gets a label where that line leaves the
 * field, against the edge it leaves by, with the far task's number. A press brings that task into
 * sight and leaves the focus on the card; Enter does that and takes the keyboard there too.
 * Labels nearer each other than a finger's reach merge into «+N», whose list does the same for
 * the task chosen. A pointer over a card brings none, and the labels go when the focus leaves the
 * card and its labels; a drag that pans the field keeps the focus, and them with it.
 *
 * The field is the row chain at reading size (`graphRowField`). MAIN-1105 has four lines: from
 * MAIN-1005 and MAIN-1103 on its left, and to MAIN-1106 and, along the whole row, MAIN-1110 on
 * its right. As the field arrives the three near ones are in sight and MAIN-1110 is not.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { drawnColours, tokenInk } from './contrast.ts'
import { frames } from './frames.ts'
import { camera, settledCamera } from './graphFieldCamera.ts'
import {
  apart,
  cardInSight,
  clickPointerLabelFor,
  groundAt,
  openRow,
  readField,
  rowItems,
  TARGET,
  within,
} from './graphRowField.ts'
import type { Point, Rect } from './graphRowField.ts'
import { spaceRef, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { dismissNumberHint } from './workspacePage.ts'

/** Every label at the field's edge, by the hook that names the tasks it stands for. */
const LABEL = '[data-edge-label]'
/** A label's height and how far apart two stand at least without merging (DESIGN.md). */
const LABEL_HEIGHT = 28
const MERGE_GAP = 16
/** How far in from the field's edge a label stands, with a pixel for rounding. */
const EDGE_ROOM = 5

const id = (reference: string) => rowItems.get(reference)?.work_item_id ?? ''
const titleOf = (reference: string) => rowItems.get(reference)?.title ?? ''
const cardOf = (page: Page, reference: string) =>
  page.locator(`${TARGET}[data-walk-target="${id(reference)}"]`)
const labelTo = (page: Page, reference: string) =>
  page.getByRole('button', { name: `Go to ${reference}`, exact: true })

/** Every label on the field: the tasks it stands for, its words and its box on the screen. */
function readLabels(page: Page) {
  return page.locator(LABEL).evaluateAll((found) =>
    found.map((label) => {
      const { left, right, top, bottom } = label.getBoundingClientRect()
      return {
        ids: ((label as HTMLElement).dataset.edgeLabel ?? '').split(','),
        text: label.textContent?.trim() ?? '',
        box: { left, right, top, bottom },
      }
    }),
  )
}

/** The words of every label on the field. */
async function labelWords(page: Page) {
  const labels = await readLabels(page)
  return labels.map((label) => label.text)
}

/** Whether the open list stands inside the window: its left, top, right and bottom. */
async function insideWindow(page: Page, window: { height: number; width: number }) {
  const held = await page.getByRole('menu').boundingBox()
  if (!held) return null
  return [
    held.x >= 0,
    held.y >= 0,
    held.x + held.width <= window.width,
    held.y + held.height <= window.height,
  ]
}

/** The lines of the card `reference` as drawn now, each with its far card, whether that is wholly out of the field, and its route. */
async function linesOf(page: Page, reference: string) {
  const { cards, flow, lines } = await readField(page)
  const task = id(reference)
  const mine = lines.filter((line) => line.source === task || line.target === task)
  return {
    flow,
    lines: mine.map((line) => {
      const far = line.source === task ? line.target : line.source
      const box = cards.get(far)
      return { far, out: Boolean(box && apart(box, flow)), route: line.route }
    }),
  }
}

/** The edge of the field a box stands against, within the room a label stands in from it. */
function edgeOf(box: Rect, flow: Rect) {
  if (box.right <= flow.right && flow.right - box.right <= EDGE_ROOM) return 'right'
  if (box.left >= flow.left && box.left - flow.left <= EDGE_ROOM) return 'left'
  if (box.top >= flow.top && box.top - flow.top <= EDGE_ROOM) return 'top'
  if (box.bottom <= flow.bottom && flow.bottom - box.bottom <= EDGE_ROOM) return 'bottom'
  return null
}

/** Where a route crosses the vertical `x`: the y of the first of its runs that spans it. */
function crossingAt(route: Point[], x: number) {
  for (const [index, end] of route.slice(1).entries()) {
    const start = route[index]
    if ((start.x - x) * (end.x - x) <= 0 && start.x !== end.x)
      return start.y + ((end.y - start.y) * (x - start.x)) / (end.x - start.x)
  }
  throw new Error(`the route never crosses ${x}`)
}

/** A point of the field's ground near its top left, with `room` to its right for a drag. */
async function groundNear(page: Page, flow: Rect, room = 0): Promise<Point> {
  const y = flow.top + 30
  for (let x = Math.max(flow.left + 30, 30 - room); x + room < flow.right - 30; x += 20)
    if (await groundAt(page, { x, y })) return { x, y }
  throw new Error('no ground on the field to press')
}

/** Drag the field's ground by `dx` across, from a point of ground that leaves room for the drag. */
async function panBy(page: Page, flow: Rect, dx: number) {
  const { x, y } = await groundNear(page, flow, dx)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y, { steps: 6 })
  await page.mouse.move(x + dx, y, { steps: 6 })
  await page.mouse.up()
  return settledCamera(page)
}

for (const width of [1440, 1024]) {
  test(`an edge label moves the graph past the open side panel at ${width}px`, async ({ page }) => {
    await openRow(page, width)
    await cardOf(page, 'MAIN-1105').click()
    const drawer = page.locator('[data-workspace-card]')
    await expect(drawer.locator('.head-reference')).toHaveText('MAIN-1105')
    await page.getByRole('button', { name: 'Arrange the selected tab' }).click()
    await page.getByRole('menuitem', { name: /Show Work.*on the right/ }).click()
    await page.getByRole('button', { name: 'Swap panes' }).click()
    const grip = page.getByRole('separator', { name: /Left pane width/ })
    await expect(grip).toBeVisible()
    const selected = cardOf(page, 'MAIN-1105')
    // After splitting, the old camera can leave the task across the divider.
    // Bring it fully into the smaller pane before following its outgoing line.
    const { flow, cards: initial } = await readField(page)
    const source = initial.get(id('MAIN-1105'))
    expect(source).toBeDefined()
    await panBy(
      page,
      flow,
      (flow.left + flow.right - (source?.left ?? 0) - (source?.right ?? 0)) / 2,
    )
    await selected.focus()
    const { flow: visible, lines } = await linesOf(page, 'MAIN-1105')
    const bounds = await drawer.boundingBox()
    expect(bounds?.x).toBeGreaterThanOrEqual(visible.right)
    expect(lines.some((line) => line.far === id('MAIN-1110'))).toBe(true)
    await expect
      .poll(async () => {
        const labels = await readLabels(page)
        const candidate = labels.find(({ ids }) => ids.includes(id('MAIN-1110')))
        return candidate ? edgeOf(candidate.box, visible) : null
      })
      .toBe('right')
    const focus = await page.evaluateHandle(() => document.activeElement)
    const before = await settledCamera(page)
    await clickPointerLabelFor(page, id('MAIN-1110'), 'MAIN-1110')
    await expect(drawer).toBeVisible()
    expect(await page.evaluate((element) => document.activeElement === element, focus)).toBe(true)
    await focus.dispose()
    const after = await settledCamera(page)
    expect(after.x).not.toBe(before.x)
    expect(after.zoom).toBe(before.zoom)
    const { cards } = await readField(page)
    const farBox = cards.get(id('MAIN-1110'))
    expect(farBox?.left).toBeGreaterThanOrEqual(visible.left)
    expect(farBox?.left).toBeLessThan(visible.right)
    // The graph pane is interactive in its own right. A press here cannot
    // dismiss the neighboring task, and the task retains its own close key.
    await expect(selected).toBeFocused()
    const background = await groundNear(page, visible)
    await page.mouse.click(background.x, background.y)
    await expect(drawer).toBeVisible()
    await selected.focus()
    await page.keyboard.press('F6')
    await dismissNumberHint(page, drawer)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  })
}

test('a pointer over a card brings no label, and the keyboard on it does', async ({ page }) => {
  await openRow(page)
  const card = cardOf(page, 'MAIN-1105')
  await card.hover()
  await frames(page.locator(':root'))
  await expect(page.locator(LABEL)).toHaveCount(0)
  await card.focus()
  await expect(page.locator(LABEL)).toHaveCount(1)
})

test('a press on a label brings its task into sight at the same zoom, and the focus stays on the card', async ({
  page,
}) => {
  await openRow(page)
  const card = cardOf(page, 'MAIN-1105')
  await card.click()
  await expect(page.locator('.drawer')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  // Closing the panel gives the focus back to the card, which keeps its label, now in reach.
  await expect(card).toBeFocused()
  await expect(labelTo(page, 'MAIN-1110')).toBeVisible()
  expect(await cardInSight(page, id('MAIN-1110'))).toBe(false)
  const before = await camera(page)
  await labelTo(page, 'MAIN-1110').click()
  await expect.poll(() => cardInSight(page, id('MAIN-1110'))).toBe(true)
  const after = await camera(page)
  expect(after.zoom).toBe(before.zoom)
  await expect(card).toBeFocused()
  // It was the label's press: it opened no card.
  await expect(page.locator('.drawer')).toHaveCount(0)
})

test('Tab reaches the labels after the card, and Enter on one takes the camera and the keyboard to its task', async ({
  page,
}) => {
  await openRow(page)
  await cardOf(page, 'MAIN-1105').focus()
  await expect(page.locator(LABEL)).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(labelTo(page, 'MAIN-1110')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(cardOf(page, 'MAIN-1110')).toBeFocused()
  await expect.poll(() => cardInSight(page, id('MAIN-1110'))).toBe(true)
  await expect(page.locator('.drawer')).toHaveCount(0)
})

test('the labels go when the focus leaves the card and its labels, and come back with it', async ({
  page,
}) => {
  await openRow(page)
  const card = cardOf(page, 'MAIN-1105')
  await card.focus()
  // The label comes a frame after the focus; a Tab pressed before it passes it by.
  await expect(page.locator(LABEL)).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(labelTo(page, 'MAIN-1110')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator(LABEL)).toHaveCount(0)
  // Back to the field's stop, the card: its label comes back with it.
  await page.keyboard.press('Shift+Tab')
  await expect(card).toBeFocused()
  await expect(page.locator(LABEL)).toHaveCount(1)
})

test('a drag on the ground keeps the keyboard on its card, labels and all, and a plain click there takes it off', async ({
  page,
}) => {
  await openRow(page)
  const card = cardOf(page, 'MAIN-1105')
  // The keyboard stands on the card: back to it from its label, which comes a frame after the
  // focus.
  await card.focus()
  await expect(page.locator(LABEL)).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(labelTo(page, 'MAIN-1110')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(card).toBeFocused()
  await expect(page.locator(LABEL)).toHaveCount(1)
  const { flow } = await readField(page)
  const before = await camera(page)
  // Rightwards, so the line's far end goes only further out of sight.
  const after = await panBy(page, flow, 60)
  expect(after.x - before.x).toBeCloseTo(60, 0)
  await expect(card).toBeFocused()
  await expect(page.locator(LABEL)).toHaveCount(1)
  const at = await groundNear(page, flow)
  await page.mouse.click(at.x, at.y)
  await expect(card).not.toBeFocused()
  await expect(page.locator(LABEL)).toHaveCount(0)
})

async function openCardByAddress(page: Page, width = 1440) {
  await openRow(page, width)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity({ space_ref: spaceRef, reference: 'MAIN-1105' }),
      state: { view: 'graph', chain: 'MAIN-264', chain_scope: 'chain' },
    }),
  )
  const drawer = page.locator('[data-workspace-card]')
  await expect(drawer.locator('.head-reference')).toHaveText('MAIN-1105')
  await expect(drawer).toBeVisible()
  return drawer
}

test('closing a panel the field did not open it from takes the labels with it', async ({
  page,
}) => {
  const drawer = await openCardByAddress(page)
  await expect(page.locator(LABEL).filter({ visible: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: /Work.*MAIN/ })).toHaveAttribute(
    'aria-selected',
    'false',
  )
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  // The focus does not come back to the card, which no longer is in hand.
  await expect(cardOf(page, 'MAIN-1105')).not.toBeFocused()
  await expect(page.locator(LABEL)).toHaveCount(0)
})

test('the card fills a 390px window and leaves no edge labels', async ({ page }) => {
  const drawer = await openCardByAddress(page, 390)
  await expect
    .poll(async () => {
      const box = await drawer.boundingBox()
      return box && Math.abs(box.x) < 1 && box.width === 390
    })
    .toBe(true)
  await expect(page.locator(LABEL)).toHaveCount(0)
})

test('labels nearer than a finger’s reach merge into «+N», whose list takes the camera and the keyboard to the task chosen', async ({
  page,
}) => {
  await openRow(page)
  const arrived = await readField(page)
  const box = arrived.cards.get(id('MAIN-1105')) ?? arrived.flow
  // The card's right side just inside the field's: both lines to its right leave at once.
  await panBy(page, arrived.flow, arrived.flow.right - 10 - box.right)
  await cardOf(page, 'MAIN-1105').focus()
  const { flow, lines } = await linesOf(page, 'MAIN-1105')
  const out = lines.filter((line) => line.out)
  expect(out.map((line) => line.far).toSorted()).toEqual(
    [id('MAIN-1106'), id('MAIN-1110')].toSorted(),
  )
  const [first, second] = out.map((line) => crossingAt(line.route, flow.right))
  expect(Math.abs(first - second)).toBeLessThan(LABEL_HEIGHT + MERGE_GAP)
  // One label for both, against the right edge.
  await expect(page.locator(LABEL)).toHaveCount(1)
  const [label] = await readLabels(page)
  expect(label.ids.toSorted()).toEqual([id('MAIN-1106'), id('MAIN-1110')].toSorted())
  expect(label.text).toBe('+2')
  expect(edgeOf(label.box, flow)).toBe('right')
  const merged = page.getByRole('button', {
    name: '+2 out of sight: MAIN-1106, MAIN-1110',
    exact: true,
  })
  await merged.click()
  const entries = page.getByRole('menuitem')
  await expect(entries).toHaveText([
    `MAIN-1106 · ${titleOf('MAIN-1106')}`,
    `MAIN-1110 · ${titleOf('MAIN-1110')}`,
  ])
  expect(await cardInSight(page, id('MAIN-1110'))).toBe(false)
  await entries.filter({ hasText: 'MAIN-1110' }).click()
  await expect(cardOf(page, 'MAIN-1110')).toBeFocused()
  await expect.poll(() => cardInSight(page, id('MAIN-1110'))).toBe(true)
})

test('a label whose list is open stays inside the field when the window narrows under it, and its list inside the window', async ({
  page,
}) => {
  await openRow(page)
  const arrived = await readField(page)
  const box = arrived.cards.get(id('MAIN-1105')) ?? arrived.flow
  await panBy(page, arrived.flow, arrived.flow.right - 10 - box.right)
  await cardOf(page, 'MAIN-1105').focus()
  await page
    .getByRole('button', { name: '+2 out of sight: MAIN-1106, MAIN-1110', exact: true })
    .click()
  const list = page.getByRole('menu')
  await expect(list.getByRole('menuitem')).toHaveCount(2)
  // 300px off the window's width: the card and both far ends leave the field, so no line
  // of the card crosses it any more and only the open list keeps its label.
  const window = { width: 1140, height: 900 }
  await page.setViewportSize(window)
  await expect(list.getByRole('menuitem')).toHaveCount(2)
  const { flow } = await readField(page)
  expect(flow.right).toBeLessThan(arrived.flow.right - 250)
  await expect.poll(() => labelWords(page)).toEqual(['+2'])
  await expect
    .poll(async () => {
      const [label] = await readLabels(page)
      return [label.box.left >= flow.left, label.box.right <= flow.right - EDGE_ROOM + 1]
    })
    .toEqual([true, true])
  await expect.poll(() => insideWindow(page, window)).toEqual([true, true, true, true])
})

for (const colorScheme of ['dark', 'light'] as const)
  test(`in the ${colorScheme} forced palette a label reads as a link on the palette's ground, ringed by the keyboard in its colour for what is picked out`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    await openRow(page)
    await cardOf(page, 'MAIN-1105').focus()
    await expect(page.locator(LABEL)).toHaveCount(1)
    await page.keyboard.press('Tab')
    const label = labelTo(page, 'MAIN-1110')
    await expect(label).toBeFocused()
    const [link, ground, highlight] = await Promise.all(
      ['LinkText', 'Canvas', 'Highlight'].map((name) => tokenInk(page, name)),
    )
    const drawn = await label.evaluate((element) => {
      const style = getComputedStyle(element)
      const arrow = element.querySelector('svg')
      return {
        words: style.color,
        arrow: arrow ? getComputedStyle(arrow).color : '',
        fill: style.backgroundColor,
        ring: { colour: style.outlineColor, style: style.outlineStyle },
      }
    })
    expect(drawn).toEqual({
      words: link,
      arrow: link,
      fill: ground,
      ring: { colour: highlight, style: 'solid' },
    })
    const read = await label.evaluate(drawnColours, 'own' as const)
    expect(read.contrast).toBeGreaterThanOrEqual(4.5)
  })

for (const width of [1440, 1024, 390]) {
  test(`at ${width}px the labels stand whole inside the field, clear of its controls`, async ({
    page,
  }) => {
    await openRow(page, width)
    await cardOf(page, 'MAIN-1105').focus()
    const { flow, lines } = await linesOf(page, 'MAIN-1105')
    const out = lines.filter((line) => line.out)
    expect(out.length).toBeGreaterThan(0)
    await expect(page.locator(LABEL)).not.toHaveCount(0)
    const labels = await readLabels(page)
    // Every line that leaves has its task in a label, and every label stands on the field.
    expect(labels.flatMap((label) => label.ids).toSorted()).toEqual(
      out.map((line) => line.far).toSorted(),
    )
    const controls = await page
      .getByRole('button', { name: /^(Zoom in|Zoom out|Fit whole graph|Go to graph start)$/u })
      .evaluateAll((found) =>
        found.map((control) => {
          const { left, right, top, bottom } = control.getBoundingClientRect()
          return { left, right, top, bottom }
        }),
      )
    expect(controls).toHaveLength(3)
    for (const label of labels) {
      expect(within(label.box, flow)).toBe(true)
      expect(label.box.bottom - label.box.top).toBeCloseTo(LABEL_HEIGHT, 0)
      for (const control of controls) expect(apart(label.box, control)).toBe(true)
    }
  })
}
