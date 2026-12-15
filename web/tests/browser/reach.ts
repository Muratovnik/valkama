import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/** Points one pixel inside each side of the target, with optional corner samples. */
export function reaches(control: Locator, size: number, corner?: number) {
  const side = size / 2 - 1
  const points = [
    { x: -side, y: 0 },
    { x: side, y: 0 },
    { x: 0, y: -side },
    { x: 0, y: side },
  ]
  if (corner !== undefined) {
    for (const x of [-corner, corner]) for (const y of [-corner, corner]) points.push({ x, y })
  }
  return control.evaluate((node, positions) => {
    node.scrollIntoView({ block: 'center' })
    const { left, top, width, height } = node.getBoundingClientRect()
    const center = { x: left + width / 2, y: top + height / 2 }
    return positions.every(({ x, y }) => {
      const hit = document.elementFromPoint(center.x + x, center.y + y)
      return hit !== null && node.contains(hit)
    })
  }, points)
}

export async function expectReach(control: Locator, size: number, corner?: number) {
  expect(await reaches(control, size, corner), `the ${size}px target reaches the control`).toBe(
    true,
  )
}
