/**
 * A task an agent is working on now is marked at every zoom, as the built app draws it
 * (`GraphNodeCard`, `GraphNodeBlock`): close up its card is ringed in the hue of work under
 * way beside its sign and word, and zoomed out past reading its block keeps the ring and
 * carries the sign on a disc on its lower corner. The ring and the disc keep one size on the
 * screen down to about a quarter zoom, within an eighth of a halving either way; farther out
 * they shrink with the block and keep to its room, meeting no other card. Nothing of them
 * moves, under a preference for reduced motion too, and a forced palette keeps both drawn.
 *
 * Served the broad synthetic space with two cards of one open frame worked on: one with its
 * links, one with every link of it taken away. No other item has live work.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { fitWhole, settledZoom, zoomOutButton } from './graphFieldCamera.ts'
import { blockLiveSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
const WORKED = [space.linked.work_item_id, space.unlinked.work_item_id]

/** The ring's reach past the card on the screen, its 2px gap and 2px width, and the disc's size. */
const RING_REACH = 4
const DISC = 18
/** The most each keeps to in the field's units, farther out than it can keep its size. */
const RING_UNITS = 16
const DISC_UNITS = 64
/** Down to this zoom both keep their size on the screen: the disc reaches its most there. */
const HELD_DOWN_TO = DISC / DISC_UNITS
/** How far the size on the screen may stray: the zoom is followed in quarters of a halving. */
const STRAY = 2 ** (1 / 8)
/** Room for a rectangle's edges landing on fractions of a pixel. */
const EDGE = 0.5

async function serve(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 })
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, space.read)),
  )
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
}

/** Press «Zoom out» until the camera stands under `ceiling`. */
async function zoomOutUnder(page: Page, ceiling: number) {
  await expect
    .poll(
      async () => {
        if ((await settledZoom(page)) < ceiling) return true
        await zoomOutButton(page).click()
        return false
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  return settledZoom(page)
}

interface Mark {
  /** The card is drawn as a block. */
  block: boolean
  /** The card's box on the screen. */
  card: { height: number; width: number }
  /** The block's disc of the sign, its box on the screen; null on a card. */
  disc: { height: number; width: number } | null
  /** How many other cards and other discs the disc meets. */
  discMeets: number
  /** The disc's centre stands on the block's bottom edge, inside the block's width. */
  discOnEdge: boolean
  /** Animations on the ring and the sign. */
  moving: number
  /** How far the ring reaches past the card on the screen, each side; null with no ring. */
  reach: number | null
  /** The sign the card draws, as `data-live` says it. */
  sign: string | null
}

/** The live marks of the card of `id`, read by their hooks. */
const markOf = (page: Page, id: string): Promise<Mark> =>
  page.locator(`[data-walk-target="${id}"]`).evaluate((card) => {
    const box = card.getBoundingClientRect()
    const ring = card.querySelector('[data-live-ring]')
    const held = card.querySelector<HTMLElement>('[data-live]')
    const block = card.querySelector('.flow-node-overview') !== null
    const disc = block && held ? held.getBoundingClientRect() : null
    const ringBox = ring?.getBoundingClientRect()
    const animated = [ring, held, held?.querySelector('.session-sign')].flatMap((element) =>
      element ? element.getAnimations() : [],
    )
    // Every other card the field draws, and every other block's disc.
    const others = [
      ...document.querySelectorAll('[data-walk-target]:not([data-walk-target^="frame:"])'),
      ...document.querySelectorAll('.graph-flow [data-live]'),
    ].filter((other) => other !== card && other !== held)
    return {
      block,
      card: { height: box.height, width: box.width },
      reach: ringBox ? (ringBox.width - box.width) / 2 : null,
      sign: held?.dataset.live ?? null,
      disc: disc ? { height: disc.height, width: disc.width } : null,
      discOnEdge:
        disc !== null &&
        Math.abs((disc.top + disc.bottom) / 2 - box.bottom) <= 0.5 &&
        disc.left >= box.left &&
        disc.right <= box.right,
      discMeets: disc
        ? others.filter((other) => {
            const near = other.getBoundingClientRect()
            return (
              disc.left < near.right &&
              near.left < disc.right &&
              disc.top < near.bottom &&
              near.top < disc.bottom
            )
          }).length
        : -1,
      moving: animated.length,
    }
  })

const marksOf = (page: Page) => Promise.all(WORKED.map((id) => markOf(page, id)))

/** How many cards on the field carry a ring, and how many a sign of live work. */
const marked = (page: Page) =>
  page.locator('.graph-flow').evaluate((field) => ({
    rings: field.querySelectorAll('[data-live-ring]').length,
    signs: field.querySelectorAll('[data-live]').length,
  }))

const within = (value: number | null | undefined, size: number) => [
  (value ?? 0) >= size / STRAY - EDGE,
  (value ?? 0) <= size * STRAY + EDGE,
]

test('the fixture works on one card with links and one with none, and on nothing else', () => {
  const touching = (id: string) =>
    space.read.links.filter(
      (link) => link.kind !== 'parent' && (link.from === id || link.to === id),
    )
  expect(touching(space.linked.work_item_id).length).toBeGreaterThan(0)
  expect(touching(space.unlinked.work_item_id)).toEqual([])
  expect(Object.keys(space.read.live_work).toSorted()).toEqual(WORKED.toSorted())
})

test('a task being worked on is ringed and signed close up and far out, and no other is', async ({
  page,
}) => {
  await serve(page)
  const near = await settledZoom(page)
  expect(near).toBeGreaterThanOrEqual(0.5)
  const close = await marksOf(page)
  for (const mark of close) {
    expect(mark.block).toBe(false)
    expect(mark.sign).toBe('working')
    expect(within(mark.reach, RING_REACH)).toEqual([true, true])
  }
  // The two cards worked on are the only ones the field marks.
  expect(await marked(page)).toEqual({ rings: 2, signs: 2 })
  await expect(page.locator('.vue-flow__edge.graph-edge.live').first()).toBeAttached()

  const far = await zoomOutUnder(page, 0.5)
  expect(far).toBeGreaterThanOrEqual(HELD_DOWN_TO)
  // A mark that grew and shrank with the field would differ by this ratio between the two.
  expect(near / far).toBeGreaterThan(1.15)
  const out = await marksOf(page)
  for (const mark of out) {
    expect(mark.block).toBe(true)
    expect(mark.sign).toBe('working')
    expect(within(mark.reach, RING_REACH)).toEqual([true, true])
    expect(within(mark.disc?.width, DISC)).toEqual([true, true])
    expect(mark.discOnEdge).toBe(true)
    expect(mark.discMeets).toBe(0)
  }
  expect(await marked(page)).toEqual({ rings: 2, signs: 2 })
})

test('far out the sign keeps its size down to about a quarter zoom, then keeps to its room', async ({
  page,
}) => {
  await serve(page)
  const first = await zoomOutUnder(page, 0.5)
  const atFirst = await marksOf(page)
  const second = await zoomOutUnder(page, 0.32)
  expect(second).toBeGreaterThanOrEqual(HELD_DOWN_TO)
  expect(first / second).toBeGreaterThan(1.3)
  const discs = [...atFirst, ...(await marksOf(page))]
  expect(discs).toHaveLength(4)
  for (const mark of discs) expect(within(mark.disc?.width, DISC)).toEqual([true, true])

  // The whole view of a space this large stands farther out: there a disc held at 18px
  // would reach past the 36 units between two cards, and a ring at 4px past half of them.
  await fitWhole(page)
  const whole = await settledZoom(page)
  expect(whole).toBeLessThan(RING_REACH / RING_UNITS)
  expect(DISC / 2).toBeGreaterThan(36 * whole)
  for (const mark of await marksOf(page)) {
    expect(mark.sign).toBe('working')
    expect(mark.disc?.width ?? 0).toBeGreaterThan(0)
    expect(mark.disc?.width ?? Infinity).toBeLessThanOrEqual(DISC_UNITS * whole + EDGE)
    expect(mark.discOnEdge).toBe(true)
    expect(mark.discMeets).toBe(0)
    expect(mark.reach ?? 0).toBeGreaterThan(0)
    expect(mark.reach ?? Infinity).toBeLessThanOrEqual(RING_UNITS * whole + EDGE)
  }
})

test('nothing of the marks moves, and under reduced motion nothing on the field does', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await serve(page)
  const running = () =>
    page.locator('.graph-flow').evaluate((field) => field.getAnimations({ subtree: true }).length)
  for (const mark of await marksOf(page)) {
    expect(mark.sign).toBe('working')
    expect(mark.reach).not.toBeNull()
    expect(mark.moving).toBe(0)
  }
  expect(await running()).toBe(0)
  await zoomOutUnder(page, 0.5)
  for (const mark of await marksOf(page)) {
    expect(mark.sign).toBe('working')
    expect(mark.disc).not.toBeNull()
    expect(mark.reach).not.toBeNull()
    expect(mark.moving).toBe(0)
  }
  expect(await running()).toBe(0)
})

test('in a forced palette the ring takes the colour kept for what is picked out, and the sign stays drawn', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await serve(page)
  await zoomOutUnder(page, 0.5)
  const paint = await page.evaluate((ids) => {
    const probe = document.createElement('i')
    probe.style.color = 'Highlight'
    document.body.append(probe)
    const highlight = getComputedStyle(probe).color
    probe.remove()
    return {
      ground: getComputedStyle(document.body).backgroundColor,
      highlight,
      marks: ids.map((id) => {
        const card = document.querySelector(`[data-walk-target="${id}"]`)
        const ring = card?.querySelector('[data-live-ring]')
        const sign = card?.querySelector('[data-live] .session-sign')
        return {
          edge: card ? getComputedStyle(card).borderTopColor : '',
          ring: ring ? getComputedStyle(ring).borderTopColor : '',
          sign: sign ? getComputedStyle(sign).color : '',
        }
      }),
    }
  }, WORKED)
  expect(paint.marks).toHaveLength(2)
  for (const mark of paint.marks) {
    expect(mark.ring).toBe(paint.highlight)
    expect(mark.ring).not.toBe(mark.edge)
    expect(mark.sign).not.toBe('')
    expect(mark.sign).not.toBe('rgba(0, 0, 0, 0)')
    expect(mark.sign).not.toBe(paint.ground)
  }
})
