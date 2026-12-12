/** A refresh can add one notice below a narrow panel's actions. It must not move
 * either action, resize the results or introduce a second gap elsewhere. */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

export async function boxOf(part: Locator) {
  const box = await part.boundingBox()
  if (!box) throw new Error(`the panel's ${part.toString()} is not laid out`)
  return box
}

export async function placed(panel: Locator, parts: readonly string[]) {
  const row = panel.locator('[data-part="actions"]')
  const below = await Promise.all(
    parts
      .filter((part) => part !== 'actions')
      .map(async (part) => ({
        part,
        box: await boxOf(panel.locator(`[data-part="${part}"]`)),
      })),
  )
  return {
    actions: await boxOf(row),
    controls: await boxOf(row.locator('.actions-row-own')),
    below,
  }
}

type Positions = Awaited<ReturnType<typeof placed>>

export async function expectNoticeFits(
  status: Locator,
  wraps: boolean,
  before: Positions,
  during: Positions,
) {
  const notice = await boxOf(status)
  const gap = await status.evaluate((node) =>
    Number.parseFloat(getComputedStyle(node.parentElement ?? node).rowGap),
  )
  const shift = wraps ? notice.height + gap : 0
  expect(notice.width).toBeGreaterThan(0)
  expect(notice.y >= before.actions.y + before.actions.height, 'the notice wraps').toBe(wraps)
  expect(during.controls, 'both actions keep their places').toEqual(before.controls)
  expect(during.actions).toEqual({ ...before.actions, height: before.actions.height + shift })
  expect(during.below, 'only the notice takes room').toEqual(
    before.below.map(({ part, box }) => ({ part, box: { ...box, y: box.y + shift } })),
  )
}
