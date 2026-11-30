/**
 * The timeline's tracks on the worst case they are drawn for (`timelineWorstFixtures.ts`), the
 * harness's `case=worst`: three days with eleven folds, six levels of subagents, names as long as
 * a full id and a card's strip over it all. What holds there:
 *
 * - the axis writes no word over another and none past its ends, at every zoom and width, and
 *   names a moment of the clock even over the whole scope (`TimelineAxis`);
 * - the overview's frame shows the keyboard's ring whole, nothing clipping it, over the whole
 *   scope and at the narrowest the deepest zoom draws it, and its edge stands at 3:1 or more
 *   against the bare ground and a column alike (`TimelineOverview`);
 * - the card's strip draws each of its stretches with no work, all of them inside folds, writes a
 *   span's words wherever its width holds them and nowhere it does not, and leaves a gap between
 *   two spans that meet, its states marked in their categories' tones (`TimelineLane`);
 * - the head of the overview and the axis stays on screen while every row scrolls past under it,
 *   and a row the keyboard brings into view stops below it (`TimelineTracks`);
 *
 * Every part is read by the hook its component documents (`data-region`, `data-key`,
 * `data-part`, `data-fold`, `data-id`).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { contrast } from '../paletteColors.ts'
import { test } from './test.ts'
import { WORST_FOLDS, worstStrip, worstTracks } from './timelineWorstFixtures.ts'

const WIDTHS = [
  { height: 800, width: 1280 },
  { height: 768, width: 1024 },
  { height: 800, width: 760 },
  { height: 800, width: 620 },
  { height: 844, width: 390 },
]

const CELLS = [
  ...WIDTHS.map((size) => ({ lang: 'ru' as const, size })),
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
})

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

/** A row of the card's strip as the page draws it: each span's band, words and marker. */
interface StripLane {
  key: string
  spans: {
    end: number
    index: number
    marker: string | null
    room: number
    start: number
    words: string | null
    wordsEnd: number | null
  }[]
}

/** The strip's rows, each span by its band's ends on the page, the words it draws and the room
    its own words would need there, measured in the font the lane draws words in. */
function stripLanes(page: Page, labels: Record<string, string[]>): Promise<StripLane[]> {
  return page
    .locator('tr[data-id^="strip:"] svg[data-kind="strip"]')
    .evaluateAll((lanes, words) => {
      const brush = document.createElement('canvas').getContext('2d')
      return lanes.map((lane) => {
        const key = lane.closest('tr')?.dataset.id?.replace('strip:', '') ?? ''
        if (brush) brush.font = getComputedStyle(lane).font
        const range = document.createRange()
        const spans = [...lane.querySelectorAll<SVGRectElement>('rect.lane-mark[tabindex]')].map(
          (band) => {
            const index = Number(band.dataset.stretch)
            const box = band.getBoundingClientRect()
            const inside = (other: Element) => {
              const at = other.getBoundingClientRect()
              return at.left >= box.left - 0.5 && at.left < box.right && at.top >= box.top - 0.5
            }
            const text = [...lane.querySelectorAll('.lane-word')].find((word) => inside(word))
            const marker = [...lane.querySelectorAll<SVGElement>('[data-mark="marker"]')].find(
              (mark) => inside(mark),
            )
            if (text) range.selectNodeContents(text)
            const label = words[key]?.[index] ?? ''
            return {
              end: box.right,
              index,
              marker: marker?.dataset.tone ?? null,
              room: (brush?.measureText(label).width ?? 0) + 12,
              start: box.left,
              words: text ? (text.textContent ?? '').trim() : null,
              wordsEnd: text ? range.getBoundingClientRect().right : null,
            }
          },
        )
        return { key, spans }
      })
    }, labels)
}

/** Two spans of a row that meet with no gap between them. A span narrower than two pixels has
    no room for a band and a gap both: its marker and its hint tell it from the next. */
function touchingIn({ key, spans }: StripLane) {
  return spans.flatMap((span, at) => {
    const next = spans[at + 1]
    const room = span.end - span.start >= 2
    return next && next.index === span.index + 1 && room && next.start - span.end < 1
      ? [`${key}/${span.index}–${next.index}`]
      : []
  })
}

/** What the strip's spans break: words drawn that are not whole or past their span, spans with
    room for their words that draw none, and two spans that meet with no gap between them. */
function stripFaults(lanes: StripLane[], labels: Record<string, string[]>) {
  const cut: string[] = []
  const missing: string[] = []
  for (const { key, spans } of lanes)
    for (const span of spans) {
      const whole = span.words === (labels[key]?.[span.index] ?? '')
      if (span.words !== null && (!whole || (span.wordsEnd ?? 0) > span.end + 0.5))
        cut.push(`${key}/${span.index}: ${span.words}`)
      if (span.words === null && span.end - span.start >= span.room + 1)
        missing.push(`${key}/${span.index}`)
    }
  return { cut, missing, touching: lanes.flatMap((lane) => touchingIn(lane)) }
}

const labelsIn = (lang: 'en' | 'ru') =>
  Object.fromEntries(worstStrip(lang).map((row) => [row.key, row.spans.map((span) => span.label)]))

test.describe("the card's strip on the worst case", () => {
  for (const { lang, size } of [CELLS[0], CELLS[4], CELLS[6]]) {
    test(`at ${size.width} px in ${lang} no work shows in the folds and words stand where they fit`, async ({
      page,
    }) => {
      await open(page, size, lang)
      const labels = labelsIn(lang)
      const lanes = await stripLanes(page, labels)
      expect(lanes.map((lane) => lane.key)).toEqual(['claim', 'state', 'question', 'idle'])
      // Each stretch with no work lies in a fold of the axis, and each is drawn there.
      const idle = lanes.find((lane) => lane.key === 'idle')?.spans ?? []
      expect(idle).toHaveLength(WORST_FOLDS)
      const folds = await page
        .locator('[data-region="axis"] [data-fold]')
        .evaluateAll((all) => all.map((fold) => fold.getBoundingClientRect().toJSON() as DOMRect))
      expect(folds).toHaveLength(WORST_FOLDS)
      const inFolds = idle.filter((span) =>
        folds.some((fold) => span.start >= fold.left - 1 && span.end <= fold.right + 1),
      )
      expect(inFolds).toHaveLength(WORST_FOLDS)
      // The states' markers, in the tones of ready, in progress, in review and in progress.
      const states = lanes.find((lane) => lane.key === 'state')?.spans ?? []
      expect(states.map((span) => span.marker)).toEqual(['neutral', 'info', 'warning', 'info'])
      const faults = stripFaults(lanes, labels)
      expect(lanes.flatMap((lane) => lane.spans).filter((span) => span.words)).not.toHaveLength(0)
      expect(faults.cut).toEqual([])
      expect(faults.missing).toEqual([])
      expect(faults.touching).toEqual([])
    })
  }

  test('the check finds words cut or missing and spans that touch', async ({ page }) => {
    // The present control of the three absences above: the same reading of a strip with one
    // span's words cut short, another's taken away and one span widened onto the next.
    await open(page, WIDTHS[0], 'ru')
    const labels = labelsIn('ru')
    await page.locator('svg[data-kind="strip"]').evaluateAll((lanes) => {
      const [first, second] = lanes.flatMap((lane) => [...lane.querySelectorAll('.lane-word')])
      if (first) first.textContent = (first.textContent ?? '').slice(0, 3)
      second?.remove()
      const state = lanes[1]?.querySelectorAll<SVGRectElement>('rect.lane-mark[tabindex]')[1]
      const width = Number(state?.getAttribute('width') ?? 0)
      state?.setAttribute('width', String(width + 4))
    })
    const faults = stripFaults(await stripLanes(page, labels), labels)
    expect(faults.cut).toHaveLength(1)
    expect(faults.missing).toHaveLength(1)
    expect(faults.touching).toHaveLength(1)
  })
})

/** Where the head of the overview and the axis stands in the box that scrolls the rows, how far
    that box has scrolled, and where the focused row stands in it. */
function headPlace(page: Page) {
  return page.locator('[data-region="head"]').evaluate((head) => {
    let scroller = head.parentElement
    while (scroller && !/auto|scroll/u.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement
    const port = scroller?.getBoundingClientRect() ?? { bottom: innerHeight, top: 0 }
    const box = head.getBoundingClientRect()
    const row = document.activeElement?.closest('tr')?.getBoundingClientRect()
    return {
      bottom: box.bottom - port.top,
      height: port.bottom - port.top,
      rowTop: row ? row.top - port.top : null,
      scrolled: scroller?.scrollTop ?? 0,
      top: box.top - port.top,
    }
  })
}

/** Open every folded row of the tree, one at a time, as a reader pressing each toggle would. */
async function openEveryRow(page: Page) {
  const folded = page.locator('tbody tr[aria-expanded="false"]')
  while ((await folded.count()) > 0) await folded.first().locator('button').click()
}

/** How many rows the whole tree draws open: the strip's four, each track and each track's calls. */
const openRows = (lang: 'en' | 'ru') => {
  const tracks = worstTracks(lang)
  return 4 + tracks.length + tracks.filter((track) => track.calls.length > 0).length
}

test.describe('the head on the worst case', () => {
  for (const { lang, size } of [CELLS[0], CELLS[4]]) {
    test(`at ${size.width} px the overview and the axis stay over every row as they scroll`, async ({
      page,
    }) => {
      await open(page, size, lang)
      await openEveryRow(page)
      await expect(page.locator('tbody tr[data-id]')).toHaveCount(openRows(lang))
      await page.locator('tr[data-id="main"]').focus()
      await page.keyboard.press('End')
      await expect(page.locator('tbody tr[data-id]').last()).toBeFocused()
      const end = await headPlace(page)
      // The page scrolled to the last row, and the head stands whole in view over it.
      expect(end.scrolled).toBeGreaterThan(0)
      expect(end.top).toBeGreaterThanOrEqual(-0.5)
      expect(end.bottom).toBeLessThanOrEqual(end.height)
      expect(end.rowTop ?? 0).toBeGreaterThanOrEqual(end.bottom)
    })
  }

  test('the check finds a head the rows scroll away', async ({ page }) => {
    // The present control of the place above: the same walk to the last row with the head left
    // in the flow of the page, so it scrolls away with the rows.
    await open(page, WIDTHS[0], 'ru')
    await openEveryRow(page)
    await page.locator('[data-region="head"]').evaluate((head) => {
      head.style.position = 'static'
    })
    await page.locator('tr[data-id="main"]').focus()
    await page.keyboard.press('End')
    const end = await headPlace(page)
    expect(end.scrolled).toBeGreaterThan(0)
    expect(end.top).toBeLessThan(0)
  })
})
