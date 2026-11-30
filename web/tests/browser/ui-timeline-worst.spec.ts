/**
 * The timeline's tracks on the worst case they are drawn for (`timelineWorstFixtures.ts`), the
 * harness's `case=worst`: three days with eleven folds, six levels of subagents, names as long as
 * a full id and a card's strip over it all. What holds there:
 *
 * - the axis writes no word over another and none past its ends, at every zoom and width, and
 *   names a moment of the clock even over the whole scope (`TimelineAxis`);
 * - each state of a track stands at its look's height over the whole scope, a mark a pixel wide
 *   too: work fills the band, what is observed outside work its lower half (`TimelineLane`);
 * - the overview's frame shows the keyboard's ring whole, nothing clipping it, over the whole
 *   scope and at the narrowest the deepest zoom draws it, and its edge stands at 3:1 or more
 *   against the bare ground and a column alike, and its words name the days of a part that
 *   crosses midnight (`TimelineOverview`, `TimelineTracks`);
 *
 * Every part is read by the hook its component documents (`data-region`, `data-key`,
 * `data-part`, `data-fold`, `data-id`, `data-height`).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { contrast } from '../paletteColors.ts'
import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'
import { WORST_FOLDS } from './timelineWorstFixtures.ts'
import { CELLS, open, WIDTHS, zoomIn } from './timelineWorstPage.ts'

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

/** The keyboard's ring about the focused frame, and each box around it that clips it. */
function frameRing(page: Page) {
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
async function frameEdge(page: Page) {
  const { bar, ground, line, outer } = await frameColours(page)
  const beside = outer ? [outer] : [ground, bar]
  const pairs = beside.map((next) => contrast(line, next))
  if (outer) pairs.push(contrast(outer, bar))
  return { least: Math.min(...pairs), pairs: pairs.map((pair) => pair.toFixed(2)) }
}

test.describe("the overview's frame on the worst case", () => {
  test('the ring stands whole, over the whole scope and at the deepest zoom at 390 px', async ({
    page,
  }) => {
    await open(page, WIDTHS[0], 'ru')
    await page.locator('[data-region="frame"]').focus()
    const whole = await frameRing(page)
    expect(whole.width).toBeGreaterThan(0)
    // The overview clips what passes its ends: the ring must stay inside it.
    expect(whole.clips).toContain('overview')
    expect(whole.cut).toEqual([])
    expect(whole.hole).toBeGreaterThan(0)
    await open(page, WIDTHS[4], 'ru')
    await page.locator('tr[data-id="main"]').focus()
    await page.keyboard.press('ArrowRight')
    for (let step = 1; step <= 6; step += 1) await zoomIn(page)
    await page.locator('[data-region="frame"]').focus()
    const deepest = await frameRing(page)
    expect(deepest.width).toBeGreaterThan(0)
    expect(deepest.clips).toContain('overview')
    expect(deepest.cut).toEqual([])
    // A gap stands between the ring's two sides, so it reads as a ring and not a bar.
    expect(deepest.hole).toBeGreaterThan(0)
  })

  test('the check finds a ring the overview clips', async ({ page }) => {
    // The present control of the absence above: the ring drawn outside the frame, as the page's
    // rule draws it elsewhere, passes the overview's ends over the whole scope.
    await open(page, WIDTHS[0], 'ru')
    const slider = page.locator('[data-region="frame"]')
    await slider.evaluate((node) => node.style.setProperty('outline-offset', '2px'))
    await slider.focus()
    const clipped = await frameRing(page)
    expect(clipped.cut).toContain('overview')
  })

  test('the edge stands at 3:1 or more against the ground and a column', async ({ page }) => {
    await open(page, WIDTHS[0], 'ru')
    const edge = await frameEdge(page)
    expect(edge.least, edge.pairs.join(' ')).toBeGreaterThanOrEqual(3)
    // The control: the same reading of a frame with no edge of its own, only its tint.
    await page.locator('[data-region="frame"]').evaluate((node) => {
      node.style.setProperty('border', 'none')
      node.style.setProperty('box-shadow', 'none')
    })
    const bare = await frameEdge(page)
    expect(bare.least, bare.pairs.join(' ')).toBeLessThan(3)
  })

  // The scope runs from 08:00 on the 3rd to 22:00 on the 5th; zoomed five times about its first
  // stretch, the part shown is a little of the 3rd's morning.
  const FRAME_WORDS = [
    {
      days: /^Видно: 03 нояб\., 08:00 – 05 нояб\., 22:00$/u,
      lang: 'ru',
      oneDay: /^Видно: 08:\d\d–\d\d:\d\d$/u,
    },
    {
      days: /^Shown: Nov 03, 08:00\sAM – Nov 05, 10:00\sPM$/u,
      lang: 'en',
      oneDay: /^Shown: 08:\d\d\sAM–\d\d:\d\d\s[AP]M$/u,
    },
  ] as const
  for (const { days, lang, oneDay } of FRAME_WORDS) {
    test(`in ${lang} its words name the days of a part that crosses midnight, and only the clock within a day`, async ({
      page,
    }) => {
      await open(page, WIDTHS[0], lang)
      const slider = page.locator('[data-region="frame"]')
      await expect(slider).toHaveAttribute('aria-valuetext', days)
      await page.locator('tr[data-id="main"]').focus()
      await page.keyboard.press('ArrowRight')
      for (let step = 1; step <= 5; step += 1) await zoomIn(page)
      await expect(slider).toHaveAttribute('aria-valuetext', oneDay)
    })
  }
})

test.describe('the axis on the worst case', () => {
  for (const { lang, size } of CELLS) {
    test(`at ${size.width} px in ${lang} no word stands over another or past the axis`, async ({
      page,
    }) => {
      await open(page, size, lang)
      await requestedShot(page, `worst-${size.width}-${lang}`)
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

/** Each state a track's lane draws, where it stands in its lane, by the height it says it has. */
const stateBands = (page: Page) =>
  page.locator('svg[data-kind="states"] rect[data-height]').evaluateAll((all) =>
    all.map((mark) => {
      const lane = mark.closest('svg')?.getBoundingClientRect()
      const box = mark.getBoundingClientRect()
      const height = (mark as SVGElement).dataset.height ?? ''
      // To a hundredth of a pixel, where a lane standing at a fraction leaves its rounding.
      const top = Math.round((box.top - (lane?.top ?? 0)) * 100) / 100
      return { height, place: `${top}+${Math.round(box.height * 100) / 100}`, width: box.width }
    }),
  )

/** Each swatch of the legend's looks: its height, and its foot under the middle of its key's line. */
const legendSwatches = (page: Page) =>
  page.locator('.timeline-legend [data-series] [data-slot]').evaluateAll((all) =>
    all.map((swatch) => {
      const box = swatch.getBoundingClientRect()
      const key = swatch.closest('[data-series]')?.getBoundingClientRect() ?? box
      const foot = Math.round(box.bottom - key.top - key.height / 2)
      return {
        foot,
        height: box.height,
        look: (swatch.closest('[data-series]') as HTMLElement).dataset.series,
      }
    }),
  )

test.describe('the heights of the looks on the worst case', () => {
  test("the legend draws each look's swatch in its shape: whole, or its lower half on its foot", async ({
    page,
  }) => {
    await open(page, WIDTHS[0], 'ru')
    const swatches = await legendSwatches(page)
    expect(swatches.map((swatch) => swatch.look).join(' ')).toBe(
      'model tool hook compaction background human agent external gap',
    )
    const [whole = { height: 0 }] = swatches
    expect(whole.height).toBeGreaterThan(0)
    const heights = swatches.map((swatch) => swatch.height / whole.height)
    expect(heights.join(',')).toBe('1,1,1,1,0.5,0.5,0.5,0.5,1')
    expect(new Set(swatches.map((swatch) => swatch.foot)).size).toBe(1)
  })

  for (const { lang, size } of [CELLS[0], CELLS[4]]) {
    test(`at ${size.width} px over the whole scope each state stands at its look's height, a mark a pixel wide too`, async ({
      page,
    }) => {
      // The owner's choice of 30.11: work fills the band, what is observed outside work stands as
      // its lower half on its foot, the gap is the whole band; a height that needs no width.
      await open(page, size, lang)
      const marks = await stateBands(page)
      const whole = marks.filter((mark) => mark.height === 'full')
      const low = marks.filter((mark) => mark.height === 'low')
      expect(whole.length).toBeGreaterThan(0)
      expect(low.filter((mark) => mark.width <= 1.5).length).toBeGreaterThan(0)
      expect(whole.length + low.length).toBe(marks.length)
      const [top = 0, band = 0] = (whole[0]?.place ?? '').split('+').map(Number)
      expect(band).toBeGreaterThan(0)
      expect([...new Set(whole.map((mark) => mark.place))]).toEqual([`${top}+${band}`])
      expect([...new Set(low.map((mark) => mark.place))]).toEqual([`${top + band / 2}+${band / 2}`])
    })
  }
})
