/**
 * The built field with the broad synthetic space on it, and what the camera specs read off
 * it: where the camera stands, and which card a press opened.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { broadSpace } from '../fixtures/graphSpaces.ts'
import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { frames } from './frames.ts'
import { broadRead } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'

export const broadModel = broadSpace().model

/**
 * Serve the broad space, or the reading of it `read` gives, at this window and open its
 * field, in the open or the whole reading.
 */
export async function openBroadField(
  page: Page,
  width: number,
  height = 900,
  read: object = broadRead(),
) {
  await page.setViewportSize({ width, height })
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, read)),
  )
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
}

export const fitWhole = (page: Page) =>
  page.getByRole('button', { name: 'Fit whole graph', exact: true }).click()

export const zoomOutButton = (page: Page) =>
  page.getByRole('button', { name: 'Zoom out', exact: true })

/** Press «Zoom out» until the camera stands under `ceiling`, and say where it stopped. */
export async function zoomOutUnder(page: Page, ceiling: number) {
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

/** Where the camera stands now, read from the transform Vue Flow writes. */
export async function camera(page: Page) {
  const style = (await page.locator('.vue-flow__transformationpane').getAttribute('style')) ?? ''
  const match = /translate\((?<x>[-\d.e]+)px, *(?<y>[-\d.e]+)px\) scale\((?<zoom>[-\d.e]+)\)/u.exec(
    style,
  )
  if (!match?.groups) throw new Error(`the field's transform reads ${style}`)
  return {
    x: Number(match.groups.x),
    y: Number(match.groups.y),
    zoom: Number(match.groups.zoom),
  }
}

/** The camera once it has stopped moving: the same over two frames. */
export async function settledCamera(page: Page) {
  const read = () => page.locator('.vue-flow__transformationpane').getAttribute('style')
  await expect
    .poll(async () => {
      const first = await read()
      await frames(page.locator(':root'))
      return first === (await read())
    })
    .toBe(true)
  return camera(page)
}

export async function zoomNow(page: Page) {
  const { zoom } = await camera(page)
  return zoom
}

export async function settledZoom(page: Page) {
  const { zoom } = await settledCamera(page)
  return zoom
}

/** A notch of the wheel, and the most notches one turn of it takes the camera in by. */
const NOTCH = 60
const NOTCHES_AT_MOST = 4

/**
 * Nearer in with the wheel over `target`, which stays under it, until the camera stands at
 * `zoom` or a little past it, and say where it stopped. At the whole field a frame's air or a
 * card can be under a pixel, too thin to press by test. The first turn is a notch, and each
 * turn shows how far a pixel of the wheel takes the camera; each after it takes the camera the
 * rest of the way to 1% past `zoom`, or four notches where that is further. From the whole
 * field that is a dozen turns, where a notch at a time took fifty and the test's whole time.
 */
export async function nearerOn(page: Page, target: Locator, zoom: number) {
  let perPixel = 0
  for (let turn = 0; turn < 60 && (await zoomNow(page)) < zoom; turn += 1) {
    const box = await target.boundingBox()
    if (!box) throw new Error('the target is not drawn')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const was = await zoomNow(page)
    const rest = Math.log((zoom * 1.01) / was) / perPixel
    const wheel = perPixel > 0 ? Math.min(NOTCH * NOTCHES_AT_MOST, rest) : NOTCH
    await page.mouse.wheel(0, -wheel)
    await expect.poll(() => zoomNow(page)).toBeGreaterThan(was)
    perPixel = Math.log((await zoomNow(page)) / was) / wheel
  }
  return settledZoom(page)
}

/**
 * Open the broad field as `read` gives it, fit the whole of it and wheel in over the card `id`
 * until the camera stands at `zoom`, and say where it stopped.
 */
export async function openNearCard(page: Page, read: object, id: string, zoom: number) {
  await openBroadField(page, 1500, 900, read)
  await fitWhole(page)
  return nearerOn(page, page.locator(`[data-walk-target="${id}"]`), zoom)
}

/** Wheel the camera out round the middle of the field until it stands under `ceiling`. */
export async function zoomUnder(page: Page, ceiling: number) {
  const field = await page.locator('.vue-flow').boundingBox()
  if (!field) throw new Error('no field')
  await page.mouse.move(field.x + field.width / 2, field.y + field.height / 2)
  await expect
    .poll(
      async () => {
        if ((await settledZoom(page)) < ceiling) return true
        await page.keyboard.down('Control')
        await page.mouse.wheel(0, 120)
        await page.keyboard.up('Control')
        return false
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  return settledZoom(page)
}

interface Place {
  x: number
  y: number
}

/**
 * The first point of the field's bare ground on the way from `start` by `step`: a header and a
 * card keep a press for themselves (`nopan`), so a drag that is to pan starts between them, and a
 * finger's no nearer than `room` to either side of one, whose reach would take it.
 */
export const groundFrom = (page: Page, start: Place, step: Place, room = 0) =>
  page.evaluate(
    ([{ x, y }, by, aside]) => {
      for (let count = 0; count < 200; count += 1) {
        const at = { x: x + by.x * count, y: y + by.y * count }
        const under = [-aside, 0, aside].map((off) => document.elementFromPoint(at.x + off, at.y))
        if (under.every((node) => node?.closest('.graph-flow') && !node.closest('.nopan')))
          return at
      }
      throw new Error('no ground on the field')
    },
    [start, step, room] as const,
  )
