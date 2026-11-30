/**
 * The timeline's tracks on the worst case they are drawn for (`timelineWorstFixtures.ts`), the
 * harness's `case=worst`: three days with eleven folds, six levels of subagents, names as long as
 * a full id and a card's strip over it all. What holds there:
 *
 * - the axis writes no word over another and none past its ends, at every zoom and width, and
 *   names a moment of the clock even over the whole scope (`TimelineAxis`);
 *
 * Every part is read by the hook its component documents (`data-region`, `data-key`,
 * `data-part`, `data-fold`, `data-id`).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { test } from './test.ts'
import { WORST_FOLDS } from './timelineWorstFixtures.ts'

const WIDTHS = [
  { height: 800, width: 1280 },
  { height: 768, width: 1024 },
  { height: 800, width: 760 },
  { height: 800, width: 620 },
  { height: 844, width: 390 },
]

const CELLS = [
  ...WIDTHS.map((size) => ({ lang: 'ru', size })),
  { lang: 'en', size: WIDTHS[0] },
  { lang: 'en', size: WIDTHS[4] },
] as const

async function open(page: Page, size: { height: number; width: number }, lang: string) {
  await page.setViewportSize(size)
  await page.goto(`/tests/browser/harness.html?surface=timeline&case=worst&lang=${lang}`)
  await expect(page.locator('figure[data-state="ready"]')).toBeVisible()
  await expect(page.locator('tr[data-id="main"] svg[data-kind]')).not.toHaveAttribute('width', '0')
}

/** The axis's words: the moments it names and the folds' words, each by its drawn letters. */
const AXIS_WORDS = '[data-region="axis"] :is([data-key], [data-part="fold-words"])'

interface AxisWords {
  /** How many of the words are moments of the clock rather than a fold's. */
  moments: number
  /** Each word whose letters stand past either end of the axis. */
  outside: string[]
  /** Each pair of words whose letters share more than half a pixel, with how much. */
  over: string[]
  words: string[]
}

/** What the axis writes, by the extent of each word's letters on the page. */
function axisWords(page: Page): Promise<AxisWords> {
  return page.locator(AXIS_WORDS).evaluateAll((all) => {
    const axis = document.querySelector('[data-region="axis"]')?.getBoundingClientRect()
    const range = document.createRange()
    const boxes = all.map((word) => {
      range.selectNodeContents(word)
      const box = range.getBoundingClientRect()
      return {
        end: box.right,
        moment: (word as HTMLElement).dataset.key !== undefined,
        start: box.left,
        text: word.textContent.trim(),
      }
    })
    const over: string[] = []
    for (const [index, one] of boxes.entries())
      for (const other of boxes.slice(index + 1)) {
        const shared = Math.min(one.end, other.end) - Math.max(one.start, other.start)
        if (shared > 0.5) over.push(`${one.text} × ${other.text}: ${shared.toFixed(1)}`)
      }
    const outside = boxes
      .filter((box) => !axis || box.start < axis.left - 0.5 || box.end > axis.right + 0.5)
      .map((box) => box.text)
    return {
      moments: boxes.filter((box) => box.moment).length,
      outside,
      over,
      words: boxes.map((box) => box.text),
    }
  })
}

/** The axis with one more copy of its first moment laid over the second word and past its start. */
function withStrayWords(page: Page) {
  return page.locator(AXIS_WORDS).evaluateAll((all) => {
    const [first, second] = all as HTMLElement[]
    if (!first || !second) return
    const axis = first.closest('[data-region="axis"]')
    const over = first.cloneNode(true) as HTMLElement
    over.style.position = 'fixed'
    over.style.left = `${second.getBoundingClientRect().left}px`
    over.style.transform = 'none'
    const past = over.cloneNode(true) as HTMLElement
    past.style.left = `${(axis?.getBoundingClientRect().left ?? 0) - 30}px`
    axis?.append(over, past)
  })
}

/** Zoom in about the main track's first stretch by a factor of two. */
async function zoomIn(page: Page) {
  const slider = page.locator('[data-region="frame"]')
  const before = (await slider.getAttribute('aria-valuetext')) ?? ''
  await page.locator(':focus').press('+')
  // The zoom is drawn once the overview's frame says the narrower part it shows.
  await expect(slider).not.toHaveAttribute('aria-valuetext', before)
}

test.describe('the axis on the worst case', () => {
  for (const { lang, size } of CELLS) {
    test(`at ${size.width} px in ${lang} no word stands over another or past the axis`, async ({
      page,
    }) => {
      await open(page, size, lang)
      const whole = await axisWords(page)
      // Over the whole scope all eleven folds stand, and the clock is named.
      await expect(page.locator('[data-region="axis"] [data-fold]')).toHaveCount(WORST_FOLDS)
      expect(whole.words.length).toBeGreaterThan(0)
      expect(whole.moments, whole.words.join(' | ')).toBeGreaterThanOrEqual(1)
      expect(whole.over).toEqual([])
      expect(whole.outside).toEqual([])
      // Zoomed in step by step to 64 times, about the main track's first stretch.
      await page.locator('tr[data-id="main"]').focus()
      await page.keyboard.press('ArrowRight')
      for (let step = 1; step <= 6; step += 1) {
        await zoomIn(page)
        const zoomed = await axisWords(page)
        expect(zoomed.words.length, `×${2 ** step}`).toBeGreaterThan(0)
        expect(zoomed.over, `×${2 ** step}`).toEqual([])
        expect(zoomed.outside, `×${2 ** step}`).toEqual([])
      }
    })
  }

  test('the check finds a word laid over another and one past the axis', async ({ page }) => {
    // The present control of the two absences above: the same words, read the same way, with
    // a copy of one laid over its neighbour and another past the axis's start.
    await open(page, WIDTHS[0], 'ru')
    await withStrayWords(page)
    const stray = await axisWords(page)
    expect(stray.over.length).toBeGreaterThanOrEqual(1)
    expect(stray.outside.length).toBeGreaterThanOrEqual(1)
  })
})
