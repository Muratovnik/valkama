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

/** Every label in sight has about the same room on all four sides. */
export async function expectEvenLabels(faces: Locator, least: number) {
  await faces.page().evaluate(() => document.fonts.ready)
  const seen = await labelInsets(faces)
  expect(seen.length).toBeGreaterThanOrEqual(least)
  for (const { text, ...sides } of seen) {
    const room = Object.values(sides)
    expect(Math.max(...room) - Math.min(...room), `${text}: ${JSON.stringify(sides)}`).toBeLessThan(
      1.5,
    )
  }
}
