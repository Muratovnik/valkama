/**
 * Summary tiles in both languages: a figure keeps its width beside its trend and the secondary
 * figures wrap rather than disappear behind an ellipsis. Tiles on one row share a height. A
 * tile not chosen answers the pointer with a ground of its own, as a segment of the period does
 * with its ink, and nothing moves.
 */
import { expect } from '@playwright/test'

import { openReport, pageAt, record, serve, shortfalls } from './analyticsPage.ts'
import { test } from './test.ts'

const WIDTHS = [390, 760, 1280, 1440, 1920]

for (const locale of ['en', 'ru'] as const)
  test.describe(`in ${locale}`, () => {
    test.use({ locale: locale === 'ru' ? 'ru-RU' : 'en-US' })

    test('secondary figures are readable without hover and each row shares one height', async ({
      page,
    }, info) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await serve(page)
      const heights: Record<number, number[]> = {}
      for (const width of WIDTHS) {
        await openReport(page, width)
        const tiles = page.locator('.spending-tiles .segmented-option')
        await expect(tiles).toHaveCount(3)
        const boxes = await tiles.evaluateAll((all) =>
          all.map((tile) => {
            const { top, height, left, right, bottom } = tile.getBoundingClientRect()
            return { top, height, left, right, bottom }
          }),
        )
        heights[width] = boxes.map(({ height }) => height)
        expect(boxes).toHaveLength(3)
        for (const [at, box] of boxes.slice(1).entries()) {
          const previous = boxes[at]
          expect(
            Math.max(
              box.left - (previous?.right ?? Number.NaN),
              box.top - (previous?.bottom ?? Number.NaN),
            ),
            `tile separation at ${width}px`,
          ).toBeGreaterThanOrEqual(8)
        }
        for (const top of new Set(boxes.map((box) => box.top))) {
          const row = boxes.filter((box) => box.top === top)
          expect(new Set(row.map((box) => box.height)).size).toBe(1)
        }
        await expect(tiles.locator('.tile-change')).toHaveCount(3)
        await expect(tiles.locator('.tile-rate')).toHaveCount(2)
        const tokens = tiles.filter({ has: page.locator('[data-measure="tokens"]') })
        await expect(tokens.locator('.tile-note')).toHaveCount(2)
        await expect(tokens.locator('[data-token-kind] svg')).toHaveCount(3)
        const clipped = await tiles
          .locator('.tile-change, .tile-rate, .tile-note, [data-token-kind]')
          .evaluateAll((all) =>
            all
              .filter(
                (line) =>
                  line.scrollWidth > line.clientWidth || line.scrollHeight > line.clientHeight,
              )
              .map((line) => line.textContent),
          )
        expect(clipped, 'all rates, comparisons and token counts fit').toEqual([])
        // The trend beside a figure gives way first: no figure is cut for it, by any fraction of a
        // pixel, which whole-pixel `scrollWidth` would not see.
        const figures = await shortfalls(page, '.spending-tiles .tile-figure')
        expect(figures, `the figures at ${width}px`).toHaveLength(3)
        for (const figure of figures)
          expect(figure.short, `«${figure.text}» at ${width}px`).toBeLessThanOrEqual(0.01)
      }
      await record(info, `tiles-heights ${locale}`, heights)
      expect(new Set(heights[1920]).size, 'the three tiles at 1920px').toBe(1)
    })
  })

test('a tile not chosen takes a ground under the pointer, and nothing moves', async ({
  page,
}, info) => {
  await serve(page)
  await openReport(page, 1440, pageAt())
  const tiles = page.locator('.spending-tiles .segmented-option')
  await expect(tiles).toHaveCount(3)
  await expect(tiles.nth(0)).toHaveAttribute('aria-checked', 'true')
  const look = () =>
    tiles.evaluateAll((all) =>
      all.map((tile) => {
        const box = tile.getBoundingClientRect()
        const parts = [...tile.querySelectorAll('*')].map((part) => {
          const { x, y, width, height } = part.getBoundingClientRect()
          return [x, y, width, height].map((side) => Math.round(side)).join(',')
        })
        return {
          ground: getComputedStyle(tile).backgroundColor,
          box: [box.x, box.y, box.width, box.height].map((side) => Math.round(side)).join(','),
          parts: parts.join(' '),
        }
      }),
    )
  await page.mouse.move(0, 0)
  const resting = await look()
  await tiles.nth(1).hover()
  const hovered = await look()
  await record(info, 'tiles-hover', { resting, hovered })
  expect(hovered[1]?.ground, 'the hovered tile').not.toBe(resting[1]?.ground)
  expect(hovered[0]?.ground, 'the chosen tile').toBe(resting[0]?.ground)
  expect(hovered[2]?.ground, 'the other tile').toBe(resting[2]?.ground)
  // A hovered tile does not read as the chosen one.
  expect(hovered[1]?.ground).not.toBe(resting[0]?.ground)
  for (const [index, tile] of hovered.entries()) {
    expect(tile.box, `tile ${index + 1}`).toBe(resting[index]?.box)
    expect(tile.parts, `the words of tile ${index + 1}`).toBe(resting[index]?.parts)
  }
})
