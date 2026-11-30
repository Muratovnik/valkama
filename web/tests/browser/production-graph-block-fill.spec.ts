/**
 * Zoomed out past an eighth, where a block's reference, the ring and the sign's disc are all
 * too small to tell work going on from a hold, the block's fill tells it, as the built app
 * draws it (`GraphNodeBlock`): a block worked on is filled in the hue of work under way
 * whatever its state, and a held one with no work going on goes muted, between that hue and
 * the card's ground. Nearer in, the fill says nothing and the state's colour stands.
 *
 * Served the broad synthetic space with two cards worked on, one of them held by nobody, and
 * the space's own held items, none of them worked on.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { fitWhole, openBroadField, settledZoom, zoomOutUnder } from './graphFieldCamera.ts'
import { blockLiveSpace } from './served/graphs.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
const WORKED = [space.linked.work_item_id, space.unlinked.work_item_id]
/** Out past this zoom a block's fill tells work going on from a hold. */
const FILL_ZOOM = 0.125

/**
 * The space with one of the two worked on held by nobody, so its state's colour is not the hue
 * of work under way: its fill far out is that hue all the same.
 */
const UNHELD = {
  ...space.read,
  work_items: space.read.work_items.map((item) =>
    item.work_item_id === space.unlinked.work_item_id ? { ...item, claim_ref: '' } : item,
  ),
}

/** The items of the space a session holds with no work going on, as the fixture serves them. */
const HELD = space.read.work_items
  .filter((item) => item.claim_ref && item.open && !WORKED.includes(item.work_item_id))
  .map((item) => item.work_item_id)

/**
 * Every block on the field that says what its fill tells (`data-fill`), with the channels
 * of its fill laid over its card's ground, and those of the hue of work under way laid there.
 */
const fillsOf = (page: Page) =>
  page.locator('.graph-flow').evaluate((field) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const pen = canvas.getContext('2d', { willReadFrequently: true })
    const over = (ground: string, paint: string) => {
      if (!pen) return [0, 0, 0]
      pen.clearRect(0, 0, 1, 1)
      pen.fillStyle = ground
      pen.fillRect(0, 0, 1, 1)
      pen.fillStyle = paint
      pen.fillRect(0, 0, 1, 1)
      return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }
    const probe = document.createElement('i')
    probe.style.color = 'var(--color-info)'
    field.append(probe)
    const hue = getComputedStyle(probe).color
    probe.remove()
    const cards = [
      ...field.querySelectorAll<HTMLElement>(
        '[data-walk-target]:not([data-walk-target^="frame:"])',
      ),
    ]
    return {
      drawn: cards.map((card) => card.dataset.walkTarget ?? ''),
      fills: cards.flatMap((card) => {
        const dot = card.querySelector<HTMLElement>('[data-fill]')
        if (!dot) return []
        const ground = getComputedStyle(card).backgroundColor
        return [
          {
            id: card.dataset.walkTarget ?? '',
            fill: dot.dataset.fill ?? '',
            ground: over(ground, 'rgba(0, 0, 0, 0)'),
            hue: over(ground, hue),
            paint: over(ground, getComputedStyle(dot).backgroundColor),
          },
        ]
      }),
    }
  })

/** Each channel of `paint` lies between the ground's and the hue's, and not on the hue's. */
const mutedBetween = ({
  ground,
  hue,
  paint,
}: {
  ground: number[]
  hue: number[]
  paint: number[]
}) =>
  paint.every(
    (channel, index) =>
      channel >= Math.min(ground[index] ?? 0, hue[index] ?? 0) - 1 &&
      channel <= Math.max(ground[index] ?? 0, hue[index] ?? 0) + 1,
  ) && paint.some((channel, index) => Math.abs(channel - (hue[index] ?? 0)) > 8)

test('out past an eighth a block worked on is filled in the hue of work under way, and a held one muted', async ({
  page,
}) => {
  // A window small enough that the space's whole view stands out past an eighth.
  await openBroadField(page, 900, 600, UNHELD)
  expect(HELD.length).toBeGreaterThan(0)
  const nearer = await zoomOutUnder(page, 0.2)
  expect(nearer).toBeGreaterThanOrEqual(FILL_ZOOM)
  // Nearer in the fill says nothing: the state's colour stands, and the reference reads on it.
  const near = await fillsOf(page)
  expect(near.fills).toEqual([])

  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(FILL_ZOOM)
  const { drawn, fills } = await fillsOf(page)
  const heldDrawn = HELD.filter((id) => drawn.includes(id))
  expect(heldDrawn.length).toBeGreaterThan(0)
  const said = (fill: string) =>
    fills
      .filter((each) => each.fill === fill)
      .map((each) => each.id)
      .toSorted()
  expect(said('working')).toEqual(WORKED.toSorted())
  expect(said('held')).toEqual(heldDrawn.toSorted())
  expect(fills).toHaveLength(WORKED.length + heldDrawn.length)
  for (const each of fills.filter(({ fill }) => fill === 'working')) {
    expect(each.paint).toEqual(each.hue)
  }
  for (const each of fills.filter(({ fill }) => fill === 'held')) {
    expect(
      mutedBetween(each),
      `${each.id}: ${each.paint} between ${each.ground} and ${each.hue}`,
    ).toBe(true)
  }
})
