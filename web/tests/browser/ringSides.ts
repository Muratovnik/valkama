/**
 * The keyboard's ring as the screen shows it round the element that draws it: how many pixels of
 * the ring's colour stand on each side of it, read off a picture of the page, so that whatever is
 * drawn over the ring, a neighbour, a mask, a clip or a hint, takes those pixels away.
 */
import type { Locator, Page } from '@playwright/test'

/** Around the ringed box, by a few pixels each way: room for its ring, drawn outside it. */
const RING_ROOM = 6

/**
 * How many pixels of the keyboard's ring the screen shows on each side of the box it rings: those
 * of the ring's colour, as the element computes it, above the box, below it, and left and right
 * of it within its height.
 */
async function ringSides(page: Page, ringed: Locator) {
  const { box, color } = await ringed.evaluate((mark) => {
    const { bottom, left, right, top } = mark.getBoundingClientRect()
    return { box: { bottom, left, right, top }, color: getComputedStyle(mark).outlineColor }
  })
  const area = {
    height: Math.ceil(box.bottom - box.top) + 2 * RING_ROOM,
    width: Math.ceil(box.right - box.left) + 2 * RING_ROOM,
    x: Math.floor(box.left) - RING_ROOM,
    y: Math.floor(box.top) - RING_ROOM,
  }
  const picture = await page.screenshot({ clip: area })
  const shot = picture.toString('base64')
  // Chromium can expose Highlight as a translucent colour. A PNG contains that ink
  // composited over each mark or the canvas. Measure the actual backdrop at each pixel.
  const background = await page.screenshot({
    clip: area,
    style: '[data-mark="ring"] { visibility: hidden !important; }',
  })
  return page.evaluate(
    async ({ at, color, mark, source, under }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${source}`
      await image.decode()
      const base = new Image()
      base.src = `data:image/png;base64,${under}`
      await base.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const brush = canvas.getContext('2d', { willReadFrequently: true })
      if (!brush) return null
      // Paint the system ink over the sampled backdrop, using the browser's own
      // alpha blending. A covered or missing ring must never count as a matching side.
      brush.drawImage(base, 0, 0)
      const behind = brush.getImageData(0, 0, image.width, image.height).data
      brush.fillStyle = color
      brush.fillRect(0, 0, image.width, image.height)
      const expected = brush.getImageData(0, 0, image.width, image.height).data
      brush.drawImage(image, 0, 0)
      const { data } = brush.getImageData(0, 0, image.width, image.height)
      function isRing(index: number) {
        let off = 0
        let whole = 0
        let difference = 0
        for (let channel = index; channel < index + 3; channel += 1) {
          off += Math.abs(data[channel] - expected[channel])
          whole += expected[channel]
          difference += Math.abs(data[channel] - behind[channel])
        }
        // A hint's shadow may take a seventh of the ink. It takes a share, so a light ring
        // loses more levels to it than a dark one does.
        return off < whole / 7 && difference >= 20
      }
      const sides = { bottom: 0, left: 0, right: 0, top: 0 }
      for (let y = 0; y < image.height; y += 1)
        for (let x = 0; x < image.width; x += 1) {
          const index = (y * image.width + x) * 4
          if (!isRing(index)) continue
          const middle = { x: at.x + x + 0.5, y: at.y + y + 0.5 }
          if (middle.y < mark.top) sides.top += 1
          else if (middle.y > mark.bottom) sides.bottom += 1
          else if (middle.x < mark.left) sides.left += 1
          else if (middle.x > mark.right) sides.right += 1
        }
      return sides
    },
    { at: area, color, mark: box, source: shot, under: background.toString('base64') },
  )
}

/**
 * The sides of a ring the screen shows none of, each after the ringed stop's name: the ring of the
 * focused element itself, or the one an element drawn for it shows (`ringed`).
 */
export async function ringMissing(page: Page, name: string, ringed = page.locator(':focus')) {
  const sides = await ringSides(page, ringed)
  return sides
    ? Object.entries(sides).flatMap(([side, count]) => (count > 0 ? [] : [`${name} ${side}`]))
    : [`${name} unread`]
}

/**
 * The sides at which the screen shows none of a ring drawn inside a box's own edge, by the pixel
 * at each side's middle: a cell held over a scrolled row hides the row's own outline there.
 */
export async function insetRingMissing(page: Page, ringed: Locator) {
  const { box, color } = await ringed.evaluate((mark) => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--color-focus-ring)'
    document.body.append(probe)
    const { color } = getComputedStyle(probe)
    probe.remove()
    const { bottom, left, right, top } = mark.getBoundingClientRect()
    return { box: { bottom, left, right, top }, color }
  })
  const middle = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
  const sides = {
    bottom: { x: middle.x, y: box.bottom - 1 },
    left: { x: box.left + 1, y: middle.y },
    right: { x: box.right - 1, y: middle.y },
    top: { x: middle.x, y: box.top + 1 },
  }
  const missing: string[] = []
  for (const [side, { x, y }] of Object.entries(sides)) {
    const clip = { height: 1, width: 1, x: Math.floor(x), y: Math.floor(y) }
    const picture = await page.screenshot({ clip })
    const off = await page.evaluate(
      async ({ color, source }) => {
        const image = new Image()
        image.src = `data:image/png;base64,${source}`
        await image.decode()
        const brush = document.createElement('canvas').getContext('2d')
        if (!brush) return Number.POSITIVE_INFINITY
        brush.drawImage(image, 0, 0)
        brush.fillStyle = color
        brush.fillRect(1, 0, 1, 1)
        const { data } = brush.getImageData(0, 0, 2, 1)
        return [0, 1, 2].reduce((sum, at) => sum + Math.abs(data[at] - data[at + 4]), 0)
      },
      { color, source: picture.toString('base64') },
    )
    if (off >= 60) missing.push(side)
  }
  return missing
}
