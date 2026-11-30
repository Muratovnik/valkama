/**
 * The overview's frame (`TimelineOverview`) as the worst case's spec reads it: the keyboard's
 * ring about it with each box that clips it, and its edge against what stands beside it.
 */
import type { Page } from '@playwright/test'

import { contrast } from '../paletteColors.ts'

/** The keyboard's ring about the focused frame, and each box around it that clips it. */
export function frameRing(page: Page) {
  return page.locator('[data-region="frame"]').evaluate((frame) => {
    const style = getComputedStyle(frame)
    const width = style.outlineStyle === 'none' ? 0 : Number.parseFloat(style.outlineWidth)
    const offset = Number.parseFloat(style.outlineOffset)
    const box = frame.getBoundingClientRect()
    const grow = (by: number) => ({
      bottom: box.bottom + by,
      left: box.left - by,
      right: box.right + by,
      top: box.top - by,
    })
    const outer = grow(offset + width)
    const inner = grow(offset)
    const clips: string[] = []
    let cut: string[] = []
    for (let up = frame.parentElement; up; up = up.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(up)
      if (overflowX === 'visible' && overflowY === 'visible') continue
      const name = up.dataset.region ?? up.tagName.toLowerCase()
      clips.push(name)
      const edge = up.getBoundingClientRect()
      const inside =
        outer.left >= edge.left - 0.5 &&
        outer.right <= edge.right + 0.5 &&
        outer.top >= edge.top - 0.5 &&
        outer.bottom <= edge.bottom + 0.5
      if (!inside) cut = [...cut, name]
    }
    return { clips, cut, hole: inner.right - inner.left, width }
  })
}

/**
 * The frame's edge as the screen paints it, each colour laid over the overview's ground on a
 * canvas of one pixel: the ground, a column, the line the edge draws (its border, or its tint
 * where it has none) and the line just outside it (its outer shadow), as hex.
 */
function frameColours(page: Page) {
  return page.locator('[data-region="frame"]').evaluate((frame) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const brush = canvas.getContext('2d', { willReadFrequently: true })
    const style = getComputedStyle(frame)
    const overview = frame.closest('[data-region="overview"]')
    const column = overview?.querySelector('.overview-column')
    const ground = overview ? getComputedStyle(overview).backgroundColor : 'black'
    const paint = (top: string) => {
      if (!brush) return ''
      for (const layer of [ground, top]) {
        brush.fillStyle = layer
        brush.fillRect(0, 0, 1, 1)
      }
      const [red = 0, green = 0, blue = 0] = brush.getImageData(0, 0, 1, 1).data
      return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, '0')).join('')}`
    }
    const bordered = Number.parseFloat(style.borderTopWidth) > 0
    const outer = /(?:rgba?|color)\([^)]+\)/u.exec(style.boxShadow)?.[0]
    return {
      bar: paint(column ? getComputedStyle(column).backgroundColor : ground),
      ground: paint(ground),
      line: paint(bordered ? style.borderTopColor : style.backgroundColor),
      outer: outer ? paint(outer) : null,
    }
  })
}

/**
 * The frame's edge against what stands beside it: the line it draws against the line outside
 * it, or, with none, against the ground and a column; and its outer line against a column it
 * crosses, since it parts the edge from the column there.
 */
export async function frameEdge(page: Page) {
  const { bar, ground, line, outer } = await frameColours(page)
  const beside = outer ? [outer] : [ground, bar]
  const pairs = beside.map((next) => contrast(line, next))
  if (outer) pairs.push(contrast(outer, bar))
  return { least: Math.min(...pairs), pairs: pairs.map((pair) => pair.toFixed(2)) }
}
