/**
 * The Analytics sweep expects a cut text's hint exactly where the product's own rule raises one
 * (`textIsClipped` of `textClip.ts`), since it installs that rule in the page it measures
 * (`installHelpers`) rather than keeping a copy of it. Each case is a one-line name with a
 * `clipped` hint, laid out by the browser and pointed at by the sweep's `speaks`:
 *
 * - a name its box cuts by 5px waits for its hint;
 * - a whole name whose press's hit area stands 8px over and under it and 12px to each side, as a
 *   section table's name does, waits for none: its box holds more than it shows, and none of what
 *   it hides is text. A copy of the product's older rule counted it as cut, and the sweep reported
 *   five misses on every such name.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installHelpers } from '../sweep/sweepPage.ts'
import { test } from './test.ts'

/** How a case lays its name out: cut by `cut` px, or whole with a hit area past it. */
type Case = { cut: number } | { pressed: true }

const NAME = 'Example model · medium'

/**
 * Lays `NAME` out as `laid` says, in a one-line box that ends a cut line in «…», and reads the box
 * as the sweep does: whether it waits for its hint, and what its box holds against what it shows.
 */
async function laidOut(page: Page, laid: Case) {
  return page.evaluate(
    ({ name, laid: one }) => {
      const box = document.createElement('span')
      Object.assign(box.style, {
        display: 'block',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        font: '14px/16px sans-serif',
        height: '16px',
      })
      const words = document.createElement('span')
      words.style.position = 'relative'
      words.textContent = name
      box.append(words)
      box.dataset.tooltip = name
      box.dataset.tooltipKind = 'clipped'
      document.body.append(box)
      const range = document.createRange()
      range.selectNodeContents(words)
      const width = range.getBoundingClientRect().width
      if ('cut' in one) box.style.width = `${width - one.cut}px`
      else {
        // The whole name, a pixel to spare, and a press's hit area standing past it.
        box.style.width = `${Math.ceil(width) + 1}px`
        const area = document.createElement('span')
        Object.assign(area.style, { position: 'absolute', inset: '-8px -12px' })
        words.append(area)
      }
      const read = {
        speaks: window.sweepHelpers.speaks(box),
        past: range.getBoundingClientRect().right - box.getBoundingClientRect().right,
        across: `${box.scrollWidth}/${box.clientWidth}`,
        down: `${box.scrollHeight}/${box.clientHeight}`,
      }
      box.remove()
      return read
    },
    { name: NAME, laid },
  )
}

test('the sweep waits for a cut name’s hint by the product’s rule, and not for a whole one’s', async ({
  context,
  page,
}) => {
  await installHelpers(context)
  await page.goto('/tests/browser/harness.html?lang=en&surface=hints')
  await expect(page.locator('main')).toBeVisible()

  const five = await laidOut(page, { cut: 5 })
  expect(five.past).toBeGreaterThan(4.5)
  expect(five.speaks).toBe(true)

  const sliver = await laidOut(page, { cut: 0.2 })
  expect(sliver.past).toBeGreaterThan(0.1)
  expect(sliver.past).toBeLessThan(0.3)
  expect(sliver.speaks).toBe(true)

  // The setting this asks about: the box holds 8px more than it shows down and more across, and
  // its name stands inside it.
  const pressed = await laidOut(page, { pressed: true })
  expect(pressed.past).toBeLessThan(0)
  expect(pressed.down).toBe('24/16')
  expect(pressed.speaks).toBe(false)
})
