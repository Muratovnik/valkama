/**
 * The built field with the broad synthetic space on it, and what the camera specs read off
 * it: where the camera stands, and which card a press opened.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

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
