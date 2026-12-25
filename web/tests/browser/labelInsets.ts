import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/**
 * How far a label's drawn words stand from each side of its face: from the capitals' top, from
 * the baseline and from the first and the last letter's ink. A line of text holds room over its
 * letters and under them, so its own box says nothing of what a reader sees.
 */
const labelInsets = (faces: Locator) =>
  faces.evaluateAll((nodes) => {
    const pen = document.createElement('canvas').getContext('2d')
    if (!pen) throw new Error('No canvas to measure with')
    return nodes.map((node) => {
      const style = getComputedStyle(node)
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const range = document.createRange()
      range.selectNodeContents(node)
      const words = range.getBoundingClientRect()
      const face = node.getBoundingClientRect()
      const text = node.textContent ?? ''
      const ink = pen.measureText(text)
      const { actualBoundingBoxAscent: capital, fontBoundingBoxAscent: ascent } =
        pen.measureText('H')
      const baseline = words.top + ascent
      return {
        text,
        top: baseline - capital - face.top,
        bottom: face.bottom - baseline,
        start: words.left - ink.actualBoundingBoxLeft - face.left,
        end: face.right - words.left - ink.actualBoundingBoxRight,
      }
    })
  })

/**
 * Every label in sight has the same room over its words and under them, and as much at their
 * ends. A letter's own side bearing moves an end by up to a pixel, so the ends count together.
 * `room` is how far the two may differ: more where the ends are another control's.
 */
export async function expectEvenLabels(faces: Locator, least: number, room = 0.75) {
  await faces.page().evaluate(() => document.fonts.ready)
  const seen = await labelInsets(faces)
  expect(seen.length).toBeGreaterThanOrEqual(least)
  for (const { text, ...sides } of seen) {
    const said = `${text}: ${JSON.stringify(sides)}`
    const upright = (sides.top + sides.bottom) / 2
    const across = (sides.start + sides.end) / 2
    expect(Math.abs(sides.top - sides.bottom), said).toBeLessThan(0.75)
    expect(Math.abs(upright - across), said).toBeLessThan(room)
  }
}
