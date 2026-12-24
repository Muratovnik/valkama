/**
 * A hint raised over the field does not take the wheel from it. A zoom moves the field under a
 * pointer that stands still, so a hint can open under it half way; the hint is drawn over the
 * page and not in the field, and the zoom stopped where it opened.
 *
 * Served the broad synthetic space. The hint is raised and entered by the pointer, which then
 * never moves again.
 */
import { expect } from '@playwright/test'

import {
  fitWhole,
  nearerOn,
  openBroadField,
  settledCamera,
  settledZoom,
  zoomNow,
} from './graphFieldCamera.ts'
import { boxOf } from './hintFramesPage.ts'
import { test } from './test.ts'

test('a wheel over a hint of a frame’s header zooms the field out to its limit', async ({
  page,
}) => {
  await openBroadField(page, 1280)
  await fitWhole(page)
  const whole = await settledZoom(page)
  const header = page.locator('[data-frame-head] .graph-frame-open').first()
  // Under reading size, where a header's words do not read and its hint says them.
  await nearerOn(page, header, whole * 2)
  await expect(page.locator('[data-frame-head]').first()).toHaveClass(/overview/u)
  const hint = page.locator('[data-hint-surface]')
  await expect(hint).toBeVisible()
  const over = await boxOf(hint)
  const at = [(over.left + over.right) / 2, (over.top + over.bottom) / 2] as const
  await page.mouse.move(...at, { steps: 5 })
  const onHint = () =>
    page.evaluate(
      ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('[data-hint-surface]')),
      at,
    )
  expect(await onHint()).toBe(true)
  const before = await settledCamera(page)
  /** The field's point under the pointer, which a zoom about it leaves where it is. */
  const under = async () => {
    const field = await boxOf(page.locator('.graph-flow'))
    const { x, y, zoom } = await settledCamera(page)
    return { x: (at[0] - field.left - x) / zoom, y: (at[1] - field.top - y) / zoom }
  }
  const held = await under()
  await page.mouse.wheel(0, 60)
  await expect.poll(() => zoomNow(page)).toBeLessThan(before.zoom)
  const now = await under()
  expect(Math.hypot(now.x - held.x, now.y - held.y)).toBeLessThan(1)
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 240)
      return settledZoom(page)
    })
    .toBeCloseTo(whole, 3)
})
