/**
 * The camera stops where the whole field is in sight. Past it a header is a pixel or two
 * and the map a smudge, so every way out — the button, the wheel, a pinch — stops at the
 * zoom «Fit whole graph» gives, for the field drawn now in the window it is in now; and the
 * fit itself is never held up by the limit it sets. On a phone-wide field that zoom goes no
 * further out than a card's smallest text reads, measured here against the type ramp's
 * reading floor, and where the whole field does not fit there the control is named for where
 * it goes, «Go to graph start»; at 1280 the fit is the whole field as before.
 *
 * Served the broad synthetic space. A pinch reaches the field as a wheel with Control held.
 */
import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

import {
  fitWhole,
  openBroadField,
  settledCamera,
  settledZoom,
  zoomNow,
  zoomOutButton,
} from './graphFieldCamera.ts'
import { boxOf } from './hintFramesPage.ts'
import { blockLiveSpace, finishedFrameRead } from './served/graphs.ts'
import { test } from './test.ts'

const ZOOM_IN = 'Zoom in'
const WHOLE = 'Fit whole graph'
const START = 'Go to graph start'
const PHONE_FIT = 'The whole graph is too large to show with readable cards. Drag to see the rest.'
const OVERVIEW_FIT = 'Fitting the whole graph shrinks card text. Zoom in to read titles.'

async function wheelOut(page: Page, control: boolean) {
  const flow = await page.locator('.graph-flow').boundingBox()
  await page.mouse.move((flow?.x ?? 0) + (flow?.width ?? 0) / 2, (flow?.y ?? 0) + 120)
  if (control) await page.keyboard.down('Control')
  for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, 240)
  if (control) await page.keyboard.up('Control')
}

/** The whole field's zoom now, by the operation itself. */
async function wholeZoom(page: Page) {
  await fitWhole(page)
  return await settledZoom(page)
}

/** Press «Zoom out» until it turns off. */
async function zoomOutToTheLimit(page: Page) {
  for (let step = 0; step < 3 && (await zoomOutButton(page).isEnabled()); step += 1)
    await zoomOutButton(page).click()
}

/** Press a frame's fold from near enough: the overview hides it. */
async function pressFold(page: Page, id: string) {
  const zoomIn = page.getByRole('button', { name: ZOOM_IN, exact: true })
  const overview = page.locator('.graph-frame.overview')
  for (let step = 0; step < 30 && (await overview.count()) > 0; step += 1) await zoomIn.click()
  await page.evaluate((target) => {
    document.querySelector<HTMLElement>(`[data-walk-target="frame:${target}:fold"]`)?.click()
  }, id)
}

const showAll = (page: Page) =>
  page.locator('.graph [role="radio"]', { hasText: 'All' }).first().click()
const showOpen = (page: Page) =>
  page.locator('.graph [role="radio"]', { hasText: 'Open' }).first().click()

/**
 * The smallest text a card draws on the screen now, and the floor of the type ramp
 * (`--font-size-meta`, DESIGN.md: «12px is the floor»). Every element in a card with words of
 * its own counts, at its computed size times the camera's zoom.
 */
async function cardText(page: Page, zoom: number) {
  return page
    .locator('.flow-node-card')
    .first()
    .evaluate((card, scale) => {
      const sizes = [card, ...card.querySelectorAll('*')]
        .filter((element) =>
          [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          ),
        )
        .filter((element) => element.getBoundingClientRect().width > 1)
        .map((element) => Number.parseFloat(getComputedStyle(element).fontSize) * scale)
      const floor = Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--font-size-meta'),
      )
      return { smallest: Math.min(...sizes), floor }
    }, zoom)
}

/** Where every drawn node — a card or a frame — stands on the screen. */
const nodeBoxes = (page: Page) =>
  page.locator('.vue-flow__node').evaluateAll((elements) =>
    elements.map((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect()
      return { left, top, right, bottom }
    }),
  )

/** Where the field itself stands on the screen. */
const fieldBox = (page: Page) =>
  page.locator('.graph-flow').evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect()
    return { left, top, right, bottom }
  })

/** Drag 60px left from a point where the field's own ground shows; the camera it leaves. */
async function panExposedField(page: Page) {
  const from = await page.locator('.vue-flow__pane').evaluate((pane) => {
    const { left, right, top, bottom } = pane.getBoundingClientRect()
    for (let y = top + 12; y < bottom - 12; y += 16) {
      for (let x = right - 16; x > left + 72; x -= 16) {
        if (document.elementFromPoint(x, y) === pane) return { x, y }
      }
    }
    throw new Error('there is no exposed field to pan')
  })
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 60, from.y, { steps: 6 })
  await page.mouse.up()
  return settledCamera(page)
}

async function shoot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
}

test('at 390px the camera stops where a card’s smallest text reads, and «Go to graph start» says why and goes there', async ({
  page,
}, info) => {
  await openBroadField(page, 390)
  // The broad space does not fit at the floor, so the control says where it goes instead.
  await expect(page.getByRole('button', { name: WHOLE, exact: true })).toHaveCount(0)
  const fit = page.getByRole('button', { name: START, exact: true })
  await fit.click()
  const beginning = await settledCamera(page)
  const whole = beginning.zoom
  await shoot(page, info, 'graph-390-zoom-floor')
  const { smallest, floor } = await cardText(page, whole)
  expect(smallest).toBeGreaterThanOrEqual(floor - 0.01)
  // The floor binds: the broad space fits only further out, so its smallest text is at the floor.
  expect(smallest).toBeLessThan(floor + 0.5)
  await expect(zoomOutButton(page)).toBeDisabled()
  await expect(fit).toBeEnabled()
  await expect(fit).toHaveAccessibleDescription(PHONE_FIT)
  await expect(page.getByText(PHONE_FIT, { exact: true })).toBeVisible()
  await fit.focus()
  await fit.press('Enter')
  expect(await settledZoom(page)).toBe(whole)
  await expect(page.getByText(PHONE_FIT, { exact: true })).toBeVisible()
  await shoot(page, info, 'graph-390-zoom-floor-visible-status')

  // The fit shows the drawing from its beginning: nothing drawn lies above or left of the
  // field, and the rest is a pan away to the right and below.
  const field = await fieldBox(page)
  const nodes = await nodeBoxes(page)
  for (const node of nodes) {
    expect(node.left).toBeGreaterThanOrEqual(field.left)
    expect(node.top).toBeGreaterThanOrEqual(field.top)
  }
  expect(Math.max(...nodes.map((node) => node.right))).toBeGreaterThan(field.right)
  // After a pan the control brings the camera back to that beginning, at the same zoom.
  const panned = await panExposedField(page)
  expect(panned.zoom).toBe(whole)
  expect(Math.abs(panned.x - beginning.x)).toBeGreaterThan(10)
  await fit.click()
  expect(await settledCamera(page)).toEqual(beginning)
  // A card and the 16px the keyboard keeps clear on each side fit the field at the floor, so a
  // step onto a card in sight leaves the camera where the operator put it.
  const card = await page.locator('.flow-node-card').first().boundingBox()
  expect((card?.width ?? Infinity) + 32).toBeLessThanOrEqual(field.right - field.left)

  for (const control of [false, true]) {
    await wheelOut(page, control)
    expect(await settledZoom(page)).toBe(whole)
  }
  await page.getByRole('button', { name: ZOOM_IN, exact: true }).click()
  await expect.poll(async () => await zoomNow(page)).toBeGreaterThan(whole)
  await zoomOutToTheLimit(page)
  await expect.poll(async () => await zoomNow(page)).toBe(whole)
  await expect(zoomOutButton(page)).toBeDisabled()
  const go = page.getByRole('button', { name: 'Go to a node', exact: true })
  await go.focus()
  await go.press('Enter')
  await expect(page.locator('.flow-node-card:focus')).toBeVisible()
})

test('at 1280px the fit is the whole field, as before: further out than a phone’s floor, every card in sight', async ({
  page,
}, info) => {
  await openBroadField(page, 1280)
  const whole = await wholeZoom(page)
  await shoot(page, info, 'graph-1280-zoom-whole')
  const { smallest, floor } = await cardText(page, whole)
  expect(smallest).toBeLessThan(floor)
  const fit = page.getByRole('button', { name: WHOLE, exact: true })
  await expect(fit).toHaveAccessibleDescription(OVERVIEW_FIT)
  await expect(page.getByRole('button', { name: START, exact: true })).toHaveCount(0)
  await expect(page.getByText(OVERVIEW_FIT, { exact: true })).toBeVisible()
  const field = await fieldBox(page)
  for (const node of await nodeBoxes(page)) {
    expect(node.left).toBeGreaterThanOrEqual(field.left - 0.5)
    expect(node.right).toBeLessThanOrEqual(field.right + 0.5)
    expect(node.top).toBeGreaterThanOrEqual(field.top - 0.5)
    expect(node.bottom).toBeLessThanOrEqual(field.bottom + 0.5)
  }
  const go = page.getByRole('button', { name: 'Go to a node', exact: true })
  await go.focus()
  await go.press('Enter')
  const focused = page.locator('.flow-node-card:focus')
  await expect(focused).toBeVisible()
  await expect(focused).not.toHaveClass(/overview/u)
  await expect.poll(() => zoomNow(page)).toBeGreaterThanOrEqual(1)
})

for (const width of [1500]) {
  test(`at ${width}px no way out goes past the whole field, and the button says so`, async ({
    page,
  }) => {
    await openBroadField(page, width)
    const whole = await wholeZoom(page)
    await expect(zoomOutButton(page)).toBeDisabled()

    for (const control of [false, true]) {
      await wheelOut(page, control)
      expect(await settledZoom(page)).toBe(whole)
    }

    // A step in, and the way back out stops on the same zoom, with the button off again.
    await page.getByRole('button', { name: ZOOM_IN, exact: true }).click()
    await expect.poll(async () => await zoomNow(page)).toBeGreaterThan(whole)
    await expect(zoomOutButton(page)).toBeEnabled()
    await zoomOutToTheLimit(page)
    await expect.poll(async () => await zoomNow(page)).toBe(whole)
    await expect(zoomOutButton(page)).toBeDisabled()
  })
}

test('the limit follows the filter: a field that grew fits further out, and one that shrank brings the camera up', async ({
  page,
}) => {
  await openBroadField(page, 1500)
  await showOpen(page)
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  const open = await wholeZoom(page)

  // The field grows with the limit still at the smaller field's zoom: the fit must not stop there.
  await showAll(page)
  await expect(zoomOutButton(page)).toBeEnabled()
  await expect.poll(() => wholeZoom(page)).toBeLessThan(open)
  await expect(zoomOutButton(page)).toBeDisabled()

  await showOpen(page)
  await expect.poll(async () => await settledZoom(page)).toBe(open)
  await expect(zoomOutButton(page)).toBeDisabled()
})

test('a named card on the broad overview lights its true links and leaves a neighbour apart', async ({
  page,
}) => {
  const { read, linked, unlinked } = blockLiveSpace()
  await openBroadField(page, 1280, 900, read)
  await wholeZoom(page)
  expect(read.work_items.length).toBeGreaterThan(200)
  const source = page.getByRole('button', { name: /^MAIN-232 /u })
  const other = page.getByRole('button', { name: /^MAIN-221 /u })
  await expect(source).toHaveClass(/overview/u)
  await expect(source).toHaveAttribute('data-walk-target', linked.work_item_id)
  await expect(other).toHaveAttribute('data-walk-target', unlinked.work_item_id)
  // Both blocked tasks stand in the same folded frame. It has one incoming
  // line until the reader opens the frame to see the individual links.
  const folded = page.locator('.graph-frame[data-frame="none"]')
  await expect(folded).toHaveClass(/folded/u)
  await source.focus()
  await expect(
    page.locator(`.vue-flow__edges [data-id="${linked.work_item_id}>none"]`),
  ).toHaveClass(/lit/u)
  await pressFold(page, 'none')
  await expect(folded).not.toHaveClass(/folded/u)
  await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy', 'true')
  await wholeZoom(page)
  const destinations = read.links.filter(
    (link) => link.kind === 'blocks' && link.from === linked.work_item_id,
  )
  expect(destinations).toHaveLength(2)
  await source.focus()
  await expect(source).toBeFocused()
  await expect(other).toHaveClass(/recessed/u)
  for (const { from, to } of destinations) {
    const edge = page.locator(`.vue-flow__edges [data-id="${from}>${to}"]`)
    await expect(edge).toHaveClass(/lit/u)
    const target = page.locator(`[data-walk-target="${to}"]`)
    await expect(target).not.toHaveClass(/recessed/u)
    const endpoint = read.work_items.find((item) => item.work_item_id === to)
    expect(endpoint).toBeDefined()
    await expect(target).toHaveAccessibleName(new RegExp(`^${endpoint?.reference} `, 'u'))
  }
  await other.focus()
  await expect(other).toBeFocused()
  await expect(source).toHaveClass(/recessed/u)
  await expect(page.locator('.graph-edge.lit')).toHaveCount(0)
})

test('the whole graph fits across rows of finished frames at 1440px', async ({ page }) => {
  await openBroadField(page, 1440, 900, finishedFrameRead())
  await showAll(page)
  const finished = page.locator('.graph-frame.folded')
  await expect(finished).toHaveCount(111)
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()

  const zoom = await wholeZoom(page)
  expect(zoom).toBeGreaterThan(0.01)
  const rows = await finished.evaluateAll((frames) => {
    const counts = new Map<number, number>()
    for (const frame of frames) {
      const row = Math.round(frame.getBoundingClientRect().top)
      counts.set(row, (counts.get(row) ?? 0) + 1)
    }
    return [...counts.values()]
  })
  expect(Math.max(...rows)).toBeLessThan(56)
  const field = await fieldBox(page)
  const drawn = await nodeBoxes(page)
  // 111 folded finished frames and the open goal's frame at least.
  expect(drawn.length).toBeGreaterThanOrEqual(112)
  expect(
    drawn.every(
      ({ left, top, right, bottom }) =>
        left >= field.left - 1 &&
        top >= field.top - 1 &&
        right <= field.right + 1 &&
        bottom <= field.bottom + 1,
    ),
  ).toBe(true)
})

test('the limit follows a fold: it moves with the drawing, and comes back when the fold does', async ({
  page,
}) => {
  await openBroadField(page, 1500)
  const before = await wholeZoom(page)
  const folded = page.locator('.graph-frame.folded.holding').first()
  const id = (await folded.getAttribute('data-frame')) ?? ''
  const frame = page.locator(`.graph-frame[data-frame="${id}"]`)
  await pressFold(page, id)
  await expect(frame).not.toHaveClass(/folded/u)
  await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy', 'true')
  // The layout rewraps round an opened frame, so the field can fit nearer as well as further.
  await expect.poll(() => wholeZoom(page)).not.toBe(before)
  await expect(zoomOutButton(page)).toBeDisabled()

  await pressFold(page, id)
  await expect(frame).toHaveClass(/folded/u)
  await expect(page.locator('.graph')).not.toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => wholeZoom(page)).toBe(before)
  await expect(zoomOutButton(page)).toBeDisabled()
})

/** Drag the field's ground from near its bottom-right corner; the camera the drag leaves. */
async function panField(page: Page) {
  const box = await boxOf(page.locator('.graph-flow'))
  await page.mouse.move(box.right - 40, box.bottom - 40)
  await page.mouse.down()
  await page.mouse.move(box.right - 100, box.bottom - 70, { steps: 6 })
  await page.mouse.up()
  return settledCamera(page)
}

test('the whole view follows the window in both directions, and a camera past the limit comes up to it', async ({
  page,
}) => {
  await openBroadField(page, 1500)
  await fitWhole(page)
  const wide = await settledCamera(page)

  await page.setViewportSize({ width: 1100, height: 700 })
  await expect.poll(() => settledZoom(page)).toBeLessThan(wide.zoom)
  await expect(zoomOutButton(page)).toBeDisabled()
  const narrow = await settledCamera(page)
  await fitWhole(page)
  expect(await settledCamera(page)).toEqual(narrow)

  await page.setViewportSize({ width: 1500, height: 900 })
  await expect.poll(() => settledCamera(page)).toEqual(wide)
  await expect(zoomOutButton(page)).toBeDisabled()

  // Moved off the whole view, the camera keeps its own place, and the limit alone brings
  // it up as the window grows.
  await page.setViewportSize({ width: 1100, height: 700 })
  await expect.poll(() => settledCamera(page)).toEqual(narrow)
  const panned = await panField(page)
  expect(panned.zoom).toBe(narrow.zoom)
  expect(Math.abs(panned.x - narrow.x)).toBeGreaterThan(10)
  await page.setViewportSize({ width: 1500, height: 900 })
  await expect.poll(() => settledZoom(page)).toBe(wide.zoom)
  await expect(zoomOutButton(page)).toBeDisabled()
})

test('the whole view is centred again when the field returns at the same zoom', async ({
  page,
}) => {
  await openBroadField(page, 1024)
  await fitWhole(page)
  const before = await settledCamera(page)
  await page.getByRole('radio', { name: 'Kanban', exact: true }).click()
  await expect(page.locator('.graph-canvas')).toHaveCount(0)

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('radio', { name: 'Graph', exact: true }).click()
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  const returned = await settledCamera(page)
  await fitWhole(page)
  const whole = await settledCamera(page)
  expect(whole.zoom).toBe(before.zoom)
  expect(Math.abs(whole.x - before.x)).toBeGreaterThan(10)
  expect(returned).toEqual(whole)
})

test('resizing keeps a pan made at the whole view zoom', async ({ page }) => {
  await openBroadField(page, 1500)
  await fitWhole(page)
  const before = await settledCamera(page)
  const field = page.locator('.graph-flow')
  const box = await boxOf(field)
  const panned = await panField(page)
  expect(panned.zoom).toBe(before.zoom)
  expect(Math.abs(panned.x - before.x)).toBeGreaterThan(10)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect
    .poll(async () => {
      const resized = await boxOf(field)
      return resized.right - resized.left
    })
    .not.toBe(box.right - box.left)
  expect(await settledCamera(page)).toEqual(panned)
})

/**
 * The windows the field comes back in, and the space it draws there. The key above the field
 * gains the words its layout brings as the field comes back, and with them a row at each of
 * these: the camera comes up to the limit of the field it draws in, not of the taller one it
 * stood in before those words came.
 */
const SHOWN_AGAIN = [
  { width: 1500, read: undefined, space: 'the broad space' },
  { width: 1280, read: undefined, space: 'the broad space' },
  { width: 1500, read: blockLiveSpace().read, space: 'the space with work going on' },
]

for (const { width, read, space } of SHOWN_AGAIN)
  test(`a camera held past the limit comes up to it when the field is shown again at ${width}px, ${space}`, async ({
    page,
  }) => {
    await openBroadField(page, 1100, 900, read)
    await wholeZoom(page)
    await page.getByRole('radio', { name: 'Kanban', exact: true }).click()
    await expect(page.locator('.graph-canvas')).toHaveCount(0)
    // The window grows while the field is away, so the camera it held is now too far out.
    await page.setViewportSize({ width, height: 900 })
    await page.getByRole('radio', { name: 'Graph', exact: true }).click()
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    const shown = await settledZoom(page)
    expect(shown).toBe(await wholeZoom(page))
  })
