/**
 * A tile let go lands in the stack under the pointer, in a column and in a lane's
 * cell alike. While it is held it stays where it stands and the board marks what it
 * would land in: the whole column or cell, since the order of work, not the hand,
 * says where among its tiles it goes.
 *
 * The server is the board suite's double, which puts a moved tile last in its
 * new state. The board draws a stack in the queue's order, where a goal with no
 * task in the queue stands after the tasks: in a column the moved task is the last
 * task, and the goal still under Backlog stands after it.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { LONG_GOAL } from './boardFixtures.ts'
import {
  cell,
  confirmDrop,
  dropMark,
  lane,
  MOVE_CONFLICT,
  openBoard,
  placementNotice,
  serve,
  tiles,
} from './boardPage.ts'
import { test } from './test.ts'

/** A point in the upper or lower half of something on screen, measured as the hand sees it. */
async function point(what: Locator, half: 'lower' | 'upper') {
  const box = await what.boundingBox()
  if (!box) throw new Error('nothing to point at on screen')
  return { x: box.x + box.width / 2, y: box.y + box.height * (half === 'upper' ? 0.25 : 0.75) }
}

/** Pick a tile up, so the pointer's copy of it is drawn. */
async function pickUp(page: Page, what: Locator) {
  const { x, y } = await point(what, 'upper')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await expect(page.locator('body > .sortable-fallback[data-drag-ghost]')).toBeAttached()
}

/** Carry the held tile over something. */
async function pass(page: Page, what: Locator, half: 'lower' | 'upper' = 'upper') {
  const { x, y } = await point(what, half)
  await page.mouse.move(x, y)
}

/** Carry the held tile over a stack it can go to: that one is marked, and nothing has moved. */
async function passOver(page: Page, where: Locator, state: string) {
  await pass(page, cell(where, state))
  await expect(dropMark(page)).toHaveCount(1)
  await expect(dropMark(page)).toHaveAttribute('data-state', state)
}

/** Move straight to something and let go. */
async function letGo(page: Page, what: Locator, half: 'lower' | 'upper') {
  await pass(page, what, half)
  await page.mouse.up()
}

async function board(page: Page, state?: Record<string, string>) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const refuse = { message: null as string | null }
  const writes = await serve(page, refuse)
  await openBoard(page, state)
  return { refuse, writes }
}

const TRANSITION = '/api/planning/work-item/transition'

/** Backlog once MAIN-405 is moved there, in a column: the tasks as listed, then the goal. */
const BACKLOG_AFTER = ['MAIN-402', 'MAIN-403', 'MAIN-404', 'MAIN-430', 'MAIN-405', 'MAIN-410']

for (const shape of [
  {
    name: 'a column',
    state: {},
    where: (page: Page) => page.locator('.work-item-board'),
    backlog: BACKLOG_AFTER,
  },
  {
    name: 'a lane’s cell',
    state: undefined,
    where: (page: Page) => lane(page, LONG_GOAL),
    backlog: ['MAIN-402', 'MAIN-403', 'MAIN-404', 'MAIN-405'],
  },
]) {
  test.describe(`let go over ${shape.name}`, () => {
    test('a tile lands there after only passing another', async ({ page }) => {
      const { writes } = await board(page, shape.state)
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)

      await pickUp(page, tile('MAIN-402'))
      await passOver(page, where, 'dev')
      await expect(cell(where, 'dev').locator('li[data-reference="MAIN-402"]')).toHaveCount(0)
      await letGo(page, cell(where, 'done'), 'upper')
      await confirmDrop(page, writes)

      await expect.poll(() => writes.length).toBe(1)
      expect(writes[0].path).toBe(TRANSITION)
      expect(writes[0].body).toEqual(
        expect.objectContaining({ id: 'MAIN-402', state: 'done', expected_revision: 1 }),
      )
      expect(writes[0].body).not.toHaveProperty('rank')
    })

    test('a tile let go among another stack’s tiles takes that state alone, and stands last of its tasks', async ({
      page,
    }) => {
      const { writes } = await board(page, shape.state)
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)

      await pickUp(page, tile('MAIN-405'))
      await passOver(page, where, 'done')
      await letGo(page, tile('MAIN-403'), 'upper')
      await expect.poll(() => writes.length).toBe(1)
      expect(writes[0].path).toBe(TRANSITION)
      expect(writes[0].body).toEqual(expect.objectContaining({ id: 'MAIN-405', state: 'backlog' }))
      expect(writes[0].body).not.toHaveProperty('rank')
      await expect.poll(() => tiles(cell(where, 'backlog'))).toEqual(shape.backlog)
    })

    test('a tile lands there straight from its place', async ({ page }) => {
      const { writes } = await board(page, shape.state)
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)

      await pickUp(page, tile('MAIN-402'))
      await letGo(page, tile('MAIN-405'), 'lower')
      await expect.poll(() => writes.length).toBe(1)
      expect(writes[0].path).toBe(TRANSITION)
      expect(writes[0].body).toEqual(expect.objectContaining({ id: 'MAIN-402', state: 'dev' }))
      expect(writes[0].body).not.toHaveProperty('rank')
      await expect.poll(() => tiles(cell(where, 'dev'))).toContain('MAIN-402')
    })

    test('a tile carried away and back to the place it left moves nothing', async ({ page }) => {
      const { writes } = await board(page, shape.state)
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)
      const backlog = await tiles(cell(where, 'backlog'))

      await pickUp(page, tile('MAIN-402'))
      await passOver(page, where, 'dev')
      await letGo(page, tile('MAIN-403'), 'upper')
      await expect(page.locator('.work-item-board')).not.toHaveClass(/dragging/u)
      await expect(placementNotice(page)).toBeEmpty()
      expect(writes).toHaveLength(0)
      expect(await tiles(cell(where, 'backlog'))).toEqual(backlog)
    })

    test('a tile carried away and back to another place of its own stack moves nothing', async ({
      page,
    }) => {
      const { writes } = await board(page, shape.state)
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)
      const backlog = await tiles(cell(where, 'backlog'))

      await pickUp(page, tile('MAIN-402'))
      await passOver(page, where, 'dev')
      await letGo(page, tile('MAIN-404'), 'upper')
      await expect(page.locator('.work-item-board')).not.toHaveClass(/dragging/u)
      await expect(placementNotice(page)).toBeEmpty()
      expect(writes).toHaveLength(0)
      expect(await tiles(cell(where, 'backlog'))).toEqual(backlog)
    })

    test('the stack a tile stands in is no place to go: nothing is marked or moved there', async ({
      page,
    }) => {
      const { writes } = await board(page, shape.state)
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)
      const backlog = await tiles(cell(where, 'backlog'))

      await pickUp(page, tile('MAIN-404'))
      await pass(page, tile('MAIN-403'), 'lower')
      await expect(dropMark(page)).toHaveCount(0)
      expect(await tiles(cell(where, 'backlog'))).toEqual(backlog)
      await letGo(page, tile('MAIN-402'), 'upper')
      await expect(page.locator('.work-item-board')).not.toHaveClass(/dragging/u)
      await expect(placementNotice(page)).toBeEmpty()
      expect(writes).toHaveLength(0)
    })

    test('a drop the server refuses leaves the tile where it was', async ({ page }) => {
      const { refuse, writes } = await board(page, shape.state)
      refuse.message = 'work item is at revision 2, not 1'
      const where = shape.where(page)
      const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)
      const backlog = await tiles(cell(where, 'backlog'))

      await pickUp(page, tile('MAIN-402'))
      await letGo(page, tile('MAIN-405'), 'upper')
      await expect.poll(() => writes.length).toBe(1)
      await expect(page.locator('.notice')).toContainText(MOVE_CONFLICT)
      await expect.poll(() => tiles(cell(where, 'backlog'))).toEqual(backlog)
    })
  })
}

test('a lane’s cell takes a tile down to the lane’s floor, below its own shorter stack', async ({
  page,
}) => {
  const { writes } = await board(page)
  const goal = lane(page, LONG_GOAL)
  const destination = cell(goal, 'dev')
  await pickUp(page, goal.locator('li[data-reference="MAIN-403"]'))
  const { floor, last, middle } = await destination.evaluate((stack) => {
    const { bottom, left, width } = stack.getBoundingClientRect()
    const under = stack.lastElementChild?.getBoundingClientRect().bottom
    return { floor: bottom, last: under, middle: left + width / 2 }
  })
  expect(last, 'the cell reaches below its last tile').toBeLessThan(floor - 6)
  await page.mouse.move(middle, floor - 6)
  await expect(dropMark(page)).toHaveAttribute('data-state', 'dev')
  await page.mouse.up()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0].body).toMatchObject({ id: 'MAIN-403', state: 'dev' })
  await expect.poll(() => tiles(destination)).toEqual(['MAIN-405', 'MAIN-403'])
})

test('a Done tile carried away and back asks for nothing and keeps its place', async ({ page }) => {
  const { writes } = await board(page, {})
  const where = page.locator('.work-item-board')
  const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)
  const done = await tiles(cell(where, 'done'))
  // The closed goal MAIN-420 is no tile, so the last of Done is MAIN-421.
  expect(done[2]).toBe('MAIN-421')

  await pickUp(page, tile('MAIN-421'))
  await passOver(page, where, 'dev')
  // The first place of Done is not this tile's, and Done has no order to change.
  await letGo(page, tile('MAIN-422'), 'upper')
  await expect(where).not.toHaveClass(/dragging/u)
  await expect(placementNotice(page)).toBeEmpty()
  expect(writes).toHaveLength(0)
  expect(await tiles(cell(where, 'done'))).toEqual(done)
})

async function expectCancelled(page: Page, where: Locator, writes: readonly unknown[]) {
  await expect(page.locator('.work-item-board')).not.toHaveClass(/dragging/u)
  await expect(page.locator('[data-drag-ghost]')).toHaveCount(0)
  await expect(dropMark(page)).toHaveCount(0)
  await expect(cell(where, 'backlog').locator('li[data-reference="MAIN-402"]')).toBeAttached()
  await expect(placementNotice(page)).toBeEmpty()
  expect(writes).toHaveLength(0)
}

test('a tile let go over another lane moves nothing even after passing a valid destination', async ({
  page,
}) => {
  const { writes } = await board(page)
  const goal = lane(page, LONG_GOAL)
  const tile = (reference: string) => goal.locator(`li[data-reference="${reference}"]`)
  const loose = page.locator('li[data-reference="MAIN-430"]')

  await pickUp(page, tile('MAIN-402'))
  await letGo(page, loose, 'upper')
  await expect(page.locator('.work-item-board')).not.toHaveClass(/dragging/u)
  await expect(placementNotice(page)).toBeEmpty()
  expect(writes).toHaveLength(0)

  await pickUp(page, tile('MAIN-402'))
  await passOver(page, goal, 'dev')
  await pass(page, loose)
  await expect(dropMark(page)).toHaveCount(0)
  await letGo(page, loose, 'upper')
  await expectCancelled(page, goal, writes)
})

const columnHead = (where: Locator, state: string) =>
  where.locator(`.work-item-column[data-state="${state}"] .column-head`)

test.describe('let go over a column’s head', () => {
  test('a tile lands in that column after only passing another, as its state alone', async ({
    page,
  }) => {
    const { writes } = await board(page, {})
    const where = page.locator('.work-item-board')
    const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)

    await pickUp(page, tile('MAIN-405'))
    await passOver(page, where, 'done')
    await letGo(page, columnHead(where, 'backlog'), 'upper')
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0].path).toBe(TRANSITION)
    expect(writes[0].body).toEqual(expect.objectContaining({ id: 'MAIN-405', state: 'backlog' }))
    expect(writes[0].body).not.toHaveProperty('rank')
    await expect.poll(() => tiles(cell(where, 'backlog'))).toEqual(BACKLOG_AFTER)
  })

  test('a column scrolled down still takes it, whatever is in sight', async ({ page }) => {
    const { writes } = await board(page, {})
    await page.setViewportSize({ width: 1440, height: 420 })
    const where = page.locator('.work-item-board')
    const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)
    const scrolled = await where
      .locator('.work-item-column[data-state="backlog"] .column-scroll')
      .evaluate((scroller) => {
        scroller.scrollTop = scroller.scrollHeight
        return scroller.scrollTop
      })
    expect(scrolled, 'the column has somewhere to scroll at this height').toBeGreaterThan(0)

    await tile('MAIN-405').scrollIntoViewIfNeeded()
    await pickUp(page, tile('MAIN-405'))
    await passOver(page, where, 'done')
    await letGo(page, columnHead(where, 'backlog'), 'upper')
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0].body).toEqual(expect.objectContaining({ id: 'MAIN-405', state: 'backlog' }))
    expect(writes[0].body).not.toHaveProperty('rank')
  })

  test('Done’s head closes the tile, with no place to name', async ({ page }) => {
    const { writes } = await board(page, {})
    const where = page.locator('.work-item-board')

    await pickUp(page, where.locator('li[data-reference="MAIN-402"]'))
    await passOver(page, where, 'dev')
    await letGo(page, columnHead(where, 'done'), 'upper')
    await confirmDrop(page, writes)
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0].path).toBe(TRANSITION)
    expect(writes[0].body).toEqual(
      expect.objectContaining({ id: 'MAIN-402', state: 'done', expected_revision: 1 }),
    )
    expect(writes[0].body).not.toHaveProperty('rank')
  })

  test('the head of the column it stands in moves it nowhere the board did not draw', async ({
    page,
  }) => {
    const { writes } = await board(page, {})
    const where = page.locator('.work-item-board')
    const backlog = await tiles(cell(where, 'backlog'))

    await pickUp(page, where.locator('li[data-reference="MAIN-403"]'))
    await letGo(page, columnHead(where, 'backlog'), 'upper')
    await expect(where).not.toHaveClass(/dragging/u)
    await expect(placementNotice(page)).toBeEmpty()
    expect(writes).toHaveLength(0)
    expect(await tiles(cell(where, 'backlog'))).toEqual(backlog)
  })

  test('the head above a board’s lanes answers nothing: every lane shares it', async ({ page }) => {
    const { writes } = await board(page)
    const goal = lane(page, LONG_GOAL)

    await pickUp(page, goal.locator('li[data-reference="MAIN-402"]'))
    await passOver(page, goal, 'dev')
    await expect(dropMark(page)).toBeVisible()
    await letGo(page, page.locator('.lanes-state').last(), 'upper')
    await expectCancelled(page, goal, writes)
  })
})

test('a release outside the board moves nothing', async ({ page }) => {
  const { writes } = await board(page, {})
  const where = page.locator('.work-item-board')
  const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)

  await pickUp(page, tile('MAIN-402'))
  await passOver(page, where, 'dev')
  await expect(dropMark(page)).toBeVisible()
  await letGo(page, page.locator('[data-workspace-tabs]'), 'upper')
  await expectCancelled(page, where, writes)
})

test('a press the browser takes back moves nothing', async ({ page }) => {
  const { writes } = await board(page, {})
  const where = page.locator('.work-item-board')
  const tile = (reference: string) => where.locator(`li[data-reference="${reference}"]`)

  await pickUp(page, tile('MAIN-402'))
  await passOver(page, where, 'dev')
  await expect(dropMark(page)).toBeVisible()
  const over = await point(cell(where, 'done'), 'upper')
  await page.mouse.move(over.x, over.y)
  // What a touch screen does when it takes the gesture for a scroll.
  await page.evaluate(
    ({ x, y }) =>
      document.dispatchEvent(new PointerEvent('pointercancel', { clientX: x, clientY: y })),
    over,
  )
  await page.mouse.up()
  await expectCancelled(page, where, writes)
})
