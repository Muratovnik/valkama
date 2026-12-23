/**
 * How high the overview's chart stands, and the three figures over it, in the real app. The
 * oracle is the requirement: the chart's drawing field — where its columns stand, without the
 * scale's figures and the steps' names — is never lower than 200 pixels at 1440 by 900 with
 * none, one or two changes of the accounts on the chart; where the panel lacks the room it
 * scrolls instead of the chart shrinking, a tall window's room goes to the chart, and a second
 * look at the same box changes nothing. Each of the three figures draws a small trend of its own
 * measure, said in words, and nothing moves as the pointer passes them. Each run prints what it
 * measured.
 *
 * The field's room is laid out, not measured and written back, so a chart drawn late — its read
 * landing after the rest of the overview, landing on a retry after a failure, or drawn again after
 * its table — stands at the room at once, and so does a field whose room changes with no markup
 * changed, as a font arriving changes it, with no ResizeObserver loop reported to the window; nor
 * is one reported on a walk through every section and back with every read landing late.
 *
 * The chart is drawn before the reads its marks' keys wait on, the accounts and the period
 * before's steps, and its legend keeps their keys' room while they are read (DESIGN, Analytics,
 * the legend's rule), so at 1280 and 1024, where those keys take a legend line of their own, the
 * reads landing after the chart with the marks move neither the legend nor the field under it.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { LEGEND_SERIES, pageAt, record, serve } from './analyticsPage.ts'
import { shot } from './boardPage.ts'
import { openOverview, WORLD } from './overviewPage.ts'
import { CHANGES } from './served/analyticsOverviewField.ts'
import { test } from './test.ts'
import { keepWindowErrors } from './windowErrors.ts'

/** The chart's plot and the room the panel leaves under the cards, inside its padding. */
async function plotAndRoom(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.analytics-panel')
    const plot = document.querySelector('.overview-chart [data-region="field"]')
    const cards = document.querySelector('.overview-cards')
    if (!panel || !plot || !cards) throw new Error('no overview')
    const { x, y, width, height } = plot.getBoundingClientRect()
    const padding = Number.parseFloat(getComputedStyle(panel).paddingBlockEnd)
    const room =
      panel.getBoundingClientRect().bottom - padding - cards.getBoundingClientRect().bottom
    const scrolls = panel.scrollHeight > panel.clientHeight
    return { plot: { x, y, width, height }, room: Math.round(room), scrolls, padding }
  })
}

/** The height of the chart's drawing field. */
async function fieldHeight(page: Page) {
  const measured = await plotAndRoom(page)
  return measured.plot.height
}

/**
 * Whether the field gives the panel's box what it has: the panel scrolls with the field at its
 * floor, or the field takes the room the cards leave, to the pixel. A box short of the floor by
 * no more than the air under the cards gives up that air instead of scrolling by it alone, the
 * field at its floor and the cards whole inside the panel's edge (the overview fit's spec).
 */
const fillsOrScrolls = (measured: Awaited<ReturnType<typeof plotAndRoom>>) => {
  const atFloor = Math.round(measured.plot.height) === 200
  if (measured.scrolls) return atFloor
  if (measured.room >= 0) return measured.room < 2
  return atFloor && -measured.room <= measured.padding
}

for (const locale of ['ru', 'en'] as const)
  test(`${locale}: the plot grows from 1440 by 900 into the space a tall window leaves`, async ({
    page,
  }, info) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await serve(page, WORLD)
    await openOverview(page, 1440, 900)
    const usual = await plotAndRoom(page)
    await record(info, `usual ${locale}`, usual)
    await page.setViewportSize({ width: 1920, height: 1320 })
    await expect.poll(async () => fieldHeight(page)).toBeGreaterThanOrEqual(280)
    // The field can grow before the resize observer gives back the short window's end inset.
    await expect
      .poll(async () => {
        const measured = await plotAndRoom(page)
        return measured.room
      })
      .toBeGreaterThanOrEqual(0)
    const tall = await plotAndRoom(page)
    await page.screenshot(shot(info, `overview-${locale}-1920.png`))
    await record(info, `tall ${locale}`, tall)
    expect(tall.room).toBeGreaterThanOrEqual(0)
    expect(tall.room).toBeLessThan(40)
    expect(tall.scrolls).toBe(false)
    const page1920 = await page.evaluate(() => [
      document.documentElement.scrollHeight,
      document.documentElement.clientHeight,
    ])
    expect(page1920[0]).toBe(page1920[1])
    // At 1440 by 900 the plot, across the panel, keeps at least 200 pixels.
    expect(Math.round(usual.plot.height)).toBeGreaterThanOrEqual(200)
    expect(Math.round(usual.plot.width)).toBeGreaterThanOrEqual(800)
    for (const [width, height] of [
      [1919, 1079],
      [1921, 1081],
      [1441, 901],
      [1439, 899],
      [1440, 650],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height })
      await twoFrames(page)
      const box = await plotAndRoom(page)
      await record(info, `${locale} ${width}×${height}`, box)
      expect(box.plot.height).toBeGreaterThanOrEqual(200)
      expect(fillsOrScrolls(box)).toBe(true)
    }
    await openOverview(page, 390, 844, pageAt({ open: 'section' }))
    const phone = await plotAndRoom(page)
    await page.screenshot(shot(info, `overview-${locale}-390.png`))
    await record(info, `phone ${locale}`, phone)
    expect(phone.plot.height).toBeGreaterThanOrEqual(200)
    expect(fillsOrScrolls(phone)).toBe(true)
  })

/** The frames a second look is given, a second of them at sixty a second. */
const LOOK_FRAMES = 60

/**
 * How many times the overview's panel rewrote its own style over `LOOK_FRAMES` frames: the
 * field's height is set there, so a second look at the same box that changed it would show here.
 * Counted in the page's frames, which a box measured again is drawn in, and not in time.
 */
const restyles = (page: Page) =>
  page.evaluate(
    (frames) =>
      new Promise<number>((resolve) => {
        const panel = document.querySelector('.overview-panel')
        if (!panel) throw new Error('no overview')
        let count = 0
        const watch = new MutationObserver((changes) => {
          count += changes.length
        })
        watch.observe(panel, { attributes: true, attributeFilter: ['style'] })
        let left = frames
        const step = () => {
          left -= 1
          if (left > 0) {
            requestAnimationFrame(step)
            return
          }
          watch.disconnect()
          resolve(count)
        }
        requestAnimationFrame(step)
      }),
    LOOK_FRAMES,
  )

for (const { changes, world } of CHANGES)
  test(`at 1440 by 900 the chart's field keeps 200 pixels with ${changes} account changes, and the panel scrolls instead`, async ({
    page,
  }, info) => {
    await serve(page, world)
    const panel = await openOverview(page, 1440, 900)
    // The tasks', the models' and the projects' cards (`OverviewPanel`), five rows each.
    const cards = panel.locator('[data-card]')
    await expect(cards).toHaveCount(3)
    for (const card of await cards.all()) await expect(card.locator('.ranked-row')).toHaveCount(5)
    // The lines up the plot; the legend keys the line once, apart from them.
    await expect(panel.locator('[data-region="field"] [data-mark="change"]')).toHaveCount(changes)
    // Across the panel the legend takes one line.
    const legendLines = await panel
      .locator(`.overview-chart ${LEGEND_SERIES}`)
      .evaluateAll(
        (keys) => new Set(keys.map((key) => Math.round(key.getBoundingClientRect().top))).size,
      )
    expect(legendLines).toBe(1)
    await expect.poll(async () => fieldHeight(page)).toBeGreaterThanOrEqual(200)
    const measured = await plotAndRoom(page)
    const box = await panel.evaluate((element) => [element.scrollHeight, element.clientHeight])
    // A second look at the same box changes nothing: the field holds still, and so does its style.
    const again = await restyles(page)
    const settled = await plotAndRoom(page)
    await record(info, `field with ${changes} account changes`, {
      ...measured,
      box,
      legendLines,
      restyles: again,
    })
    expect(Math.round(measured.plot.height)).toBeGreaterThanOrEqual(200)
    expect(settled.plot.height).toBe(measured.plot.height)
    expect(again).toBe(0)
    // What the panel lacks the room for, it scrolls, the field at its floor; the document never does.
    expect(fillsOrScrolls(measured), 'the field fills the box or the panel scrolls').toBe(true)
    const documentBox = await page.evaluate(() => [
      document.documentElement.scrollHeight,
      document.documentElement.clientHeight,
    ])
    expect(documentBox[0]).toBe(documentBox[1])
  })

/** Opens the overview of the full week at a window, its days drawn as their chart. */
async function fieldAt(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.goto(pageAt({ open: 'section' }))
  const days = page.locator('.analytics-panel .spending-days')
  await expect(days).toBeVisible()
  await expect(days).toHaveAttribute('data-shown', 'chart')
  await expect(days.locator('.period-field')).toBeVisible()
  await expect.poll(async () => fieldHeight(page)).toBeGreaterThanOrEqual(200)
  const measured = await plotAndRoom(page)
  const nav = await page.evaluate(() => {
    const shell = document.querySelector('.app-nav-frame')
    return Math.round(shell?.getBoundingClientRect().width ?? 0)
  })
  return { width, height, field: Math.round(measured.plot.height), scrolls: measured.scrolls, nav }
}

test('the chart’s field keeps its floor at every supported window', async ({ page }, info) => {
  await serve(page, CHANGES[2]?.world)
  const fields = []
  for (const [width, height] of [
    [390, 844],
    [1024, 768],
    [1440, 900],
    [1920, 1080],
  ] as const)
    fields.push(await fieldAt(page, width, height))
  await record(info, 'field heights', fields)
  for (const field of fields)
    expect(field.field, `${field.width}×${field.height}`).toBeGreaterThanOrEqual(200)
})

/** Where every part of the three figures and the chart's field stands, to the pixel. */
const figuresLayout = (page: Page) =>
  page.evaluate(() => {
    const parts = [
      ...document.querySelectorAll(
        '.spending-tiles .segmented-option, .spending-tiles .segmented-option *',
      ),
      ...document.querySelectorAll('.overview-chart .period-field, .overview-cards'),
    ]
    return parts.map((part) => {
      const { x, y, width, height } = part.getBoundingClientRect()
      return [x, y, width, height].map((side) => Math.round(side)).join(',')
    })
  })

test('each of the three figures draws its own trend, and nothing moves under the pointer', async ({
  page,
}, info) => {
  await serve(page, CHANGES[2]?.world)
  const panel = await openOverview(page, 1440, 900)
  const cells = panel.getByRole('radiogroup', { name: 'What the charts show' }).getByRole('radio')
  await expect(cells).toHaveCount(3)
  const trends = []
  for (const cell of await cells.all()) {
    const trend = cell.getByRole('img')
    await expect(trend).toHaveCount(1)
    // The week to Wednesday: a column's place for each of its days.
    await expect(trend.locator('.mini-trend-period')).toHaveCount(3)
    const label = (await trend.getAttribute('aria-label')) ?? ''
    expect(label).toMatch(/ per day from .+ to .+: highest .+, last .+ running$/u)
    trends.push({ label, box: await trend.boundingBox() })
  }
  await record(info, 'trends', trends)
  // Their own measures, not the one chosen: three different sentences, one height.
  expect(new Set(trends.map((trend) => trend.label)).size).toBe(3)
  expect(new Set(trends.map((trend) => Math.round(trend.box?.height ?? 0))).size).toBe(1)

  await page.mouse.move(0, 0)
  const resting = await figuresLayout(page)
  for (const cell of await cells.all()) {
    await cell.hover()
    expect(await figuresLayout(page)).toEqual(resting)
    await cell.locator('.mini-trend').hover()
    expect(await figuresLayout(page)).toEqual(resting)
  }
})

/**
 * The page over the double, the read the chart draws — the period by project, which the
 * projects' card shares — held until `answer`, or refused until then.
 */
async function serveChartRead(page: Page, opening: 'fail' | 'hold') {
  let chart: 'answer' | 'fail' | 'hold' = opening
  let land: (() => void) | undefined
  const landed = new Promise<void>((resolve) => {
    land = resolve
  })
  await serve(page, WORLD)
  // Registered last, so it is asked first.
  await page.route('**/api/analytics/usage?*', async (route) => {
    const byProject = new URL(route.request().url()).searchParams.get('group_by') === 'project'
    if (byProject && chart === 'hold') await landed
    return byProject && chart === 'fail'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      : route.fallback()
  })
  return {
    answer: () => {
      chart = 'answer'
      land?.()
    },
  }
}

/** Two of the page's frames, each laid out, measured and drawn. */
const twoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
  )

/** A window tall enough that the field stands over its floor, in the room under the cards. */
const TALL = { width: 1440, height: 1480 }

/** The field stands at the room the panel leaves it, over its floor, and nothing was reported. */
async function expectFieldAtRoom(page: Page, errors: () => Promise<string[]>) {
  await expect(page.locator('.overview-chart .period-field')).toHaveCount(1)
  await twoFrames(page)
  const measured = await plotAndRoom(page)
  expect(await errors(), 'errors reported to the window').toEqual([])
  expect(measured.scrolls).toBe(false)
  expect(measured.room).toBeGreaterThanOrEqual(0)
  expect(measured.room).toBeLessThan(2)
  expect(Math.round(measured.plot.height)).toBeGreaterThan(200)
  return measured
}

test('a chart whose read lands after the rest of the overview stands at the room at once', async ({
  page,
}, info) => {
  const errors = await keepWindowErrors(page)
  const chart = await serveChartRead(page, 'hold')
  await page.setViewportSize(TALL)
  await page.goto(pageAt())
  const panel = page.locator('.analytics-panel .overview-panel')
  await expect(panel.getByRole('radiogroup', { name: 'What the charts show' })).toBeVisible()
  await expect(panel.locator('.overview-top .ranked-row').first()).toBeVisible()
  // The panel has been measured with no chart in it, and more than once.
  await twoFrames(page)
  await expect(page.locator('.overview-chart .period-field')).toHaveCount(0)
  chart.answer()
  await record(info, 'landed late', await expectFieldAtRoom(page, errors))
})

test('a chart whose read failed stands at the room once a read again lands', async ({
  page,
}, info) => {
  const errors = await keepWindowErrors(page)
  const chart = await serveChartRead(page, 'fail')
  await page.setViewportSize(TALL)
  await page.goto(pageAt())
  const failed = page.locator('.overview-chart').getByRole('alert')
  await expect(failed).toHaveText(
    'The period by project could not be loaded, so its chart is not drawn.',
  )
  await twoFrames(page)
  chart.answer()
  await page.locator('.analytics-refresh').click()
  await expect(failed).toHaveCount(0)
  await record(info, 'after a failure', await expectFieldAtRoom(page, errors))
})

test('a change of height no markup carries, as a font arriving makes, leaves the field at the room', async ({
  page,
}, info) => {
  const errors = await keepWindowErrors(page)
  await serve(page, WORLD)
  await openOverview(page, TALL.width, TALL.height)
  const before = await expectFieldAtRoom(page, errors)
  // The air between the parts of a section wider, by a token of the page's own and with nothing
  // inside the overview rewritten, as a font arriving changes a height: the panel's box stays.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--space-section-part', '40px')
  })
  const after = await expectFieldAtRoom(page, errors)
  await record(info, 'larger type', { before, after })
  expect(after.plot.height).not.toBe(before.plot.height)
})

/** Every read of the period held for a while before it lands, as a slow server answers. */
async function serveSlowly(page: Page) {
  await serve(page, WORLD)
  await page.route('**/api/analytics/usage?*', async (route) => {
    await new Promise((resolve) => {
      setTimeout(resolve, 150)
    })
    return route.fallback()
  })
}

test('a walk through every section and back, each read landing late, reports nothing to the window', async ({
  page,
}, info) => {
  const errors = await keepWindowErrors(page)
  await serveSlowly(page)
  await openOverview(page, TALL.width, TALL.height)
  const rail = page.locator('.analytics-rail')
  const sections = await rail
    .locator('[data-section]')
    .evaluateAll((tiles) => tiles.map((tile) => (tile as HTMLElement).dataset.section ?? ''))
  expect(sections.length).toBeGreaterThan(3)
  const overview = rail.locator('[data-section="overview"]')
  for (const section of sections.filter((one) => one !== 'overview')) {
    await rail.locator(`[data-section="${section}"]`).click()
    // Back before the section's reads land, so they and the overview's land late, in turn.
    await overview.click()
    await expect(page.locator('.analytics-panel .overview-panel')).toBeVisible()
  }
  await expectFieldAtRoom(page, errors)
  await record(info, 'sections walked', sections)
})

test('a chart drawn again after its table, in a window grown meanwhile, stands at the room at once', async ({
  page,
}, info) => {
  const errors = await keepWindowErrors(page)
  await serve(page, WORLD)
  await openOverview(page, 1440, 900)
  const days = page.locator('.overview-chart')
  await days.getByRole('radio', { name: 'Table' }).click()
  await expect(page.locator('.overview-chart .period-field')).toHaveCount(0)
  await page.setViewportSize(TALL)
  await twoFrames(page)
  await days.getByRole('radio', { name: 'Chart' }).click()
  await record(info, 'drawn again', await expectFieldAtRoom(page, errors))
})

/** Whether a read is one the chart's marks' keys wait on: the accounts or the period before's steps. */
function keyRead(url: string) {
  const query = new URL(url).searchParams
  const by = query.get('group_by')
  // The week before is asked from a moment, this week from its Monday.
  return by === 'seat' || (by === 'project' && (query.get('from')?.includes('T') ?? false))
}

/** The height of the overview chart's legend and the top of its field. */
const legendAndField = (page: Page) =>
  page.evaluate(() => {
    const legend = document.querySelector('.overview-chart [data-hint-list="legend"]')
    const field = document.querySelector('.overview-chart [data-region="field"]')
    if (!legend || !field) throw new Error('no chart')
    return {
      legend: legend.getBoundingClientRect().height,
      field: field.getBoundingClientRect().top,
    }
  })

for (const [width, height] of [
  [1280, 800],
  [1024, 768],
] as const)
  test(`at ${width} the reads the chart's keys wait on land after it and move nothing`, async ({
    page,
  }, info) => {
    let release: (() => void) | undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await serve(page, CHANGES[2]?.world)
    // Registered last, so it is asked first.
    await page.route('**/api/analytics/usage?*', async (route) => {
      if (keyRead(route.request().url())) await held
      return route.fallback()
    })
    await page.setViewportSize({ width, height })
    await page.goto(pageAt({ open: 'section' }))
    const field = page.locator('.overview-chart [data-region="field"]')
    await expect(field).toBeVisible()
    await expect(page.locator('.overview-top .ranked-row').first()).toBeVisible()
    // Drawn with neither read in hand: no mark of either.
    await expect(field.locator('[data-mark="before"]')).toHaveCount(0)
    await expect(field.locator('[data-mark="change"]')).toHaveCount(0)
    await twoFrames(page)
    const drawn = await legendAndField(page)
    release?.()
    // The world's accounts change twice, and its period before worked.
    await expect(field.locator('[data-mark="change"]')).toHaveCount(2)
    await expect(field.locator('[data-mark="before"]')).not.toHaveCount(0)
    await twoFrames(page)
    const landed = await legendAndField(page)
    await record(info, `keys landing at ${width}`, { drawn, landed })
    expect(Math.abs(landed.legend - drawn.legend), 'the legend').toBeLessThanOrEqual(0.5)
    expect(Math.abs(landed.field - drawn.field), 'the field').toBeLessThanOrEqual(0.5)
  })
