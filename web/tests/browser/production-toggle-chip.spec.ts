import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { contrastRatio, relativeLuminance } from '../paletteColors.ts'
import { installBackend } from './backend.ts'
import { addressState, expectFilters, filtersButton, openPanel, openSpace } from './filterPage.ts'
import { requestedShot } from './keptShots.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/** The board with a label picked, whose chip in the filter's panel is the pressed chip read here. */
const BOARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  state: { labels: 'phase-1' },
})

/** How far around the chip is read: its focus ring stands outside it. */
const AROUND = 4

type Rgb = [number, number, number]

const contrast = (first: Rgb, second: Rgb) =>
  contrastRatio(relativeLuminance(first), relativeLuminance(second))

/** The colour most of these pixels are: what the rest of them are read against. */
const commonest = (pixels: Rgb[]) => {
  const tally = new Map<string, number>()
  for (const pixel of pixels) tally.set(pixel.join(','), (tally.get(pixel.join(',')) ?? 0) + 1)
  const [top] = [...tally].toSorted((left, right) => right[1] - left[1])
  return (top?.[0] ?? '0,0,0').split(',').map(Number) as Rgb
}

/**
 * The chip and a little around it as they were painted, row by row. Only the pixels say what
 * a forced palette has done: a computed style answers with what was asked for, and knows
 * nothing of the plate the palette lays behind a word. A blank page reads them, because the
 * app's own policy refuses an image from data.
 */
async function paintedRows(page: Page, chip: Locator) {
  const { height, width, x, y } = (await chip.boundingBox()) ?? { height: 0, width: 0, x: 0, y: 0 }
  const shot = await page.screenshot({
    clip: {
      height: height + AROUND * 2,
      width: width + AROUND * 2,
      x: x - AROUND,
      y: y - AROUND,
    },
  })
  const blank = await page.context().newPage()
  const rows = await blank.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    context?.drawImage(image, 0, 0)
    const pixels = context?.getImageData(0, 0, image.width, image.height).data ?? []
    return Array.from({ length: image.height }, (_, row) =>
      Array.from({ length: image.width }, (__, column) => {
        const at = (row * image.width + column) * 4
        return [pixels[at], pixels[at + 1], pixels[at + 2]] as Rgb
      }),
    )
  }, shot.toString('base64'))
  await blank.close()
  return rows
}

/** Tab until the focus stands on `target`, no more presses than the panel has controls. */
async function walkTo(page: Page, target: Locator) {
  const focused = () => target.evaluate((node) => node === document.activeElement)
  for (let step = 0; step < 80 && !(await focused()); step += 1) await page.keyboard.press('Tab')
}

test.describe('a narrow touch panel', () => {
  test.use({ hasTouch: true })

  test('a pair of Russian labels fits with the way they combine, and one tapped out keeps the focus', async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await openSpace(page, { width: 320, height: 568, state: { labels: '%any,ui,board' } })
    await filtersButton(page).tap()
    const panel = page.getByRole('dialog', { name: 'Фильтры' })
    const chosen = panel.getByRole('button', { pressed: true })
    await expect(chosen).toHaveText(['board', 'ui', 'С любой меткой'])
    await chosen.last().scrollIntoViewIfNeeded()
    for (const chip of await chosen.all()) await expect(chip).toBeInViewport({ ratio: 1 })
    await expect(panel.getByRole('button', { name: 'Применить' })).toBeInViewport({ ratio: 1 })
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    const board = panel.getByRole('button', { name: /^board(?:, исключено)?$/u })
    await board.tap()
    // One label is left to carry, so the choice between them goes.
    await expect(chosen).toHaveText(['board', 'ui'])
    await expect(board).toHaveAccessibleName('board, исключено')
    await board.tap()
    await expect(chosen).toHaveText(['ui'])
    await expect(board).toBeFocused()
    await panel.getByRole('button', { name: 'Применить' }).tap()
    await expect(filtersButton(page)).toBeFocused()
    await expectFilters(page, 1)
    await expect.poll(() => addressState(page)).toMatchObject({ labels: '%any,ui' })
  })
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a value shut out is legible and struck through in the ${colorScheme} forced palette`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    await installBackend(page)
    await page.goto(BOARD)
    const panel = await openPanel(page)
    const chip = panel.getByRole('button', { name: /^phase-1(?:, excluded)?$/u })
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(chip).toHaveAccessibleName('phase-1, excluded')
    await page.mouse.move(0, 0)

    const parts = await chip.evaluate((node) => {
      const box = node.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(node)
      const word = range.getBoundingClientRect()
      return {
        decoration: getComputedStyle(node).textDecorationLine,
        middle: Math.round(box.width / 2),
        word: {
          bottom: Math.round(word.bottom - box.top),
          left: Math.round(word.left - box.left),
          right: Math.round(word.right - box.left),
          top: Math.round(word.top - box.top),
        },
      }
    })
    const column = parts.middle + AROUND
    const rows = await paintedRows(page, chip)
    // The line through its words tells it from a value chosen.
    expect(parts.decoration).toBe('line-through')

    // The word can be read against whatever the palette has put behind it.
    const word = rows
      .slice(parts.word.top + AROUND, parts.word.bottom + AROUND)
      .flatMap((row) => row.slice(parts.word.left + AROUND, parts.word.right + AROUND))
    const behind = commonest(word)
    expect(Math.max(...word.map((pixel) => contrast(pixel, behind)))).toBeGreaterThanOrEqual(4.5)

    // The ring from the keyboard is still there, off the page beside it.
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(chip).toBeFocused()
    const ringed = await paintedRows(page, chip)
    const [ring, gap] = [ringed[1]?.[column], ringed[3]?.[column]] as [Rgb, Rgb]
    expect(contrast(ring, gap)).toBeGreaterThanOrEqual(3)
    await requestedShot(page, `short-${colorScheme}`)
  })

  for (const width of [1280, 390]) {
    test(`the focus ring stands whole at both ends of a long facet in the ${colorScheme} forced palette at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 })
      await page.emulateMedia({ colorScheme, forcedColors: 'active' })
      await installBackend(page)
      const labels = Array.from({ length: 48 }, (_, index) => `p-${index}`)
      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: spaceScope,
          state: { labels: labels.join(',') },
        }),
      )
      const panel = await openPanel(page)
      await panel
        .getByRole('button', { name: `Label ${labels.length}`, exact: true })
        .press('Enter')
      const chosen = panel.getByRole('button', { name: /^p-\d+$/u, pressed: true })
      await expect(chosen).toHaveCount(labels.length)
      await panel.getByRole('searchbox', { name: 'Name of the label' }).focus()
      const ringed = async (chip: Locator) => {
        await expect(chip).toBeFocused()
        await expect(chip).toBeInViewport({ ratio: 1 })
        const rows = await paintedRows(page, chip)
        const across = rows[Math.floor(rows.length / 2)]
        const middle = Math.floor((rows[0]?.length ?? 0) / 2)
        // The ring and the gap inside it, on every side of the chip.
        for (const [ring, gap] of [
          [rows[1]?.[middle], rows[3]?.[middle]],
          [rows.at(-2)?.[middle], rows.at(-4)?.[middle]],
          [across?.[1], across?.[3]],
          [across?.at(-2), across?.at(-4)],
        ])
          expect(contrast(ring as Rgb, gap as Rgb)).toBeGreaterThanOrEqual(3)
      }
      const [start, end] = [chosen.first(), chosen.last()]
      await walkTo(page, start)
      await ringed(start)
      await requestedShot(page, `start-${colorScheme}-${width}`)
      await walkTo(page, end)
      await ringed(end)
      await requestedShot(page, `end-${colorScheme}-${width}`)
    })
  }
}
