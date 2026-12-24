/**
 * The timeline's tracks in the browser, on the harness's analytics stage (`timelineSurface.ts`):
 * a made-up day of one session (`timelineFixtures.ts`) whose night folds into one mark. Each
 * stretch stands where its moments put it on a scale that leaves the fold its width; the tracks
 * are a tree of rows, the main one open and its subagents folded; the keyboard walks the rows and
 * the stretches and zooms, the overview's frame follows; a stretch says itself in a hint; the
 * names stand beside the lanes from 580 pixels of tracks and over them below; and the four other
 * states — loading, empty, read in part, a session still open — and a card's strip draw as their
 * component documents. Every part is read by the hook its component documents (`data-id`,
 * `data-stretch`, `data-fold`, `data-region`, `data-mark`, `data-state`).
 *
 * The expected places come from the fixture's minutes: the day works 290 minutes before the fold
 * and 120 after it, so a lane `W` pixels wide draws a minute at (W − 56) / 410 pixels.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'
import {
  checkIntervalGestures,
  heldPlaces,
  laneOf,
  rect,
  setTracksWidth,
  trackLayout,
} from './timelineMeasurements.ts'

const harness = (kase: string, lang = 'ru') =>
  `/tests/browser/harness.html?surface=timeline&case=${kase}&lang=${lang}`

/** The widths of the analytics page's layouts, and the height each is looked at with. */
const WIDTHS = [
  { height: 800, width: 1280 },
  { height: 768, width: 1024 },
  { height: 800, width: 760 },
  { height: 800, width: 620 },
  { height: 844, width: 390 },
]

const FOLD_WIDTH = 56
const LIVE_MINUTES = 290 + 120

/** Minutes from the scope's start at 09:30 to a moment of the day before the fold. */
const minutesFrom930 = (hours: number, minutes: number) => (hours - 9) * 60 + minutes - 30

async function open(page: Page, kase: string, size = WIDTHS[0], lang = 'ru') {
  await page.setViewportSize(size ?? { height: 800, width: 1280 })
  await page.goto(harness(kase, lang))
  const tracks = page.locator('figure[data-state]')
  await expect(tracks).toBeVisible()
  return tracks
}

async function box(mark: Locator) {
  const [x, width] = await Promise.all([mark.getAttribute('x'), mark.getAttribute('width')])
  return { end: Number(x) + Number(width), width: Number(width), x: Number(x) }
}

/** A box's width on the page, 0 while it is not drawn. */
async function widthOf(locator: Locator) {
  const rect = await locator.boundingBox()
  return rect?.width ?? 0
}

async function markWidth(mark: Locator) {
  const drawn = await box(mark)
  return drawn.width
}

async function markEnd(mark: Locator) {
  const drawn = await box(mark)
  return drawn.end
}

/** What each element of a set names in one of its data attributes, in order. */
const named = (set: Locator, key: string) =>
  set.evaluateAll((all, name) => all.map((one) => (one as HTMLElement).dataset[name]), key)

const stretch = (lane: Locator, index: number) =>
  lane.locator(`rect[data-stretch="${index}"][tabindex]`)

test.describe('a day of one session', () => {
  test('the main track opens with calls and folded subagents', async ({ page }) => {
    await open(page, 'ready')
    const rows = page.locator('tbody tr[data-id]')
    await expect(rows).toHaveCount(4)
    await expect.poll(() => named(rows, 'id')).toEqual(['main', 'main:calls', 'sub-1', 'sub-2'])
    await expect(page.locator('tr[data-id="main"]')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('tr[data-id="sub-2"]')).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('tr[data-id="sub-2"]')).toHaveAttribute('aria-level', '2')
    // The subagent's own subagent is under its folded row, and opening the row shows it.
    await expect(page.locator('tr[data-id="sub-2a"]')).toHaveCount(0)
    await page.locator('tr[data-id="sub-2"] th button').click()
    await expect(page.locator('tr[data-id="sub-2a"]')).toHaveCount(1)
    await expect(page.locator('tr[data-id="sub-2a"]')).toHaveAttribute('aria-level', '3')
  })

  test('stretches follow minutes and the night has a fixed width', async ({ page }) => {
    await open(page, 'ready')
    const { lane, width } = await laneOf(page, 'main')
    const perMinute = (width - FOLD_WIDTH) / LIVE_MINUTES
    // The subagent's wait from 10:05 to 10:18.
    const wait = await box(stretch(lane, 3))
    expect(wait.x).toBeCloseTo(minutesFrom930(10, 5) * perMinute, 0)
    expect(wait.width).toBeCloseTo(13 * perMinute, 0)
    // The last work before the night ends where the fold starts; the evening's first stretch
    // starts one fold's width later.
    const before = await box(stretch(lane, 13))
    const after = await box(stretch(lane, 15))
    expect(before.end).toBeCloseTo(minutesFrom930(14, 20) * perMinute, 0)
    expect(after.x - before.end).toBeCloseTo(FOLD_WIDTH, 0)
    // The wait through the night lies inside the fold, which draws nothing of it.
    await expect(lane.locator('rect[data-stretch="14"]')).toHaveCount(0)
    await expect(lane.locator('rect[data-stretch="13"]')).toHaveCount(1)
    await expect(lane.locator('rect[data-stretch]')).toHaveCount(17)
    const folds = page.locator('[data-region="axis"] [data-fold]')
    await expect(folds).toHaveCount(1)
    await expect(folds).toHaveText('⋯ 7 ч')
  })

  test('a stretch, a call and the fold each say themselves in a hint', async ({ page }) => {
    await open(page, 'ready')
    const { lane } = await laneOf(page, 'main')
    const hint = page.getByRole('tooltip')
    await stretch(lane, 3).hover()
    await expect(hint).toContainText('Ожидание субагента')
    await expect(hint).toContainText('10:05–10:18')
    await expect(hint).toContainText('13 мин')
    await expect(hint).toContainText('Карточка MAIN-41')
    const { lane: calls } = await laneOf(page, 'main:calls')
    const pytest = stretch(calls, 3)
    await expect(pytest).toHaveAccessibleName(/Держал 34\s+мин, Шёл 34\s+мин$/u)
    await pytest.hover()
    await expect(hint).toContainText('Bash · test')
    await expect(hint).toContainText('pytest')
    await expect(hint).toContainText('34 мин')
    const background = calls.getByRole('img', { name: /Bash · process, node,/u })
    await expect(background).toHaveAccessibleName(
      /Держал 0\s+с, Фоновое время 30\s+мин, Шёл 30\s+мин$/u,
    )
    await page.locator('[data-region="axis"] [data-fold]').hover()
    await expect(hint).toContainText('Ни одна дорожка не работала 7 ч 10 мин')
  })

  test('a stretch on another card is muted and its hint names that card', async ({ page }) => {
    await open(page, 'ready')
    const { lane } = await laneOf(page, 'main')
    await expect(lane.locator('rect[data-muted]')).toHaveCount(1)
    await expect(stretch(lane, 9)).toHaveAttribute('data-muted', '')
    await stretch(lane, 9).hover()
    await expect(page.getByRole('tooltip')).toContainText('На другой карточке: MAIN-57')
  })

  test('the legend matches each lane’s name, tone and shape', async ({ page }) => {
    await open(page, 'ready')
    const keys = page.locator('.timeline-legend [data-series]')
    await expect(keys).toHaveCount(9)
    const order = 'model tool hook compaction background human agent external gap'
    await expect.poll(() => named(keys, 'series').then((names) => names.join(' '))).toBe(order)
    // Owner 30.11: soft, bare or solid (no tone); outside work low, whole otherwise (no height).
    // How each swatch's shape is drawn: `ui-timeline-worst.spec.ts`, the heights of the looks.
    const swatches = keys.locator('[data-slot]')
    const said = (key: string) => named(swatches, key).then((all) => all.join(','))
    expect(await said('tone')).toBe(',,,,soft,soft,,,bare')
    expect(await said('height')).toBe(',,,,low,low,low,low,')
    // Nothing runs and no card may move on a finished day.
    await expect(page.locator('.timeline-legend [data-mark]')).toHaveCount(0)
  })

  test('a subagent separates waits for the main session from background', async ({ page }) => {
    await open(page, 'ready')
    const { lane: main } = await laneOf(page, 'main')
    const { lane: first } = await laneOf(page, 'sub-1')
    const hint = page.getByRole('tooltip')
    // The main track's wait for its subagent and the subagent's wait for it look alike.
    await expect(stretch(first, 1)).toHaveAttribute('data-look', 'agent')
    await expect(stretch(main, 3)).toHaveAttribute('data-look', 'agent')
    // No person's wait on the subagent's lane, where the main lane draws its question to one.
    await expect(first.locator('rect[data-look="human"]')).toHaveCount(0)
    await expect(main.locator('rect[data-look="human"]')).toHaveCount(1)
    await stretch(first, 1).hover()
    await expect(hint).toContainText('Ожидание главного агента субагентом')
    await expect(hint).toContainText('10:07–10:09')
    const { lane: second } = await laneOf(page, 'sub-2')
    await expect(stretch(second, 3)).toHaveAttribute('data-look', 'background')
    // The owner's answer on the clock of 30.11: a run's own background command is outside work.
    await expect(stretch(second, 3)).toHaveAttribute('data-height', 'low')
    await stretch(second, 3).hover()
    await expect(hint).toContainText('Фоновая команда')
    await expect(hint).toContainText('11:34–11:38')
  })
})

test.describe('the keyboard', () => {
  test('arrows cross the fold, Home and End reach the lane ends', async ({ page }) => {
    await open(page, 'ready')
    const { lane } = await laneOf(page, 'main')
    const row = page.locator('tr[data-id="main"]')
    await row.focus()
    await page.keyboard.press('ArrowRight')
    await expect(stretch(lane, 0)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(stretch(lane, 1)).toBeFocused()
    await page.keyboard.press('End')
    await expect(stretch(lane, 17)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(stretch(lane, 15)).toBeFocused()
    // The night's wait draws nothing, and the key goes past it.
    await page.keyboard.press('ArrowLeft')
    await expect(stretch(lane, 13)).toBeFocused()
    await page.keyboard.press('Home')
    await expect(stretch(lane, 0)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(row).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('tr[data-id="main:calls"]')).toBeFocused()
  })

  test('+ zooms around a stretch and − restores the full overview', async ({ page }) => {
    await open(page, 'ready')
    const { lane } = await laneOf(page, 'main')
    const slider = page.locator('[data-region="frame"]')
    const overview = page.locator('[data-region="overview"]')
    const whole = await box(stretch(lane, 3))
    const overviewWidth = await widthOf(overview)
    await expect.poll(() => widthOf(slider)).toBeCloseTo(overviewWidth, 0)
    await page.locator('tr[data-id="main"]').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('+')
    await expect.poll(() => markWidth(stretch(lane, 3))).toBeCloseTo(whole.width * 2, 0)
    await expect(stretch(lane, 0)).toBeFocused()
    await expect.poll(() => widthOf(slider)).toBeLessThan(overviewWidth * 0.6)
    await expect(slider).toHaveAttribute('aria-valuetext', /^Видно: 09:3\d–/)
    await page.keyboard.press('-')
    await expect.poll(() => markWidth(stretch(lane, 3))).toBeCloseTo(whole.width, 0)
  })

  test('a drag selects an interval and the header moves it', async ({ page }) => {
    await open(page, 'ready')
    const head = page.locator('[data-region="head"]')
    const bar = head.locator('[data-region="overview"]')
    const slider = bar.getByRole('slider')
    await expect(bar).toBeVisible()
    const area = await rect(bar)
    expect(area.width).toBeGreaterThan(0)
    const y = area.y + area.height / 2
    await expect.poll(() => widthOf(slider)).toBeCloseTo(area.width, 0)
    await page.mouse.move(area.x + area.width * 0.25, y)
    await page.mouse.down()
    await page.mouse.move(area.x + area.width * 0.65, y, { steps: 5 })
    await page.mouse.up()
    await expect.poll(() => widthOf(slider)).toBeLessThan(area.width * 0.5)
    await expect.poll(() => widthOf(slider)).toBeGreaterThan(area.width * 0.3)
    const previous = head.getByRole('button', { name: 'Предыдущий интервал' })
    await expect(previous).toBeEnabled()
    await previous.click()
    await expect(slider).toHaveAttribute('aria-valuenow', '0')
    await slider.press('End')
    await expect(slider).toHaveAttribute('aria-valuenow', '100')
    await head.locator('[data-zoom="whole"]').click()
    await expect.poll(() => widthOf(slider)).toBeCloseTo(area.width, 0)
  })

  test('both edges resize the overview and the ruler pans at fixed zoom', async ({ page }) => {
    await open(page, 'ready')
    await checkIntervalGestures(page)
    await expect(page.locator('[data-zoom="whole"]')).toBeDisabled()
  })

  test("the overview's frame moves the view to the scope's ends", async ({ page }) => {
    await open(page, 'ready')
    const { lane } = await laneOf(page, 'main')
    await page.locator('tr[data-id="main"]').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('+')
    await page.keyboard.press('+')
    const slider = page.locator('[data-region="frame"]')
    await slider.press('End')
    await expect(slider).toHaveAttribute('aria-valuenow', '100')
    await expect(slider).toHaveAttribute('aria-valuetext', /–23:30$/)
    // The evening's last stretch stands at the field's end.
    const { width } = await laneOf(page, 'main')
    await expect.poll(() => markEnd(stretch(lane, 17))).toBeCloseTo(width, 0)
    await slider.press('Home')
    await expect(slider).toHaveAttribute('aria-valuenow', '0')
    await expect(slider).toHaveAttribute('aria-valuetext', /^Видно: 09:30–/)
  })
})

/** What the page gives the tracks at a width, measured, attached to the test. */
async function measured(page: Page, size: { height: number; width: number }) {
  await open(page, 'ready', size)
  const { width } = await laneOf(page, 'main')
  const [name, lane, tracks, section] = await Promise.all([
    rect(page.locator('tr[data-id="main"] th')),
    rect(page.locator('tr[data-id="main"] td')),
    rect(page.locator('figure[data-state]')),
    rect(page.locator('[data-region="section"]')),
  ])
  await test.info().attach('widths.json', {
    body: JSON.stringify({
      lane: width,
      section: section.width,
      tracks: tracks.width,
      window: size.width,
    }),
    contentType: 'application/json',
  })
  return { lane, name, tracks }
}

test.describe('layouts', () => {
  for (const size of WIDTHS.slice(0, 3)) {
    test(`at ${size.width} px the names stand beside the lanes`, async ({ page }) => {
      const { lane, name, tracks } = await measured(page, size)
      expect(tracks.width).toBeGreaterThanOrEqual(580)
      expect(lane.x).toBeGreaterThanOrEqual(name.x + name.width)
      expect(Math.abs(lane.y + lane.height / 2 - (name.y + name.height / 2))).toBeLessThan(2)
      expect(lane.x + lane.width).toBeLessThanOrEqual(tracks.x + tracks.width + 1)
      // The buttons zoom at every width, as under the narrow layout.
      await expect(page.locator('[data-zoom]')).toHaveCount(3)
      await requestedShot(page, `ready-${size.width}-ru`)
    })
  }

  for (const size of [{ height: 800, width: 600 }, ...WIDTHS.slice(4)]) {
    test(`at ${size.width} px the names stand over the lanes`, async ({ page }) => {
      const { lane, name, tracks } = await measured(page, size)
      expect(tracks.width).toBeLessThan(580)
      expect(lane.y).toBeGreaterThanOrEqual(name.y + name.height - 1)
      expect(lane.x).toBeCloseTo(tracks.x, 0)
      expect(lane.width).toBeCloseTo(tracks.width, 0)
      await requestedShot(page, `ready-${size.width}-ru`)
    })
  }

  for (const [width, layout] of [
    [579, 'stacked'],
    [580, 'beside'],
    [581, 'beside'],
  ] as const) {
    test(`at a ${width} px timeline the names are ${layout}`, async ({ page }) => {
      const tracks = await open(page, 'ready', WIDTHS[2])
      await setTracksWidth(tracks, width)
      await expect.poll(() => trackLayout(page, tracks)).toEqual({ width, layout })
    })
  }

  for (const size of [WIDTHS[0], WIDTHS[4]]) {
    test(`at ${size.width} px the buttons zoom in and back to the whole scope`, async ({
      page,
    }) => {
      await open(page, 'ready', size, 'en')
      const { lane } = await laneOf(page, 'main')
      // The last work before the night stands near the field's middle, which the buttons zoom about.
      const whole = await box(stretch(lane, 13))
      const back = page.locator('[data-zoom="whole"]')
      await expect(page.locator('[data-zoom]')).toHaveCount(3)
      await expect(back).toBeDisabled()
      await page.locator('[data-zoom="in"]').click()
      await expect.poll(() => markWidth(stretch(lane, 13))).toBeCloseTo(whole.width * 2, 0)
      await expect(back).toBeEnabled()
      await requestedShot(page, `zoomed-${size.width}-en`)
      await back.click()
      await expect.poll(() => markWidth(stretch(lane, 13))).toBeCloseTo(whole.width, 0)
      await expect(back).toBeDisabled()
      await requestedShot(page, `ready-${size.width}-en`)
    })
  }
})

test.describe('states', () => {
  test('loading holds the place with empty lanes under the one loading panel', async ({ page }) => {
    const tracks = await open(page, 'loading')
    await expect(tracks).toHaveAttribute('data-state', 'loading')
    await expect(page.locator('tbody tr[data-id]')).toHaveCount(0)
    await expect(page.locator('.timeline-placeholder-lane')).toHaveCount(3)
    await expect(page.locator('.timeline-placeholder-lane').first()).toBeVisible()
    await requestedShot(page, 'loading-1280-ru')
  })

  for (const size of WIDTHS)
    test(`at ${size.width} px the read's end moves nothing the loading held the place of`, async ({
      page,
    }) => {
      await open(page, 'loading', size)
      const held = await heldPlaces(page)
      await open(page, 'ready', size)
      await laneOf(page, 'main')
      expect(await heldPlaces(page)).toEqual(held)
    })

  test('the check finds a held place that moves', async ({ page }) => {
    // The present control of the equality above: the same reading of a loading page whose
    // overview's place is pushed down by one row tells it from the read page.
    await open(page, 'loading')
    await page
      .locator('.timeline-placeholder-overview')
      .evaluate((node) => node.style.setProperty('margin-block-start', '24px'))
    const moved = await heldPlaces(page)
    await open(page, 'ready')
    await laneOf(page, 'main')
    expect(await heldPlaces(page)).not.toEqual(moved)
  })

  test('an empty scope says so in words', async ({ page }) => {
    const tracks = await open(page, 'empty')
    await expect(tracks).toHaveAttribute('data-state', 'empty')
    await expect(tracks).toContainText('Работы за это время нет')
    await expect(page.locator('tbody tr[data-id]')).toHaveCount(0)
    await requestedShot(page, 'empty-1280-ru')
  })

  test('read in part, a line over the tracks says how much is read again', async ({ page }) => {
    await open(page, 'partial')
    await expect(page.locator('[data-note="counted"]')).toHaveText('Перечитано 62 % прогонов')
    await expect(page.locator('tbody tr[data-id]')).toHaveCount(4)
    await requestedShot(page, 'partial-1280-ru')
  })

  test('an open session runs to now, hatched, its cards that may move underlined', async ({
    page,
  }) => {
    await open(page, 'open')
    const { lane, width } = await laneOf(page, 'main')
    const running = lane.locator('rect[data-open]')
    await expect(running).toHaveCount(1)
    await expect(running).toHaveClass(/hatched/)
    await expect(running).toHaveAttribute('data-stretch', '17')
    expect(await markEnd(running)).toBeCloseTo(width, 0)
    await expect(lane.locator('[data-mark="provisional"]')).toHaveCount(2)
    const { lane: calls } = await laneOf(page, 'main:calls')
    const openCall = calls.locator('rect[data-open]')
    await expect(openCall).toHaveCount(1)
    await expect(openCall).toHaveAccessibleName(/Держал 10\s+мин, Шёл идёт$/u)
    await expect(page.locator('.timeline-legend [data-mark="hatch"]')).toHaveText('идёт')
    await expect(page.locator('.timeline-legend [data-mark="underline"]')).toHaveText(
      'Карточка ещё может смениться',
    )
    await running.hover()
    await expect(page.getByRole('tooltip')).toContainText('22:40 – сейчас')
    await requestedShot(page, 'open-1280-ru')
  })

  test("a card's strip stands over its tracks: claim, state, question, no work", async ({
    page,
  }) => {
    await open(page, 'card')
    const rows = page.locator('tbody tr[data-id]')
    await expect(rows).toHaveCount(8)
    await expect
      .poll(() => named(rows, 'id').then((ids) => ids.slice(0, 5)))
      .toEqual(['strip:claim', 'strip:state', 'strip:question', 'strip:idle', 'main'])
    const { lane } = await laneOf(page, 'strip:state')
    await expect(lane.locator('text')).toContainText(['В работе'])
    await stretch(lane, 1).hover()
    await expect(page.getByRole('tooltip')).toContainText('в состоянии 13 ч 50 мин')
    await requestedShot(page, 'card-1280-ru')
  })

  for (const kase of ['loading', 'empty', 'partial', 'open', 'card']) {
    test(`${kase} at 390 px`, async ({ page }) => {
      const tracks = await open(page, kase, WIDTHS[4])
      await expect(tracks).toHaveAttribute('data-state', /^(?:loading|empty|ready)$/)
      await requestedShot(page, `${kase}-390-ru`)
    })
  }
})
