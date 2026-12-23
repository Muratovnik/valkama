import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { contrastRatio, relativeLuminance } from '../paletteColors.ts'
import { installBackend } from './backend.ts'
import { boxOf, chips, openSpace } from './filterPage.ts'
import { requestedShot } from './keptShots.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/** The board with a label picked, whose chip's operator is the pressed chip read here. */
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

test.describe('a narrow touch panel', () => {
  test.use({ hasTouch: true })

  test('a pair of Russian labels fits with its remove buttons and focus rings', async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await openSpace(page, { width: 320, height: 568, state: { labels: '%any,ui,board' } })
    const opener = page.getByRole('button', { name: 'Фильтры', exact: true })
    await opener.tap()
    const panel = page.getByRole('dialog', { name: 'Фильтры' })
    const list = panel.getByRole('list', { name: 'Выбранные признаки' })
    const labels = list.getByRole('button', { name: /Убрать из фильтра: Метка:/u })
    await expect(labels).toHaveCount(2)
    await expect(list.getByText('или', { exact: true })).toBeVisible()
    await expect(labels.last()).toBeInViewport({ ratio: 1 })
    await expect(panel.getByRole('button', { name: 'Применить' })).toBeInViewport({ ratio: 1 })
    expect(await list.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await labels.last().tap()
    await expect(labels.first()).toBeFocused()
    await panel.getByRole('button', { name: 'Применить' }).tap()
    await expect(opener).toBeFocused()
    await expect(chips(page)).toHaveText(['Метка: ui'])
    // The kept label and then the count stand on lines of their own under the filters.
    const count = await boxOf(page.getByRole('status').filter({ hasText: /из \d+/u }))
    const chip = await boxOf(chips(page))
    const trigger = await boxOf(opener)
    expect(chip.y - trigger.y - trigger.height).toBeGreaterThanOrEqual(4)
    expect(count.y - chip.y - chip.height).toBeGreaterThanOrEqual(0)
  })
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a pressed chip is plain in the ${colorScheme} forced palette`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    await installBackend(page)
    await page.goto(BOARD)
    const chip = page.getByRole('button', { name: 'Is not: Label: phase-1', exact: true })
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await page.mouse.move(0, 0)

    const parts = await chip.evaluate((node) => {
      const box = node.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(node)
      const word = range.getBoundingClientRect()
      return {
        decoration: getComputedStyle(node, '::after').content,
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
    // The sign carries the state without a second mark below it.
    await expect(chip).toHaveText('≠')
    expect(parts.decoration).toBe('none')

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
    test(`focus survives scrolling to both ends of a filter in the ${colorScheme} forced palette at ${width}px`, async ({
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
      const list = page.getByRole('list', { name: 'Picked facets' })
      const remove = list.getByRole('button', { name: /^Remove from filter:/ })
      await expect(remove).toHaveCount(labels.length)
      await page.getByRole('combobox', { name: 'Filter work' }).focus()
      await page.keyboard.press('ArrowLeft')
      await expect(remove.last()).toBeFocused()
      expect(await list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
      const bottom = await paintedRows(page, remove.last())
      const middle = Math.floor((bottom[0]?.length ?? 0) / 2)
      expect(
        contrast(bottom.at(-3)?.[middle] as Rgb, bottom.at(-4)?.[middle] as Rgb),
      ).toBeGreaterThanOrEqual(3)
      await requestedShot(page, `end-${colorScheme}-${width}`)

      for (let step = 1; step < labels.length; step += 1) await page.keyboard.press('ArrowLeft')
      await expect(remove.first()).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      const first = list.getByRole('button', { pressed: false }).first()
      await expect(first).toBeFocused()
      const top = await paintedRows(page, first)
      const row = top[Math.floor(top.length / 2)]
      expect(contrast(row?.[1] as Rgb, row?.[3] as Rgb)).toBeGreaterThanOrEqual(3)
      await requestedShot(page, `start-${colorScheme}-${width}`)
    })
  }
}
