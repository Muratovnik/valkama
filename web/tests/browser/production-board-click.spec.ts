/**
 * However a drag ends, the next click on a tile opens its card, and the release itself
 * opens nothing.
 *
 * The drop library sets a flag at the start of a drag to swallow the click a release ends
 * with, and only that click or a later reading of another tile clears it. A release here
 * ends with no click at all, so the flag stood until the person's next click, on any tile,
 * and swallowed that. These presses come from a real pointer, in the built application,
 * and the click follows the release as closely as a hand can: as soon as the tile it aims at
 * stands still.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { centre, openBoard, serve } from './boardPage.ts'
import { frames } from './frames.ts'
import { test } from './test.ts'

const REFUSAL = 'work item is at revision 2, not 1'
const HELD = 'MAIN-402'
const OTHER = 'MAIN-403'

const tile = (where: Locator, reference: string) =>
  where.locator(`li[data-reference="${reference}"]`)

/** Press on the tile and carry it far enough to be a drag; where the press went down. */
async function pickUp(page: Page, where: Locator) {
  const { x, y } = await centre(tile(where, HELD))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y + 8, { steps: 4 })
  await expect(page.locator('body > .sortable-fallback[data-drag-ghost]')).toBeAttached()
  return { x, y }
}

/** The library's beat has read the pointer over another stack: the tile stands there. */
const standsIn = (where: Locator, state: string) =>
  expect(where.locator(`ul[data-state="${state}"] > li[data-reference="${HELD}"]`)).toBeAttached()

/** Every way a drag can end, each with the pointer where a hand would leave it. */
const ENDINGS: Record<string, (page: Page, where: Locator) => Promise<void>> = {
  'in another column, read by the board': async (page, where) => {
    await pickUp(page, where)
    const to = await centre(where.locator('ul[data-state="dev"]'))
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await standsIn(where, 'dev')
    await page.mouse.up()
  },
  'in another column, before the board read it': async (page, where) => {
    await pickUp(page, where)
    const to = await centre(where.locator('ul[data-state="dev"]'))
    await page.mouse.move(to.x, to.y)
    await page.mouse.up()
  },
  'lower in its own column, which places nothing': async (page, where) => {
    const above = () =>
      tile(where, HELD).evaluate(
        (held) => (held.previousElementSibling as HTMLElement | null)?.dataset.reference ?? null,
      )
    const before = await above()
    await pickUp(page, where)
    const box = await tile(where, 'MAIN-404').boundingBox()
    if (!box) throw new Error('nothing to drop beside')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 4, { steps: 12 })
    await frames(page.locator(':root'))
    if ((await above()) !== before) throw new Error('a drag within its own column placed the tile')
    await page.mouse.up()
  },
  'back where it was picked up': async (page, where) => {
    const { x, y } = await pickUp(page, where)
    await page.mouse.move(x, y, { steps: 2 })
    await page.mouse.up()
  },
  'over nothing that takes it': async (page, where) => {
    await pickUp(page, where)
    await page.mouse.move(5, 5, { steps: 8 })
    await page.mouse.up()
  },
  'after Escape has already cancelled a drag across columns': async (page, where) => {
    await pickUp(page, where)
    const to = await centre(where.locator('ul[data-state="dev"]'))
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await standsIn(where, 'dev')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-drag-ghost]')).toHaveCount(0)
    await standsIn(where, 'backlog')
    await expect(tile(where, HELD).locator('.tile-open')).toBeFocused()
    await page.mouse.up()
    await standsIn(where, 'backlog')
  },
}

/**
 * Where a hand aims at a tile: where it stands once the board has stopped. A tile below one
 * the library read away from its stack glides up into the room it left for 150 ms after the
 * release, and a press aimed at it mid-glide came down on the stack between two tiles; a
 * neighbour gliding down past a tile that came in above it lay over that tile, and the
 * press opened the neighbour.
 */
async function aimAt(target: Locator) {
  await expect.poll(() => target.evaluate(standsClear)).toBe(true)
  return centre(target)
}

/**
 * Whether `node` held its place over the next two frames, nothing on the board is still
 * gliding, and the middle of `node` is `node` itself rather than something lying over it.
 */
function standsClear(node: Element) {
  const top = node.getBoundingClientRect().top
  return new Promise<boolean>((done) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const box = node.getBoundingClientRect()
        const board = node.closest('.work-item-board') ?? document.body
        const gliding = board
          .getAnimations({ subtree: true })
          .some((animation) => animation.playState === 'running')
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        done(box.top === top && !gliding && hit !== null && node.contains(hit))
      }),
    )
  })
}

/** One press and release on the tile's title, with no move in between and no wait after it stops. */
async function clickOnce(page: Page, reference: string) {
  const { x, y } = await aimAt(page.locator(`[data-reference="${reference}"] .tile-open`))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.up()
}

/** The work item whose card the address names, if any. */
const openedCard = (page: Page) =>
  planningWorkItemRef(parsePlatformRoute(page.url()).entity)?.reference

/** The card that opened is `reference`'s, not a neighbour's a stray press landed on. */
async function expectCard(page: Page, reference: string) {
  await expect(page.locator('.drawer')).toBeVisible()
  await expect.poll(() => openedCard(page)).toBe(reference)
}

for (const shape of [
  { name: 'on the flat board', state: {} as Record<string, string> },
  { name: 'by goal', state: undefined },
]) {
  const whereOf = (page: Page) =>
    shape.state ? page.locator('.work-item-board') : page.locator('.board-lane').first()

  async function board(page: Page, refuse: { message: string | null } = { message: null }) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await installBackend(page)
    const writes = await serve(page, refuse)
    await openBoard(page, shape.state)
    return writes
  }

  for (const [ending, end] of Object.entries(ENDINGS))
    for (const next of [HELD, OTHER])
      test(`${shape.name}: let go ${ending}, one click opens ${next === HELD ? 'that tile' : 'another'}`, async ({
        page,
      }) => {
        await board(page)
        const where = whereOf(page)
        await end(page, where)
        await expect(page.locator('body > .sortable-fallback')).toHaveCount(0)
        // The release opened nothing.
        await expect(page.locator('.drawer')).toHaveCount(0)
        await clickOnce(page, next)
        await expectCard(page, next)
      })

  for (const next of [HELD, OTHER])
    test(`${shape.name}: a move the server refused, one click opens ${next === HELD ? 'that tile' : 'another'}`, async ({
      page,
    }) => {
      const writes = await board(page, { message: REFUSAL })
      const where = whereOf(page)
      await ENDINGS['in another column, read by the board'](page, where)
      await expect.poll(() => writes.length).toBe(1)
      await expect(page.locator('.notice')).toContainText('The service refused this action')
      await expect(page.locator('.drawer')).toHaveCount(0)
      await clickOnce(page, next)
      await expectCard(page, next)
    })

  test(`${shape.name}: a browser that does send the release’s click opens nothing with it`, async ({
    page,
  }) => {
    const writes = await board(page)
    const where = whereOf(page)
    // Chromium sends none, because the element the press went down on has moved; the
    // standard leaves that open. So the click is sent here, in the release's own task, on
    // a tile that stayed in its stack: one that went to another is drawn anew, and no
    // release's click can land on an element the press did not go down on.
    await page.evaluate((held) => {
      document.addEventListener(
        'mouseup',
        () => document.querySelector<HTMLElement>(`[data-reference="${held}"] .tile-open`)?.click(),
        { once: true },
      )
    }, HELD)
    await ENDINGS['lower in its own column, which places nothing'](page, where)
    // A card that was going to open has started to by the time two frames are drawn.
    await frames(page.locator(':root'))
    await expect(page.locator('.drawer')).toHaveCount(0)
    expect(writes).toHaveLength(0)
  })

  // The browser hears a press ahead of a task the page has queued: on a busy board the task
  // queued at a release ran 30–47 ms later, behind an Enter pressed at 26 ms. A task queued
  // here, as the release begins, runs ahead of the board's, so its press (the key or the
  // pointer going down, then the click it makes) comes at that point every time.
  for (const press of ['key', 'pointer'] as const)
    test(`${shape.name}: a ${press} pressed before the release’s task is done still opens a tile`, async ({
      page,
    }) => {
      await board(page)
      const where = whereOf(page)
      await page.evaluate(
        ({ other, press }) => {
          const down = () => {
            const open = document.querySelector<HTMLElement>(
              `[data-reference="${other}"] .tile-open`,
            )
            if (!open) return
            if (press === 'key') {
              open.focus()
              open.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            } else {
              const at = { bubbles: true, isPrimary: true, pointerType: 'mouse' }
              open.dispatchEvent(new PointerEvent('pointerdown', at))
              open.dispatchEvent(new PointerEvent('pointerup', at))
            }
            open.click()
          }
          window.addEventListener('pointerup', () => setTimeout(down), {
            capture: true,
            once: true,
          })
        },
        { other: OTHER, press },
      )
      await ENDINGS['back where it was picked up'](page, where)
      await expect(page.locator('.drawer')).toBeVisible()
      await expect.poll(() => openedCard(page)).toBe(OTHER)
    })

  test(`${shape.name}: a press with a hand’s shake in it is a click, not a drag`, async ({
    page,
  }) => {
    await board(page)
    const { x, y } = await centre(page.locator(`[data-reference="${HELD}"] .tile-open`))
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 2, y + 1)
    await page.mouse.up()
    await expect(page.locator('.drawer')).toBeVisible()
    await expect.poll(() => openedCard(page)).toBe(HELD)
  })

  test(`${shape.name}: after a drag the keyboard still walks to and opens a tile`, async ({
    page,
  }) => {
    const writes = await board(page)
    const where = whereOf(page)
    await ENDINGS['back where it was picked up'](page, where)
    const open = tile(where, OTHER).locator('.tile-open')
    await open.focus()
    await page.keyboard.press('ArrowUp')
    await expect(tile(where, HELD).locator('.tile-open')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(open).toBeFocused()
    await page.keyboard.press('Enter')
    await expectCard(page, OTHER)
    expect(writes).toHaveLength(0)
  })
}
