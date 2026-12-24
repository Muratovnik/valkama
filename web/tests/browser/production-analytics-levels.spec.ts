/**
 * The Analytics panel lays out four levels, each with its own air and its own heading style: the
 * groups of a section 24px apart, the blocks of a group 16px, the lines of a block 8px, and a
 * heading of 15px at 600 over a section, 13px at 600 over a group and at 500 over a block, so no
 * heading is as strong as the one over it. The panel shows one section at a time, so no two sections stand
 * together to be measured.
 *
 * The quota is read with six accounts, as a workstation that holds six reads it: each account is
 * a group on a surface of its own, its windows side by side where the width allows, 32px apart
 * with a hairline between, each window's parts 12px apart and the lines of what stands now 4px,
 * so no part stands as far from the next as a window from a window. Six accounts once ran
 * together into one list 4279 pixels long, each 16px from the next under a heading as large as
 * its section's.
 *
 * The headings' elements follow how the levels nest, from the module's name, the `h1` over the
 * panel: each heading is one rank under the heading of the level around it. A section's heading
 * and its charts' and table's headings once all stood at `h2`, a flat outline under the module.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { quotaOfSix } from '../fixtures/quota.ts'
import {
  LONG_FIGURES,
  NOW,
  openReport,
  pageAt,
  record,
  serve,
  serveWithQuota,
} from './analyticsPage.ts'
import { test } from './test.ts'

/**
 * The air between each two parts of what `selector` holds that stand one under the other. A part
 * is a box the level lays out: an element shown as `display: contents` draws no box of its own,
 * so what it holds stands in its place, as the overview's chart stands in its wrapper. Read as one
 * box of no height, the wrapper once dropped out and the figures and the cards measured 359 pixels
 * apart across the chart.
 */
const gaps = (page: Page, selector: string) =>
  page.evaluate((body) => {
    const laidOut = (part: Element): Element[] =>
      getComputedStyle(part).display === 'contents'
        ? [...part.children].flatMap((child) => laidOut(child))
        : [part]
    const parts = [...(document.querySelector(body)?.children ?? [])]
      .flatMap((part) => laidOut(part))
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.height > 0)
    return parts.slice(1).flatMap((box, index) => {
      const above = parts[index]
      return above && box.top >= above.bottom - 0.5 ? [Math.round(box.top - above.bottom)] : []
    })
  }, selector)

/** The computed size and weight of the first heading `selector` finds. */
const style = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((heading) => {
      const { fontSize, fontWeight } = getComputedStyle(heading)
      return `${fontSize} ${fontWeight}`
    })

/** Opens a section of the quota from the rail. */
async function openQuota(page: Page, width: number, height: number, section: string) {
  await serveWithQuota(page, quotaOfSix(NOW))
  await page.setViewportSize({ width, height })
  await page.goto(pageAt())
  await page.locator(`.analytics-rail-entry[data-section="${section}"]`).click()
  await expect(page.locator('.quota-account')).toHaveCount(6)
  await page.evaluate(() => document.fonts.ready)
}

test('at 1440×900 the task section keeps the air of its groups and blocks and their heading sizes', async ({
  page,
}, info) => {
  await serve(page)
  await openReport(page, 1440, pageAt({ by: 'work_item' }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => document.fonts.ready)
  const seen = {
    // The figures, the charts, the day chart and the table: the parts of the section.
    groups: await gaps(page, '.dimension-section > .level-body'),
    // The line to the table and the two charts side by side: blocks of a group.
    blocks: await gaps(page, '.dimension-charts > .level-body'),
    block: await style(page, '.spending-bars .level-heading'),
    table: await style(page, '.spending-table-title .level-heading'),
  }
  await record(info, 'levels task 1440x900', seen)
  expect(seen.groups, 'the parts of the section').toEqual([24, 24, 24])
  expect(seen.blocks, 'the blocks of the charts').toEqual([16])
  expect(seen.block, 'a chart’s heading').toBe('13px 500')
  expect(seen.table, 'the table’s heading').toBe('13px 500')
})

test('at 1440×900 the overview keeps the air of its groups and its cards', async ({
  page,
}, info) => {
  await serve(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pageAt())
  await expect(page.locator('.overview-panel .period-field')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const seen = {
    groups: await gaps(page, '.overview-panel > .panel-level > .level-body'),
    cards: await page.evaluate(() => {
      const [first, second] = [...document.querySelectorAll('.overview-cards > .level-body > *')]
      const one = first?.getBoundingClientRect()
      const two = second?.getBoundingClientRect()
      return one && two ? Math.round(two.left - one.right) : null
    }),
  }
  await record(info, 'levels overview 1440x900', seen)
  expect(seen.groups, 'the figures, what changed, the chart and the cards').toEqual([24, 24, 24])
  expect(seen.cards, 'two cards side by side').toBe(16)
})

// The overview's cards are blocks of its group, as its chart is, so each card's heading is a
// block's, in the type the chart's heading takes. They stood in the type of a label over a
// block's lines. Read for the week and for «Now», whose hour only the long figures fill, each
// the chart's heading, «What changed» and the three cards of the tasks, the models and the projects.
for (const period of ['week', 'now'])
  test(`at 1440×900 the overview of the ${period} heads its cards as blocks, as its chart`, async ({
    page,
  }, info) => {
    await serve(page, period === 'now' ? LONG_FIGURES : undefined)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(pageAt({ period }))
    await expect(page.locator('.overview-panel .period-field')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const headings = page.locator('.overview-panel').getByRole('heading', { level: 3 })
    await expect(headings).toHaveCount(5)
    const types = await headings.evaluateAll((all) =>
      all.map((heading) => {
        const { fontSize, fontWeight, lineHeight, fontFamily } = getComputedStyle(heading)
        return {
          text: (heading.textContent ?? '').trim(),
          fontSize,
          fontWeight,
          lineHeight,
          fontFamily,
        }
      }),
    )
    await record(info, `levels overview ${period} card headings`, types)
    const [chart] = types
    expect(`${chart?.fontSize} ${chart?.fontWeight}`, 'the chart’s heading').toBe('13px 500')
    for (const { text, ...type } of types)
      expect.soft(type, `«${text}» in the type of a block’s heading`).toEqual({
        fontSize: chart?.fontSize,
        fontWeight: chart?.fontWeight,
        lineHeight: chart?.lineHeight,
        fontFamily: chart?.fontFamily,
      })
  })

/** The widths the quota is measured at, and how tall its six accounts may stand at each. */
const QUOTA_SIZES = [
  { width: 1440, height: 900, tallest: Number.POSITIVE_INFINITY },
  // Six accounts stood 4279 pixels tall here when each was a block under its section's heading.
  { width: 1670, height: 985, tallest: 4279 },
]

/** How tall `selector` stands, in whole pixels. */
const heightOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((part) => Math.round(part.getBoundingClientRect().height))

for (const { width, height, tallest } of QUOTA_SIZES)
  test(`at ${width}×${height} the quota is a section of account groups on surfaces, windows side by side`, async ({
    page,
  }, info) => {
    await openQuota(page, width, height, 'quota_week')
    const seen = {
      height: await heightOf(page, '.quota-panel'),
      accounts: await gaps(page, '.quota-panel .chart-section > .level-body'),
      // Beside no other window: the two of «Work» share rows, as tall as the taller part of the two.
      parts: await gaps(page, '.quota-account:not([data-account="Work"]) .quota-window-parts'),
      lines: await gaps(page, '.quota-window-summary'),
      section: await style(page, '.quota-panel .chart-section > .level-head > .level-heading'),
      group: await style(page, '.quota-account > .level-head > .level-heading'),
      block: await style(page, '.quota-window > .level-head > .level-heading'),
      surface: await page
        .locator('.quota-account')
        .first()
        .evaluate((account) => {
          const style = getComputedStyle(account)
          return { ground: style.backgroundColor, radius: style.borderRadius }
        }),
      // «Work» reads a week and a model's week.
      work: await page
        .locator('.quota-account[data-account="Work"] .quota-window')
        .evaluateAll((windows) =>
          windows.map((window) => {
            // The edges as laid out: rounded each on its own, three of them missed the gap by a
            // pixel once the rail beside them moved by a fraction of one.
            const { top, left, right } = window.getBoundingClientRect()
            return { top: Math.round(top), left, right }
          }),
        ),
    }
    await record(info, `levels quota ${width}x${height}`, seen)
    expect(seen.accounts, 'the six accounts').toEqual([24, 24, 24, 24, 24])
    // A window's three parts stand as far apart as a heading from what it heads, closer than two
    // windows, and the lines of what stands now closer still.
    expect(new Set(seen.parts), 'the parts of a window').toEqual(new Set([12]))
    expect(new Set(seen.lines), 'the lines of what stands now').toEqual(new Set([4]))
    expect([seen.section, seen.group, seen.block]).toEqual(['15px 600', '13px 600', '13px 500'])
    expect(seen.surface.ground, 'an account on a surface').not.toBe('rgba(0, 0, 0, 0)')
    expect(seen.surface.radius).not.toBe('0px')
    const [week, model] = seen.work
    expect(model?.top, 'the two windows of «Work» on one row').toBe(week?.top)
    // Further apart than a group's blocks, with a hairline midway
    // (`production-analytics-quota-apart.spec.ts`).
    expect(
      Math.round((model?.left ?? 0) - (week?.right ?? 0)),
      'apart as neighbouring windows',
    ).toBe(32)
    expect(seen.height, 'six accounts').toBeLessThan(tallest)
  })

/** A heading's rank, from its element's name. */
const rankOf = (tag: string) => Number(tag.slice(1))

/**
 * The panel's headings in document order, each with the rank of the heading it stands under: that
 * of the nearest level around it with a heading of its own, or the module's name over the panel.
 */
async function outline(page: Page) {
  const read = await page.evaluate(() => {
    const HEADING = ':is(h1, h2, h3, h4, h5, h6)'
    const moduleName = document.querySelector('[data-section-name]')
    const enclosing = (heading: Element) => {
      let level = heading.parentElement?.closest('[data-level]')
      while (level) {
        const own = level.querySelector(`:scope > .level-head ${HEADING}`)
        if (own && own !== heading) return own
        level = level.parentElement?.closest('[data-level]')
      }
      return moduleName
    }
    return [...document.querySelectorAll(`.analytics-panel ${HEADING}`)].map((heading) => ({
      words: heading.textContent.trim(),
      tag: heading.tagName,
      over: enclosing(heading)?.tagName ?? null,
    }))
  })
  return read.map(({ words, tag, over }) => ({
    words,
    rank: rankOf(tag),
    over: over === null ? null : rankOf(over),
  }))
}

/** The headings not one step under the heading they stand under, and the ranks the panel reaches. */
function nesting(read: Awaited<ReturnType<typeof outline>>) {
  return {
    offStep: read.filter(({ rank, over }) => over === null || rank !== over + 1),
    ranks: [...new Set(read.map(({ rank }) => rank))].sort((one, two) => one - two),
  }
}

test('at 1440×900 the model section numbers its headings from the module name by nesting', async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await serve(page)
  await openReport(page, 1440, pageAt({ by: 'model' }))
  await page.setViewportSize({ width: 1440, height: 900 })
  const read = await outline(page)
  await record(info, 'outline model 1440x900', read)
  const { offStep, ranks } = nesting(read)
  expect(offStep, 'a heading not one step under the heading over it').toEqual([])
  // The section's heading over its charts' and its table's.
  expect(ranks).toEqual([2, 3])
})

test('at 1440×900 the quota numbers its accounts and their windows under its section', async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await openQuota(page, 1440, 900, 'quota_week')
  const read = await outline(page)
  await record(info, 'outline quota 1440x900', read)
  const { offStep, ranks } = nesting(read)
  expect(offStep, 'a heading not one step under the heading over it').toEqual([])
  // The section, its accounts and their windows; where a window went opens in the side panel,
  // under the panel's own heading.
  expect(ranks).toEqual([2, 3, 4])
})
