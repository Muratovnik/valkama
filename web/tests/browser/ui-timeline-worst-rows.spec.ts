/**
 * The rows of the timeline's tracks on the worst case they are drawn for
 * (`timelineWorstFixtures.ts`), the harness's `case=worst`: a card's strip over three days with
 * eleven folds, every subagent's row open, names as long as a full id. What holds there:
 *
 * - the card's strip draws each of its stretches with no work, all of them inside folds, writes a
 *   span's words wherever its width holds them and nowhere it does not, and leaves a gap between
 *   two spans that meet, its states marked in their categories' tones, and no work filled in a
 *   neutral where the gap on a track is an outline round the ground (`TimelineLane`); every row's
 *   fill stands at 3:1 on the ground and its words at 4.5:1 on it, at rest and lifted, in the
 *   light and the dark scheme and in each one's forced palette;
 * - the head of the overview and the axis stays on screen while every row scrolls past under it,
 *   and a row the keyboard brings into view, walking down or up, stops below it with its whole
 *   ring (`TimelineTracks`);
 * - a row's name cut short shows whole when the keyboard comes to the row, and a name that stands
 *   whole shows nothing over itself (`TimelineTracks`).
 *
 * Every part is read by the hook its component documents (`data-region`, `data-id`,
 * `data-stretch`, `data-mark`, `data-fold`, `data-tooltip-words`).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { test } from './test.ts'
import { WORST_FOLDS, worstStrip, worstTracks } from './timelineWorstFixtures.ts'
import { CELLS, open, WIDTHS, zoomIn } from './timelineWorstPage.ts'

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

  test('no work is a neutral fill under its own name, the gap an outline round the ground', async ({
    page,
  }) => {
    // The owner's choice of 30.11: a muted outline for the gap, a neutral fill for no work.
    await open(page, WIDTHS[0], 'ru')
    await expect(page.locator('tr[data-id="strip:idle"] [data-tooltip-words]')).toHaveText(
      'Без работы',
    )
    const noWork = await paintsOf(page, 'tr[data-id="strip:idle"] rect[data-stretch][tabindex]')
    expect(noWork).toHaveLength(WORST_FOLDS)
    // Over the whole scope every gap of the main track is thinner than a pixel, its paint left to
    // its pixel's column (`TimelineLane`); zoomed in about the first, gaps draw themselves.
    await page
      .locator('tr[data-id="main"] rect.lane-mark[data-look="gap"][tabindex]')
      .first()
      .focus()
    for (let step = 1; step <= 6; step += 1) await zoomIn(page)
    // Under the keyboard the gap lifts its outline and still lets the ground through.
    const [focused] = await paintsOf(
      page,
      'tr[data-id="main"] rect.lane-mark[data-look="gap"]:focus',
    )
    expect(focused).toBeDefined()
    expect(focused?.fill).toMatch(CLEAR)
    expect(focused?.stroke).not.toMatch(CLEAR)
    // Back to the row, so that every gap is read at rest, and the lift is the outline's alone.
    await page.keyboard.press('Escape')
    const gaps = await paintsOf(
      page,
      'tr[data-id="main"] rect.lane-mark[data-look="gap"]:not([data-folded])',
    )
    expect(gaps.length).toBeGreaterThan(0)
    // No work is filled, with no outline; the gap lets the ground through, an outline round it.
    expect(noWork.filter((paint) => CLEAR.test(paint.fill) || paint.stroke !== 'none')).toEqual([])
    expect(gaps.filter((paint) => !CLEAR.test(paint.fill) || CLEAR.test(paint.stroke))).toEqual([])
    expect(gaps.map((paint) => paint.stroke)).not.toContain(focused?.stroke)
  })

  for (const colorScheme of ['light', 'dark'] as const)
    for (const forced of [false, true])
      test(`in the ${colorScheme} scheme${forced ? ' and its forced palette' : ''} every fill stands at 3:1 on the ground, the words at 4.5:1 on theirs`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme, forcedColors: forced ? 'active' : 'none' })
        await open(page, WIDTHS[0], 'ru')
        const rest = await stripRatios(page, forced)
        expect(rest.map((one) => one.row)).toEqual(['claim', 'state', 'question', 'idle'])
        expect(rest.filter((one) => one.fill < 3 || (one.words ?? 21) < 4.5)).toEqual([])
        // The worst case writes words in the state's spans; under the pointer they lift.
        const state = rest[1]
        expect(state?.words).not.toBeNull()
        await page.locator('tr[data-id="strip:state"] rect.lane-mark').first().hover()
        await expect.poll(() => stateLifted(page, forced)).not.toBe(state?.paint)
        const lifted = await stripRatios(page, forced)
        expect(lifted[1]?.words).toBeGreaterThanOrEqual(4.5)
      })
})

/**
 * Each row of the strip by its first span as the page paints it: the span's fill, its contrast on
 * the ground (a forced palette's own under one) and its words' on that fill, null where the row
 * draws none. The paints resolve through a canvas, which reads every form a fill computes to: a
 * mix, a relative colour, a system colour.
 */
const stripRatios = (page: Page, forced: boolean) =>
  page.locator('tr[data-id^="strip:"] svg[data-kind]').evaluateAll((lanes, palette) => {
    const brush = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    // The WCAG measure of `relativeLuminance` (`paletteColors`), written again: this body runs in
    // the page, which resolves each paint through its canvas, and no module's helper is there.
    const luminance = (paint: string) => {
      if (!brush) return Number.NaN
      brush.fillStyle = paint
      brush.fillRect(0, 0, 1, 1)
      const [red = 0, green = 0, blue = 0] = [...brush.getImageData(0, 0, 1, 1).data].map(
        (value) =>
          value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4,
      )
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
    const ratio = (first: string, second: string) => {
      const [light = 0, dark = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a)
      return (light + 0.05) / (dark + 0.05)
    }
    const root = getComputedStyle(document.documentElement)
    const ground = palette ? 'Canvas' : root.getPropertyValue('--color-canvas')
    return lanes.map((lane) => {
      const mark = lane.querySelector('rect.lane-mark')
      const word = lane.querySelector('text.lane-word')
      const fill = mark ? getComputedStyle(mark).fill : ground
      return {
        fill: ratio(fill, ground),
        paint: fill,
        row: lane.closest('tr')?.dataset.id?.replace('strip:', ''),
        words: word ? ratio(getComputedStyle(word).fill, fill) : null,
      }
    })
  }, forced)

/** The paint of the state row's first span, which the pointer lifts. */
async function stateLifted(page: Page, forced: boolean) {
  const rows = await stripRatios(page, forced)
  return rows[1]?.paint
}

/** A paint that lets the ground show through whole: none, transparent, or no alpha at all. */
const CLEAR = /^(?:none|transparent|rgba\(0, 0, 0, 0\))$/u

/** How each mark a selector finds is painted, as the page computes it: its fill and outline. */
const paintsOf = (page: Page, marks: string) =>
  page.locator(marks).evaluateAll((all) =>
    all.map((mark) => {
      const style = getComputedStyle(mark)
      return { fill: style.fill, stroke: style.stroke }
    }),
  )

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

/** Where the focused row's keyboard ring stands against the head's lower edge, in pixels below
    it: the ring's top is the row's top less what the outline stands out of the row. */
function ringBelowHead(page: Page) {
  return page.locator('[data-region="head"]').evaluate((head) => {
    const row = document.activeElement?.closest('tr')
    if (!row) return { id: null, ringed: false, below: Number.NaN }
    const style = getComputedStyle(row)
    const out = Math.max(
      0,
      Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth),
    )
    return {
      below: row.getBoundingClientRect().top - out - head.getBoundingClientRect().bottom,
      id: row.dataset.id ?? null,
      ringed: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0,
    }
  })
}

/** Walk up from the last row to the first with ↑, reading where the scroller stands and where
    the focused row's ring stands below the head: first on the last row, then after each key. */
async function walkUp(page: Page, count: number) {
  const steps: { below: number; id: string | null; ringed: boolean; scrolled: number }[] = []
  for (let step = 0; step < count; step += 1) {
    if (step > 0) await page.keyboard.press('ArrowUp')
    const [ring, place] = await Promise.all([ringBelowHead(page), headPlace(page)])
    steps.push({ ...ring, scrolled: place.scrolled })
  }
  return steps
}

/** The steps up that scrolled the rows, each scroll bringing the focused row in from above. */
const scrollingSteps = <Step extends { scrolled: number }>(steps: Step[]) =>
  steps.filter((step, at) => at > 0 && step.scrolled < (steps[at - 1]?.scrolled ?? 0))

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
      // The page scrolled to the last row, and the head stands whole in view over it, at the
      // scroller's edge, so no row shows above it.
      expect(end.scrolled).toBeGreaterThan(0)
      expect(Math.abs(end.top)).toBeLessThanOrEqual(0.5)
      expect(end.bottom).toBeLessThanOrEqual(end.height)
      expect(end.rowTop ?? 0).toBeGreaterThanOrEqual(end.bottom)
      // Back up to the first row: each row a key brings in from above stops below the head with
      // its whole ring, and the walk ends on the first row with the rows scrolled back.
      const rows = openRows(lang)
      const steps = await walkUp(page, rows)
      await expect(page.locator('tbody tr[data-id]').first()).toBeFocused()
      const scrolling = scrollingSteps(steps)
      expect(scrolling.length).toBeGreaterThan(0)
      expect(scrolling.every((step) => step.ringed)).toBe(true)
      expect(scrolling.filter((step) => step.below < 0)).toEqual([])
    })
  }

  test('the check finds a row the walk up leaves under the head', async ({ page }) => {
    // The present control of the walk above: the rows keep above them less room than the head
    // stands tall, so a row brought in from above stops under its lower edge.
    await open(page, WIDTHS[0], 'ru')
    await openEveryRow(page)
    await page.locator('tbody').evaluate((body) => {
      for (const row of body.querySelectorAll<HTMLElement>('tr[data-id]'))
        row.style.scrollMarginBlockStart = 'calc(var(--timeline-head-size) - 4px)'
    })
    await page.locator('tr[data-id="main"]').focus()
    await page.keyboard.press('End')
    const scrolling = scrollingSteps(await walkUp(page, openRows('ru')))
    expect(scrolling.length).toBeGreaterThan(0)
    expect(scrolling.filter((step) => step.below < 0).length).toBeGreaterThan(0)
  })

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

test.describe('the names on the worst case', () => {
  test('a cut name shows whole when the keys come to its row, a whole one shows none', async ({
    page,
  }) => {
    await open(page, WIDTHS[0], 'ru')
    const cut = (id: string) =>
      page
        .locator(`tr[data-id="${id}"] [data-tooltip-words]`)
        .evaluate((name) => name.scrollWidth > name.clientWidth)
    // The main track's name is a session's whole id, wider than the names' column; the row of no
    // work above it is named whole.
    expect(await cut('main')).toBe(true)
    expect(await cut('strip:idle')).toBe(false)
    const whole = page.locator('.whole-text')
    await page.locator('tr[data-id="strip:idle"]').focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('tr[data-id="main"]')).toBeFocused()
    await expect(whole).toBeVisible()
    await expect(whole).toHaveText('claude 5a0b91e2-7c3d-4f1e-9b2a-0123456789ab')
    // The present control: the name that stands whole lays nothing over itself on the same move.
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('tr[data-id="strip:idle"]')).toBeFocused()
    await expect(whole).toBeHidden()
  })
})
