/**
 * The keyboard's ring as the screen shows it round the focused element: how many pixels of the
 * ring's colour stand on each side of it, read off a picture of the page, so that whatever is
 * drawn over the ring, a neighbour, a mask or a clip, takes those pixels away.
 */
import type { Page } from '@playwright/test'

/** Around the focused mark, by a few pixels each way: room for its ring, drawn outside it. */
const RING_ROOM = 6

/**
 * How many pixels of the keyboard's ring the screen shows on each side of the focused mark: those
 * of the ring's colour above its box, below it, and left and right of it within its height.
 */
export async function ringSides(page: Page) {
  const box = await page.locator(':focus').evaluate((mark) => {
    const { bottom, left, right, top } = mark.getBoundingClientRect()
    return { bottom, left, right, top }
  })
  const area = {
    height: Math.ceil(box.bottom - box.top) + 2 * RING_ROOM,
    width: Math.ceil(box.right - box.left) + 2 * RING_ROOM,
    x: Math.floor(box.left) - RING_ROOM,
    y: Math.floor(box.top) - RING_ROOM,
  }
  const picture = await page.screenshot({ clip: area })
  const shot = picture.toString('base64')
  return page.evaluate(
    async ({ at, mark, source }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${source}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const brush = canvas.getContext('2d', { willReadFrequently: true })
      if (!brush) return null
      // The ring's colour as the screen paints it, whatever form the token computes to.
      brush.fillStyle = getComputedStyle(document.documentElement)
        .getPropertyValue('--color-focus-ring')
        .trim()
      brush.fillRect(0, 0, 1, 1)
      const ring = [...brush.getImageData(0, 0, 1, 1).data]
      brush.drawImage(image, 0, 0)
      const { data } = brush.getImageData(0, 0, image.width, image.height)
      const sides = { bottom: 0, left: 0, right: 0, top: 0 }
      for (let y = 0; y < image.height; y += 1)
        for (let x = 0; x < image.width; x += 1) {
          const index = (y * image.width + x) * 4
          const off = [0, 1, 2].reduce(
            (sum, channel) => sum + Math.abs((data[index + channel] ?? 0) - (ring[channel] ?? 0)),
            0,
          )
          if (off >= 60) continue
          const middle = { x: at.x + x + 0.5, y: at.y + y + 0.5 }
          if (middle.y < mark.top) sides.top += 1
          else if (middle.y > mark.bottom) sides.bottom += 1
          else if (middle.x < mark.left) sides.left += 1
          else if (middle.x > mark.right) sides.right += 1
        }
      return sides
    },
    { at: area, mark: box, source: shot },
  )
}

/** The sides of the focused element's ring the screen shows none of, each after the element's name. */
export async function ringMissing(page: Page, name: string) {
  const sides = await ringSides(page)
  return sides
    ? Object.entries(sides).flatMap(([side, count]) => (count > 0 ? [] : [`${name} ${side}`]))
    : [`${name} unread`]
}
