/**
 * Zoomed out past an eighth, where a block's reference, the ring and the sign's disc are all
 * too small to tell work going on from a hold, the block's fill tells it, as the built app
 * draws it (`GraphNodeBlock`): a block worked on is filled in the hue of work under way
 * whatever its state, and a held one with no work going on goes muted, between that hue and
 * the card's ground, its reference in the text's light ink. Nearer in, the fill says nothing
 * and the state's colour stands. The key, opened from the bar, names the muted fill
 * only while a block draws it. A forced palette
 * fills a block worked on in the colour it keeps for what is picked out.
 *
 * Served the broad synthetic space with two cards worked on, one of them held by nobody, and
 * the space's own held items, none of them worked on.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { fitWhole, openBroadField, settledZoom, zoomOutUnder } from './graphFieldCamera.ts'
import { closeKey, openKey } from './graphKey.ts'
import { blockLiveSpace } from './served/graphs.ts'
import { test } from './test.ts'

const space = blockLiveSpace()
const WORKED = [space.linked.work_item_id, space.unlinked.work_item_id]
/** Out past this zoom a block's fill tells work going on from a hold. */
const FILL_ZOOM = 0.125
/** What the key says of the muted fill. */
const HELD_FILL = 'held, no work going on'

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
 * Every block on the field that says what its fill tells (`data-fill`): the channels of its
 * fill as drawn over its card's ground, its own opacity taken in, those of the hue of work
 * under way laid there, and its reference's ink beside the text's.
 */
const fillsOf = (page: Page) =>
  page.locator('.graph-flow').evaluate((field) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const pen = canvas.getContext('2d', { willReadFrequently: true })
    const over = (ground: string, paint: string, alpha = 1) => {
      if (!pen) return [0, 0, 0]
      pen.clearRect(0, 0, 1, 1)
      pen.globalAlpha = 1
      pen.fillStyle = ground
      pen.fillRect(0, 0, 1, 1)
      pen.globalAlpha = alpha
      pen.fillStyle = paint
      pen.fillRect(0, 0, 1, 1)
      return Array.from(pen.getImageData(0, 0, 1, 1).data.slice(0, 3))
    }
    const probe = document.createElement('i')
    probe.style.color = 'var(--color-info)'
    probe.style.backgroundColor = 'var(--color-text)'
    field.append(probe)
    const hue = getComputedStyle(probe).color
    const text = getComputedStyle(probe).backgroundColor
    probe.remove()
    const cards = [
      ...field.querySelectorAll<HTMLElement>(
        '[data-walk-target]:not([data-walk-target^="frame:"])',
      ),
    ]
    return {
      drawn: cards.map((card) => card.dataset.walkTarget ?? ''),
      text,
      fills: cards.flatMap((card) => {
        const dot = card.querySelector<HTMLElement>('[data-fill]')
        if (!dot) return []
        const ground = getComputedStyle(card).backgroundColor
        const drawn = getComputedStyle(dot)
        const reference = card.querySelector('.flow-node-overview-reference')
        return [
          {
            id: card.dataset.walkTarget ?? '',
            fill: dot.dataset.fill ?? '',
            ground: over(ground, 'rgba(0, 0, 0, 0)'),
            hue: over(ground, hue),
            ink: reference ? getComputedStyle(reference).color : '',
            paint: over(ground, drawn.backgroundColor, Number(drawn.opacity)),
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
  // The key names the states the field draws, and no muted fill: no block draws one yet.
  const nearKey = await openKey(page)
  const states = await nearKey.locator('.graph-legend-state').allTextContents()
  expect(states.length).toBeGreaterThan(0)
  await expect(nearKey.getByText(HELD_FILL, { exact: true })).toHaveCount(0)
  await closeKey(page)

  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(FILL_ZOOM)
  const { drawn, fills, text } = await fillsOf(page)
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
    expect(each.ink).not.toBe(text)
  }
  for (const each of fills.filter(({ fill }) => fill === 'held')) {
    expect(
      mutedBetween(each),
      `${each.id}: ${each.paint.join(',')} between ${each.ground.join(',')} and ${each.hue.join(',')}`,
    ).toBe(true)
    expect(each.ink, each.id).toBe(text)
  }

  // The key names the muted fill now a block draws it, after the same states.
  const farKey = await openKey(page)
  await expect(farKey.getByText(HELD_FILL, { exact: true })).toBeVisible()
  await expect(farKey.locator('.graph-legend-state')).toHaveText(states)
})

test('where the camera cannot go out past an eighth, the key names no muted fill', async ({
  page,
}) => {
  // A phone's field goes no further out than its cards read, far nearer in than an eighth.
  await openBroadField(page, 390, 844, UNHELD)
  const farthest = await zoomOutUnder(page, 1)
  expect(farthest).toBeGreaterThanOrEqual(FILL_ZOOM)
  const key = await openKey(page)
  await expect(key.locator('.graph-legend-state').first()).toBeVisible()
  await expect(key.getByText(HELD_FILL, { exact: true })).toHaveCount(0)
})

test('in a forced palette a block worked on far out is filled in the colour kept for what is picked out', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await openBroadField(page, 900, 600, UNHELD)
  await fitWhole(page)
  expect(await settledZoom(page)).toBeLessThan(FILL_ZOOM)
  const painted = await page.locator('.graph-flow').evaluate((field) => {
    const probe = document.createElement('i')
    probe.style.forcedColorAdjust = 'none'
    probe.style.backgroundColor = 'Highlight'
    probe.style.color = 'HighlightText'
    field.append(probe)
    const picked = getComputedStyle(probe)
    const kept = { fill: picked.backgroundColor, ink: picked.color }
    probe.remove()
    return {
      kept,
      blocks: [...field.querySelectorAll<HTMLElement>('[data-fill="working"]')].map((dot) => ({
        fill: getComputedStyle(dot).backgroundColor,
        ink: getComputedStyle(dot.nextElementSibling ?? dot).color,
      })),
    }
  })
  expect(painted.kept.fill).not.toBe(painted.kept.ink)
  expect(painted.blocks).toHaveLength(WORKED.length)
  for (const block of painted.blocks) expect(block).toEqual(painted.kept)
  // The palette clears a held block as it clears any other: the key names no muted fill.
  const key = await openKey(page)
  await expect(key.locator('.graph-legend-state').first()).toBeVisible()
  await expect(key.getByText(HELD_FILL, { exact: true })).toBeHidden()
})
