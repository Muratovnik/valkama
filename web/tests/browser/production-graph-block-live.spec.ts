/**
 * A task an agent is working on now is marked at every zoom, as the built app draws it
 * (`GraphNodeCard`, `GraphNodeBlock`): close up its card is ringed in the hue of work under
 * way beside its sign and word, and zoomed out past reading its block keeps the ring and
 * carries the sign on a disc centred on its bottom edge at its end. Each keeps one size on
 * the screen, within an eighth of a halving either way, as far out as the air the layout
 * leaves round a card holds it: the ring while it stays 6 units past the card, the disc down
 * to about a third. Farther out they shrink with the block, and the marks of two neighbours
 * never meet, nor the ink of a frame's header. Nothing of them moves, under a preference for
 * reduced motion too, and a forced palette keeps both drawn.
 *
 * Served the broad synthetic space with two cards of one open frame worked on: one with its
 * links, one with every link of it taken away. No other item has live work. The neighbours'
 * case is served the same space with every open task worked on.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { fitWhole, settledZoom, zoomOutButton } from './graphFieldCamera.ts'
import { allWorkingSpace, blockLiveSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
const WORKED = [space.linked.work_item_id, space.unlinked.work_item_id]

/** The ring's reach past the card on the screen, its 2px gap and 2px width, and the disc's size. */
const RING_REACH = 4
const DISC = 18
/**
 * The most each keeps to in the field's units, farther out than it can keep its size: the
 * ring 6 past the card, under the 8 between a frame header's ink and the card under it, and
 * the disc 56 across, its lower half 28 into the 36 units to the next card and short of the
 * 6 of that card's ring.
 */
const RING_UNITS = 6
const DISC_UNITS = 56
/** Down to this zoom both keep their size on the screen: the disc reaches its most there. */
const HELD_DOWN_TO = DISC / DISC_UNITS
/** How far the size on the screen may stray: the zoom is followed in quarters of a halving. */
const STRAY = 2 ** (1 / 8)
/** Room for a rectangle's edges landing on fractions of a pixel. */
const EDGE = 0.5
/** The least gap the layout leaves between two cards, one over the other or side by side. */
const LEAST_GAP = 36

async function serve(page: Page, read: object = space.read) {
  await page.setViewportSize({ width: 1500, height: 900 })
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, read)),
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
  /** The disc's centre stands on the block's bottom edge, and its end edge on the block's end. */
  discOnEdge: boolean
  /** Animations on the ring and the sign. */
  moving: number
  /** How far the ring reaches past the card on the screen, each side; null with no ring. */
  reach: number | null
  /** The sign the card draws, as `data-live` says it. */
  sign: string | null
  /**
   * How wide the ring's stroke is drawn on the screen: its width in the field's units, as a
   * border or as an inset shadow's spread, scaled by the zoom; null with no ring.
   */
  stroke: number | null
  /** The width the card writes for its ring's stroke, in the field's units; null with no ring. */
  strokeWritten: number | null
}

/** The live marks of the card of `id`, read by their hooks. */
const markOf = (page: Page, id: string): Promise<Mark> =>
  page.locator(`[data-walk-target="${id}"]`).evaluate((card, edge) => {
    const box = card.getBoundingClientRect()
    const ring = card.querySelector<HTMLElement>('[data-live-ring]')
    const held = card.querySelector<HTMLElement>('[data-live]')
    const block = card.querySelector('.flow-node-overview') !== null
    const disc = block && held ? held.getBoundingClientRect() : null
    const ringBox = ring?.getBoundingClientRect()
    // The stroke's width in the field's units as the browser keeps it: a border's width, or
    // the spread of an inset shadow (its fourth length).
    const drawnUnits = (style: CSSStyleDeclaration) => {
      const spread = style.boxShadow.includes('inset')
        ? Number.parseFloat([...style.boxShadow.matchAll(/(-?[\d.]+)px/gu)][3]?.[1] ?? '0')
        : 0
      return Number.parseFloat(style.borderTopWidth) + spread
    }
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
      stroke:
        ring && ringBox
          ? drawnUnits(getComputedStyle(ring)) * (ringBox.width / ring.offsetWidth)
          : null,
      strokeWritten: ring
        ? Number.parseFloat(getComputedStyle(card).getPropertyValue('--live-ring-width'))
        : null,
      sign: held?.dataset.live ?? null,
      disc: disc ? { height: disc.height, width: disc.width } : null,
      discOnEdge:
        disc !== null &&
        Math.abs((disc.top + disc.bottom) / 2 - box.bottom) <= edge &&
        Math.abs(disc.right - box.right) <= 1 &&
        disc.left >= box.left,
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
  }, EDGE)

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

/** The ring's reach on the screen at `zoom`: its 4px, or its most in units where that is less. */
const ringAt = (zoom: number) => Math.min(RING_REACH, RING_UNITS * zoom)

/** The ring's stroke on the screen at `zoom`: half its reach, 2px, or 3 units where that is less. */
const strokeAt = (zoom: number) => ringAt(zoom) / 2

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
    expect(within(mark.reach, ringAt(near))).toEqual([true, true])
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
    expect(within(mark.reach, ringAt(far))).toEqual([true, true])
    expect(within(mark.disc?.width, DISC)).toEqual([true, true])
    expect(mark.discOnEdge).toBe(true)
    expect(mark.discMeets).toBe(0)
  }
  expect(await marked(page)).toEqual({ rings: 2, signs: 2 })
})

test("the ring's stroke is drawn as wide as the card writes it, where that is a fraction of the field's unit", async ({
  page,
}) => {
  await serve(page)
  // Zooms where the stroke's 2px come to 2.4 and 2.8 of the field's units, between whole ones.
  const samples: { mark: Mark; zoom: number }[] = []
  for (const ceiling of [0.9, 0.8]) {
    const zoom = await zoomOutUnder(page, ceiling)
    for (const mark of await marksOf(page)) samples.push({ mark, zoom })
  }
  expect(samples).toHaveLength(4)
  expect(samples.some(({ mark }) => !Number.isInteger(mark.strokeWritten))).toBe(true)
  for (const { mark, zoom } of samples) {
    // Only the zoom's quarter steps stray it: a stroke cut down to whole units drew 1.4 of 2px.
    expect(mark.stroke ?? 0).toBeGreaterThanOrEqual(strokeAt(zoom) / STRAY - 0.01)
    expect(mark.stroke ?? Infinity).toBeLessThanOrEqual(strokeAt(zoom) * STRAY + 0.01)
  }
})

test('far out the sign keeps its size down to about a third of the zoom, then keeps to its room', async ({
  page,
}) => {
  await serve(page)
  const first = await zoomOutUnder(page, 0.5)
  const atFirst = await marksOf(page)
  const second = await zoomOutUnder(page, 0.4)
  expect(second).toBeGreaterThanOrEqual(HELD_DOWN_TO)
  expect(first / second).toBeGreaterThan(1.15)
  const discs = [...atFirst, ...(await marksOf(page))]
  expect(discs).toHaveLength(4)
  for (const mark of discs) expect(within(mark.disc?.width, DISC)).toEqual([true, true])

  // The whole view of a space this large stands farther out: there a disc held at 18px
  // would reach past the 36 units between two cards.
  await fitWhole(page)
  const whole = await settledZoom(page)
  expect(DISC / 2).toBeGreaterThan(LEAST_GAP * whole)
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

/** A box in the field's units. */
interface Units {
  bottom: number
  left: number
  right: number
  top: number
}

/** How far apart two boxes stand: the widest of their gaps, below 0 where they overlap. */
const apart = (one: Units, other: Units) =>
  Math.max(
    other.left - one.right,
    one.left - other.right,
    other.top - one.bottom,
    one.top - other.bottom,
  )

/** They share some of their width: one stands over the other. */
const overOne = (one: Units, other: Units) =>
  Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1

/**
 * Every ringed card on the field, its box and the box its marks take, the ring's and the
 * sign's, and every frame header with where its ink ends, above its padding: all in the
 * field's units at `zoom`, so the screen's rounding at a far zoom does not hide a meeting.
 */
const liveField = (page: Page, zoom: number) =>
  page.locator('.graph-flow').evaluate((field, at) => {
    const units = (element: Element): Units => {
      const box = element.getBoundingClientRect()
      return {
        bottom: box.bottom / at,
        left: box.left / at,
        right: box.right / at,
        top: box.top / at,
      }
    }
    const cards = [
      ...field.querySelectorAll('[data-walk-target]:not([data-walk-target^="frame:"])'),
    ].flatMap((card) => {
      const ring = card.querySelector('[data-live-ring]')
      if (!ring) return []
      const own = [ring, ...card.querySelectorAll('[data-live]')].map((mark) => units(mark))
      return [
        {
          card: units(card),
          marks: {
            bottom: Math.max(...own.map((box) => box.bottom)),
            left: Math.min(...own.map((box) => box.left)),
            right: Math.max(...own.map((box) => box.right)),
            top: Math.min(...own.map((box) => box.top)),
          },
        },
      ]
    })
    const heads = [...field.querySelectorAll('[data-frame] [data-frame-head]')].map((head) => {
      const box = units(head)
      return { ...box, ink: box.bottom - Number.parseFloat(getComputedStyle(head).paddingBottom) }
    })
    return { cards, heads }
  }, zoom)

/** The least room between two cards' marks, and between a card's marks and the header over it. */
async function leastRoom(page: Page, zoom: number) {
  const { cards, heads } = await liveField(page, zoom)
  const pairs = cards.flatMap((one, index) => cards.slice(index + 1).map((other) => [one, other]))
  const column = pairs.filter(([one, other]) => overOne(one.card, other.card))
  const under = cards.flatMap((card) =>
    heads
      .filter((head) => overOne(card.card, head) && Math.abs(card.card.top - head.bottom) < 1)
      .map((head) => card.marks.top - head.ink),
  )
  return {
    cards: cards.length,
    /** The least gap between two ringed cards one over the other, as the layout set them. */
    columnGap: Math.min(...column.map(([one, other]) => apart(one.card, other.card))),
    marks: Math.min(...pairs.map(([one, other]) => apart(one.marks, other.marks))),
    under: under.length,
    head: Math.min(...under),
  }
}

/**
 * The block zooms, from near to far: the first past reading, about where the disc reaches its
 * most, under a quarter, and the floor, the space's whole view, the farthest the camera goes.
 */
const BLOCK_ZOOMS: ((page: Page) => Promise<number>)[] = [
  (page) => zoomOutUnder(page, 0.5),
  (page) => zoomOutUnder(page, 0.29),
  (page) => zoomOutUnder(page, 0.25),
  async (page) => {
    await fitWhole(page)
    return settledZoom(page)
  },
]

test("two working neighbours' marks never meet, nor the ink of the header over them", async ({
  page,
}) => {
  await serve(page, allWorkingSpace())
  for (const stop of BLOCK_ZOOMS) {
    const zoom = await stop(page)
    const room = await leastRoom(page, zoom)
    expect(room.cards).toBeGreaterThan(1)
    // Two of them stand one over the other at the layout's least gap between two cards.
    expect(room.columnGap).toBeCloseTo(LEAST_GAP, 0)
    expect(room.under).toBeGreaterThan(0)
    // Each zoom says whether it holds, whatever an earlier one said.
    expect.soft(room.marks, `marks apart at ${zoom}`).toBeGreaterThan(0)
    expect.soft(room.head, `clear of the header at ${zoom}`).toBeGreaterThan(0)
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
          // The ring's stroke is an inset shadow, whose colour the browser writes first.
          ring: ring
            ? (/^(rgba?\([^)]*\))/u.exec(getComputedStyle(ring).boxShadow)?.[1] ?? '')
            : '',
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
