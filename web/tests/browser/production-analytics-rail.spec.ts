/**
 * The tiles of the Analytics page's rail in the real app, at the widths it is used at: beside the
 * panel at 1440 pixels, as the list of sections at 1024 and 390.
 *
 * A tile keeps its size and its place while its figures are read, when they arrive, when a new
 * period or measure changes them, and while the pointer passes over it: every tile's box is the
 * same to the pixel through all of it. What one change of the view asks is counted: a dimension
 * a read, asked again for a new period, never for a new measure or section. The tile of the tokens
 * by kind stands after the overview's and reads the page's own answer, so it asks nothing, and with
 * it the overview still fits the window, the rail scrolling on its own. Each run prints what it
 * measured.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { WAIT_MARK } from '../fixtures/waits.ts'
import { pageAt, record, serve } from './analyticsPage.ts'
import { centre, shot } from './boardPage.ts'
import { hint } from './hintFramesPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { choosePeriodListed, pressPeriod } from './periodList.ts'
import { test } from './test.ts'

/**
 * Where every tile of the rail stands, to the fraction of a pixel, on the page as if the rail
 * were not scrolled: pointing at a tile out of view scrolls the rail to it, which moves no tile.
 */
const tiles = (page: Page) =>
  page.evaluate(() => {
    const scrolled = document.querySelector('.analytics-page-rail')?.scrollTop ?? 0
    return [...document.querySelectorAll('.analytics-rail-entry')].map((entry) => {
      const { x, y, width, height } = entry.getBoundingClientRect()
      return { section: (entry as HTMLElement).dataset.section, x, y: y + scrolled, width, height }
    })
  })

/** The words every tile leads with, which say whether its figures have arrived. */
const leads = (page: Page) => page.locator('.analytics-rail .rail-tile-lead').allTextContents()

/** Holds every read of the usage until `release` is called, then answers it as `serve` does. */
async function holdReads(page: Page) {
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/analytics/usage?*', async (route) => {
    await gate
    await route.fallback()
  })
  return () => release?.()
}

/** Every read of the usage the page asks, in order, by its query. */
function countReads(page: Page) {
  const asked: URLSearchParams[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/analytics/usage') asked.push(url.searchParams)
  })
  return asked
}

/**
 * Every tile drawn and none still loading. The tiles are waited for first: before the page draws
 * them there are no leads and nothing busy, which would pass the two checks below at once.
 */
const settled = async (page: Page) => {
  await expect(page.locator('.analytics-rail-entry').first()).toBeVisible()
  await expect(page.locator('.analytics-rail .wait-outline')).toHaveCount(0)
  await expect(page.locator('.analytics-rail [aria-busy="true"]')).toHaveCount(0)
}

for (const [width, choosePeriod] of [
  [1440, pressPeriod],
  [1024, pressPeriod],
  [390, choosePeriodListed],
] as const)
  test(`at ${width}px a tile keeps its size and place as its figures are read, arrive, change and are pointed at`, async ({
    page,
  }, info) => {
    await serve(page)
    const release = await holdReads(page)
    await page.setViewportSize({ width, height: 900 })
    await page.goto(pageAt())
    await expect(page.locator(`.analytics-rail .rail-tile-lead ${WAIT_MARK}`).first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const reading = await tiles(page)

    release()
    await settled(page)
    const arrived = await tiles(page)
    expect(arrived, 'the figures arrived').toEqual(reading)
    const words = await leads(page)
    expect(words.filter((lead) => lead === '')).toEqual([])

    // A new period: the tiles say other figures in the same boxes.
    await choosePeriod(page, 'Past 4 weeks')
    await settled(page)
    expect(await tiles(page), 'a new period').toEqual(reading)

    // The pointer over each tile in turn moves none of them.
    for (const entry of await page.locator('.analytics-rail-entry').all()) {
      await entry.hover()
      expect(await tiles(page), 'pointed at').toEqual(reading)
    }
    const task = page.locator('.analytics-rail-entry[data-section="work_item"]')
    const lead = task.locator('.rail-tile-lead')
    // The number of tasks stands beside the section's name and its words in the description.
    await expect(task.locator('[data-rail-figure]')).toHaveText('12')
    await expect(task).toHaveAccessibleDescription(/^12 values/u)
    const summary = await lead.evaluate((line) => {
      const before = line
        .closest('button')
        ?.querySelector('[data-rail-name]')
        ?.getBoundingClientRect()
      if (!before) throw new Error('Missing the name')
      const box = line.getBoundingClientRect()
      return {
        gap: box.top - before.bottom,
        lines: box.height / Number.parseFloat(getComputedStyle(line).lineHeight),
        clipped: line.scrollHeight > line.clientHeight || line.scrollWidth > line.clientWidth,
      }
    })
    expect.soft(summary.gap).toBeGreaterThanOrEqual(4)
    expect.soft(width !== 390 || summary.lines >= 1.95).toBe(true)
    // In the full-width list the whole task fits. Beside the panel both ways to the full name work.
    const full = /Rework the import of very long planning documents into the board, part 1/u
    await expect(task).toHaveAccessibleDescription(full)
    await expect(lead).toContainText(full)
    expect(summary.clipped).toBe(width === 1440)
    await task.scrollIntoViewIfNeeded()
    await expectNoSilentClipping(page, `rail at ${width}px`, '.analytics-rail')
    await page.locator('.analytics-rail').screenshot(shot(info, `analytics-rail-${width}.png`))
    await record(info, `analytics rail ${width}`, { tiles: reading.length, words })
  })

test('a clipped task beside a report is readable by keyboard and pointer', async ({ page }) => {
  await serve(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pageAt())
  await settled(page)
  const task = page.locator('.analytics-rail-entry[data-section="work_item"]')
  const full = /Rework the import of very long planning documents into the board, part 1/u
  await task.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(task).toBeFocused()
  await expect(hint(page)).toContainText(full)
  await page.keyboard.press('Escape')
  await expect(hint(page)).toBeHidden()
  await task.locator('.rail-tile-lead').hover()
  await expect(hint(page)).toContainText(full)
})

test('a new measure changes what the tiles say, in the same boxes, and asks nothing', async ({
  page,
}) => {
  await serve(page)
  const asked = countReads(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pageAt())
  await settled(page)
  const before = { boxes: await tiles(page), words: await leads(page), reads: asked.length }
  await page.locator('.spending-tiles .segmented-option').nth(1).click()
  await expect(page.locator('.spending-days h3')).toContainText('Tokens')
  await expect.poll(() => leads(page)).not.toEqual(before.words)
  expect(await tiles(page)).toEqual(before.boxes)
  expect(asked, 'reads asked for a measure').toHaveLength(before.reads)
})

test('one change of the view asks a read a dimension, and none for a measure or a section', async ({
  page,
}, info) => {
  await serve(page)
  const asked = countReads(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pageAt())
  await settled(page)
  const groups = (from: number) => asked.slice(from).map((query) => query.get('group_by') ?? '')
  const opened = groups(0)

  let from = asked.length
  await page
    .getByRole('navigation', { name: 'Sections of the usage' })
    .getByRole('button', { name: 'Model', exact: true })
    .click()
  await expect(page.locator('.spending-bars h3')).toHaveText('Agent time by model')
  await settled(page)
  const section = groups(from)

  from = asked.length
  await page.getByRole('radio', { name: 'Past 4 weeks' }).click()
  await settled(page)
  const period = groups(from)

  await record(info, 'analytics rail reads', {
    opened: opened.length,
    section: section.length,
    period: period.length,
    opened_by: opened,
  })
  // Opening: the page's read of the week by task beside the same days before and by account, the
  // week before by project, whose steps the overview outlines, and by model, which explain its
  // change, and the rail's dimension and context composition reads.
  // A read two parts ask is asked once: the rail's tiles of tasks and accounts are the page's own
  // reads, and the overview's cards of models, roles and projects are the rail's tiles of them.
  const dimensions = [
    'work_item',
    'seat',
    'account',
    'project',
    'executor',
    'role',
    'launch_class',
    'model',
    'effort',
    'environment',
    'context_source',
  ]
  expect(opened.toSorted()).toEqual([...dimensions, 'work_item', 'project', 'model'].toSorted())
  // Another section asks nothing: the week by model is the rail's tile of models, the week before
  // the overview's, and the accounts are the ones the view has.
  expect(section).toEqual([])
  // The models tile shares the current part of the panel's comparison. No second model read.
  expect(period.toSorted()).toEqual(dimensions.toSorted())
  const comparisons = asked.slice(from).filter((query) => query.get('compare') === 'true')
  expect(comparisons.map((query) => query.get('group_by'))).toEqual(['model'])
})

for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
] as const)
  test(`at ${width}×${height} the tile of the tokens by kind follows the overview's and the overview still fits`, async ({
    page,
  }, info) => {
    await serve(page)
    const asked = countReads(page)
    await page.setViewportSize({ width, height })
    await page.goto(pageAt())
    await settled(page)
    await page.evaluate(() => document.fonts.ready)
    // Under load the rail can still be drawing once the reads settle: wait for its first entries.
    const entries = page.locator('.analytics-rail-entry')
    await expect(entries.nth(0)).toHaveAttribute('data-section', 'overview')
    await expect(entries.nth(1)).toHaveAttribute('data-section', 'token_kind')
    const sections = await entries.evaluateAll((all) =>
      all.map((entry) => (entry as HTMLElement).dataset.section),
    )

    // The largest kind the tokens figure counts and its share; the double's input is half of it.
    const tile = page.locator('.analytics-rail-entry[data-section="token_kind"]')
    await expect(tile.locator('.rail-tile-lead')).toHaveText('Input')
    await expect(tile.locator('.rail-tile-aside')).toHaveText('50%')
    await expect(tile.locator('[data-rail-figure]')).toHaveText('3')
    await expect(tile).toHaveAccessibleDescription(/^3 kinds/u)
    await expect(tile.locator('[role="img"]')).toHaveAttribute(
      'aria-label',
      'Shares of Newly processed tokens: Input 50%, Output 30%, Cache write for 5 min 20%',
    )

    const fit = await page.evaluate(() => {
      const rail = document.querySelector('.analytics-page-rail')
      return {
        document: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        rail: rail ? rail.scrollHeight - rail.clientHeight : -1,
        railScrolls: rail ? getComputedStyle(rail).overflowY : '',
      }
    })
    await record(info, `analytics rail kinds ${width}x${height}`, { sections, fit })
    expect(fit.document, 'the document scrolls').toBe(0)
    expect(fit.railScrolls).toBe('auto')

    // The section reads the page's own answer: choosing it asks nothing.
    const before = asked.length
    await tile.click()
    await expect(page.locator('.kinds-panel')).toBeVisible()
    await settled(page)
    expect(asked, 'reads asked for the tokens by kind').toHaveLength(before)
  })

test('dragging a rail section preserves the active page and its new place after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page)
  await page.goto(pageAt())
  const rail = page.locator('.analytics-rail')
  const sections = rail.locator('[data-section]')
  await expect(sections.first()).toHaveAccessibleName('Overview')
  const moved = sections.nth(2)
  await moved.hover()
  const name = (await moved.locator('.analytics-rail-name').textContent()) ?? ''
  expect(name).toMatch(/\S/u)
  const handle = rail.getByRole('button', { name: `Move ${name}`, exact: true })
  await handle.hover()
  await page.mouse.down()
  const first = await centre(sections.first())
  await page.mouse.move(first.x, first.y, { steps: 5 })
  const ghost = page.locator('[data-drag-ghost]')
  await expect(ghost).toContainText(name)
  await expect(ghost).toHaveCSS('pointer-events', 'none')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
  await expect(sections.first()).toHaveAccessibleName('Overview')
  await handle.dragTo(sections.first(), { targetPosition: { x: 8, y: 3 } })
  await expect(sections.first()).toHaveAccessibleName(name)
  await expect(rail.locator('[aria-current="page"]')).toHaveAttribute('data-section', 'overview')
  await page.reload()
  await expect(rail.locator('[data-section]').first()).toHaveAccessibleName(name)
})

test('a keyboard can move a section without navigating away and restore the order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page)
  await page.goto(pageAt())
  const rail = page.locator('[data-analytics-rail]')
  const current = rail.locator('[aria-current="page"]')
  const sections = rail.locator('[data-section]')
  await expect(sections.first()).toHaveAccessibleName('Overview')
  await current.focus()
  await page.keyboard.press('Alt+Shift+ArrowDown')
  await expect(sections.nth(1)).toHaveAttribute('aria-current', 'page')
  await expect(current).toBeFocused()
  // A section is one stop: its grip is the pointer's, and its menu opens from the section.
  await page.keyboard.press('Tab')
  await expect(sections.nth(2)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(current).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(page.getByRole('menuitem', { name: 'Restore default order' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sections.first()).toHaveAttribute('aria-current', 'page')
  await expect(current).toBeFocused()
})
