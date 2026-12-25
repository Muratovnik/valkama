import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { serveUsage } from '../fixtures/analytics.ts'
import { quotaAt } from '../fixtures/quota.ts'
import { installAlerts, READINESS_CASES } from './alertsFixtures.ts'
import { serveQuota } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { frames } from './frames.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { missesOf, segmentLines } from './segmentLines.ts'
import { WORLD } from './served/analyticsNames.ts'
import { test } from './test.ts'

/**
 * How Settings is drawn, measured rather than looked at: where a disclosure's chevron stands
 * against its words, which type a line takes beside its neighbours, and which edges and
 * heights the members of one column or one row share.
 */

const WIDTHS = [1280, 390] as const

async function openSettings(page: Page, width: number, section = 'general') {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(
    serializePlatformRoute({ module_id: 'settings', scope: spaceScope, state: { section } }),
  )
}

async function openDiagnostics(page: Page, width: number) {
  await installBackend(page)
  await openSettings(page, width)
  await page
    .getByRole('tablist', { name: 'Settings section' })
    .getByRole('tab', { name: 'Diagnostics' })
    .click()
  await expect(page.locator('.health-finding').first()).toBeVisible()
}

/**
 * The words a disclosure's toggle shows and the mark drawn before them: every weight its text
 * is set in, whether the mark is an element at all — the browser's own `::marker` is not —
 * and how far its middle stands off the first line of the words and its end past their start.
 */
function readToggle(toggle: Locator) {
  return toggle.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const weights: number[] = []
    let line: DOMRect | undefined
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || !node.parentElement) continue
      weights.push(Number(getComputedStyle(node.parentElement).fontWeight))
      const range = document.createRange()
      range.selectNodeContents(node)
      line ??= range.getClientRects()[0]
    }
    const mark = element.querySelector('svg')?.getBoundingClientRect()
    const middle = mark ? (mark.top + mark.bottom) / 2 : Number.NaN
    return {
      weights,
      marked: Boolean(mark && line),
      offLine: mark && line ? Math.max(0, line.top - middle, middle - line.bottom) : -1,
      past: mark && line ? Math.max(0, mark.right - line.left - 1) : -1,
    }
  })
}

// The diagnostics' disclosures were the browser's `<summary>`: «Passed checks» was a flex row
// inside one, which put the browser's triangle on a line of its own above the words, and its
// `<strong>` inside a 600 summary came out at 900.
for (const width of WIDTHS)
  test(`a diagnostics disclosure draws its chevron on its words' line at ${width}px`, async ({
    page,
  }) => {
    await openDiagnostics(page, width)
    const toggles = page.locator(
      '.installation-health [aria-expanded], .installation-health summary',
    )
    // Each actionable finding offers details. Passed results are visible as soon as the report arrives.
    await expect(toggles).toHaveCount(2)
    const read: Awaited<ReturnType<typeof readToggle>>[] = []
    for (const toggle of await toggles.all()) read.push(await readToggle(toggle))
    const weights = read.flatMap((toggle) => toggle.weights)
    expect(weights.length).toBeGreaterThanOrEqual(read.length)
    expect(weights.filter((weight) => weight < 400 || weight > 600)).toEqual([])
    const each = (value: number | boolean) => read.map(() => value)
    expect(
      read.map(({ marked }) => marked),
      'a chevron drawn as an element',
    ).toEqual(each(true))
    expect(
      read.map(({ offLine }) => offLine),
      'off the first line',
    ).toEqual(each(0))
    expect(
      read.map(({ past }) => past),
      'past the start of the words',
    ).toEqual(each(0))
  })

test('the time of the check is set in the type of the words under it', async ({ page }) => {
  await openDiagnostics(page, 1280)
  const sizes = await page.evaluate(() =>
    ['.health-checked', '.health-fix'].map(
      (selector) => getComputedStyle(document.querySelector(selector) as Element).fontSize,
    ),
  )
  expect(new Set(sizes).size, sizes.join(' / ')).toBe(1)
})

// The verdict, each group's head and the rows under it are one column, and a finding's mark opens
// it: what the finding says starts under its name, past the mark.
for (const width of WIDTHS)
  test(`the diagnostics levels start on one edge at ${width}px`, async ({ page }) => {
    await openDiagnostics(page, width)
    await expect(page.locator('.health-passed-row').first()).toBeVisible()
    const edges = await page.evaluate(() =>
      [
        '.health-head .semantic-state',
        '.health-attention .section-heading',
        '.health-finding-mark',
        '.health-passed .section-heading',
        '.health-passed-row .settings-row-label',
      ].flatMap((selector) =>
        [...document.querySelectorAll(selector)].map((element) => ({
          what: selector,
          left: Math.round(element.getBoundingClientRect().left),
        })),
      ),
    )
    expect(edges.length).toBeGreaterThanOrEqual(6)
    const lefts = edges.map(({ left }) => left)
    expect(Math.max(...lefts) - Math.min(...lefts), JSON.stringify(edges)).toBeLessThanOrEqual(1)
    const finding = page.locator('.health-finding').first()
    expect(await startOf(finding.locator('.settings-row-hint'))).toBeCloseTo(
      await startOf(finding.locator('.settings-row-label')),
      0,
    )
  })

// Readiness says a state, often a sentence under it and a button after: three things, a stack.
// Its name stood centred against all three, half way down beside nothing it names.
const switchedOff = READINESS_CASES.find(({ name }) => name === 'switched-off')?.status

async function readReadiness(page: Page, width: number) {
  await installBackend(page)
  await installAlerts(page, { status: switchedOff })
  await openSettings(page, width, 'alerts')
  const row = page.locator('.settings-row').filter({ hasText: 'Readiness' })
  await expect(row.locator('.settings-alerts-detail')).toBeVisible()
  return row.evaluate((element) => {
    const label = element.querySelector('.settings-row-label')
    const state = element.querySelector('.settings-alerts-state .state-label')
    const control = element.querySelector('.settings-row-control')
    if (!label || !state || !control) throw new Error('Expected the whole Readiness row')
    const [labelLine, stateLine] = [label, state].map((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getClientRects()[0]
    })
    const column = control.getBoundingClientRect()
    return {
      lines: Math.round(labelLine.bottom - stateLine.bottom),
      stack: column.height > 60,
      above: labelLine.bottom <= column.top,
      edges: Math.round(labelLine.left - column.left),
    }
  })
}

test('Readiness is named on the line of its state beside the stack at 1280px', async ({ page }) => {
  const read = await readReadiness(page, 1280)
  expect(read.stack).toBe(true)
  expect(Math.abs(read.lines)).toBeLessThanOrEqual(3)
})

test('Readiness is named above its state, on its edge, at 390px', async ({ page }) => {
  const read = await readReadiness(page, 390)
  expect(read.above).toBe(true)
  expect(Math.abs(read.edges)).toBeLessThanOrEqual(1)
})

// A colour's swatch and its reset share a row, and stood 40 and 28px high in it.
for (const width of WIDTHS)
  test(`a colour's swatch and its reset stand one height at ${width}px`, async ({ page }) => {
    await installBackend(page)
    await openSettings(page, width)
    const pickers = page.locator('input[type="color"]')
    await expect(pickers).toHaveCount(4)
    for (const picker of await pickers.all()) await picker.fill('#c080a0')
    const fields = page.locator('.kind-color-field')
    await expect(fields.first()).toBeVisible()
    const rows = await fields.evaluateAll((all) =>
      all.map((field) => {
        const swatch = field.querySelector('.kind-color-input')?.getBoundingClientRect()
        const reset = field.querySelector('button')?.getBoundingClientRect()
        if (!swatch || !reset) throw new Error('Expected a swatch and a reset')
        return {
          swatch: Math.round(swatch.height),
          reset: Math.round(reset.height),
          apart: Math.round(
            Math.abs(swatch.top + swatch.height / 2 - reset.top - reset.height / 2),
          ),
        }
      }),
    )
    expect(rows.length).toBeGreaterThanOrEqual(4)
    expect(rows.filter(({ swatch, reset }) => swatch !== reset)).toEqual([])
    expect(rows.filter(({ apart }) => apart > 1)).toEqual([])
  })

// A narrow workspace stacks a passed check's answer under its name and a technical value under
// its term. The stacking rule lost to the nested rule of two columns, so at a phone's width
// «Schema 5 is supported by this build» was set a few letters to a line beside its name.
test('technical terms and values stack, and passed levels share one column at 390px', async ({
  page,
}) => {
  await openDiagnostics(page, 390)
  await page.locator('.health-technical').first().getByRole('button').click()
  await expect(page.locator('.health-passed-row').first()).toBeVisible()
  const rows = await page.locator('.installation-health .health-technical-row').evaluateAll((all) =>
    all.map((row) => {
      // A row's two cells: a technical row's term and value, a passed check's state and
      // what it found.
      const cell = (selector: string) => row.querySelector(selector)?.getBoundingClientRect()
      const first = cell('dt')
      const second = cell('dd')
      if (!first || !second) throw new Error(`${row.className}: a cell is missing`)
      return { row: row.className, apart: Math.round(Math.abs(second.left - first.left)) }
    }),
  )
  const columns = () =>
    page
      .locator('.health-passed-row')
      .first()
      .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length)
  expect(await columns()).toBe(1)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(columns).toBe(2)
  expect(rows.length).toBeGreaterThanOrEqual(3)
  expect(rows.filter(({ apart }) => apart > 1)).toEqual([])
})

/** Where an element's first letter is drawn, or, with `chevron`, its chevron's stroke. */
function startOf(target: Locator, chevron = false) {
  return target.evaluate((node, drawn) => {
    if (drawn) return node.querySelector('svg path')?.getBoundingClientRect().left ?? Number.NaN
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    let text = walker.nextNode()
    while (text && !text.textContent?.trim()) text = walker.nextNode()
    if (!text) return Number.NaN
    const range = document.createRange()
    range.selectNodeContents(text)
    return range.getClientRects()[0]?.left ?? Number.NaN
  }, chevron)
}

/** The control starts at its column, the chevron stays one inset inside in both states. */
async function expectFoldOnEdge(page: Page, toggle: Locator, column: Locator, what: string) {
  const columnStart = await startOf(column)
  const edge = columnStart + 8
  const held = async (state: string) => {
    await expect(toggle).toHaveAttribute('aria-expanded', state)
    // A frame drawn first: Chromium answers a path's old box for the frame its `d` changed in.
    await frames(page.locator(':root'))
    const mark = await startOf(toggle, true)
    const control = await toggle.evaluate((button) => button.getBoundingClientRect().left)
    expect.soft(Math.abs(control - columnStart), what).toBeLessThanOrEqual(0.5)
    expect.soft(mark - control, what).toBeGreaterThanOrEqual(7.5)
    expect
      .soft(Math.abs(mark - edge), `${what}, expanded ${state}: ${mark} against ${edge}`)
      .toBeLessThanOrEqual(0.5)
    return startOf(toggle)
  }
  const folded = await held('false')
  await toggle.click()
  const open = await held('true')
  expect.soft(Math.abs(open - folded), `${what}: its words moved`).toBeLessThanOrEqual(0.5)
}

// A disclosure put its chevron's square on the column's edge, and the set draws a chevron 6px
// into that square folded and 4px open, so the mark stood off the edge the words start on.
for (const width of WIDTHS)
  test(`a diagnostics disclosure keeps its chevron inside its column at ${width}px`, async ({
    page,
  }) => {
    await openDiagnostics(page, width)
    const finding = page.locator('.health-finding').first()
    await expect(finding.locator('.settings-row-hint')).toBeVisible()
    await expectFoldOnEdge(
      page,
      finding.locator('.health-technical').getByRole('button'),
      page.locator('.health-attention .section-heading'),
      'technical',
    )
  })

const SECTIONS = { en: 'Settings section', ru: 'Раздел настроек' } as const

/**
 * Settings' section tabs are a row of segments that may wrap (DESIGN.md, Segmented choice): where
 * one line cannot hold them they stand in columns of one width, every line but the last full and
 * each tab under the one at its place on the first line. Wrapped by a style of their own, each
 * line kept its tabs' own widths: General and Participation stood over a Diagnostics that ended
 * at neither of their edges from 360 to 430px. The widths go down and back up, so the row is laid
 * out again from either side, and at 1280px it stands on one line.
 */
for (const locale of ['en', 'ru'] as const)
  test(`the section tabs line their lines up at every width in ${locale}`, async ({ page }) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await installBackend(page)
    await openSettings(page, 320)
    const track = `[role="tablist"][aria-label="${SECTIONS[locale]}"]`
    await expect(page.locator(`${track} [role="tab"]`)).toHaveCount(6)
    await page.evaluate(() => document.fonts.ready)
    /** How many tabs each line holds. */
    const lines = async () => {
      const [tabs] = await segmentLines(page, [track])
      return tabs?.lines.map((line) => line.length) ?? []
    }
    // The tabs do not fit one line of the narrowest phone: the case this is about.
    await expect
      .poll(async () => {
        const shape = await lines()
        return shape.length
      })
      .toBeGreaterThan(1)
    for (const width of [
      320, 360, 380, 390, 430, 480, 600, 768, 1024, 1280, 768, 430, 390, 360, 320,
    ]) {
      await page.setViewportSize({ width, height: 900 })
      await expect
        .poll(
          async () => {
            const [tabs] = await segmentLines(page, [track])
            return tabs?.lines.flat().length === 6 ? missesOf(tabs) : ['the six tabs not drawn']
          },
          { message: `${locale} at ${width}px` },
        )
        .toEqual([])
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect.poll(lines).toEqual([6])
  })

/**
 * Accounts, served the organizations and accounts the past work and the quota saw: WORLD's two
 * organizations with an account each and the quota's (`quotaAt`), six organizations and five
 * accounts in all.
 */
async function openAccounts(page: Page, width: number, locale: 'en' | 'ru') {
  const now = new Date(2026, 10, 11, 14, 30)
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.clock.setSystemTime(now)
  await installBackend(page, { accountNames: {} })
  await serveQuota(page, quotaAt(now))
  await page.route('**/api/analytics/usage?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(serveUsage(WORLD, query)),
    })
  })
  await page.setViewportSize({ width, height: 900 })
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: globalScope,
      state: { section: 'accounts' },
    }),
  )
  await expect(page.locator('[data-account-row="account"]')).toHaveCount(5)
  await expect(page.locator('[data-account-row="organization"]')).toHaveCount(6)
  await page.evaluate(() => document.fonts.ready)
}

/** Where each row's name field stands across the page, by the kind of row. */
function readAccountControls(page: Page) {
  return page.locator('[data-account-row]').evaluateAll((rows) =>
    (rows as HTMLElement[]).map((row) => {
      const field = row.querySelector('input')?.getBoundingClientRect()
      if (!field) throw new Error('Expected a name field in every row')
      return { kind: row.dataset.accountRow, field: [field.left, field.right] }
    }),
  )
}

/** How far the farther of a box's two edges stands off another's. */
const offBy = (edges: number[], from: number[]) =>
  Math.max(...edges.map((edge, side) => Math.abs(edge - from[side])))

// An account's row was set in by its own padding, which narrowed both of its columns: its
// name field started 8px past the column every other row's control starts in beside the name,
// and 16px past it under the name. Beside the name only the name and hint are set in; under it,
// in a narrow page, the field goes in with them, so it stands under the words it belongs to.
for (const locale of ['en', 'ru'] as const)
  for (const [width, setIn] of [
    [1440, 0],
    [1280, 0],
    [1024, 16],
    [390, 16],
  ] as const)
    test(`an account's name field stands in the controls' column, or under its name, at ${width}px in ${locale}`, async ({
      page,
    }) => {
      await openAccounts(page, width, locale)
      const read = await readAccountControls(page)
      const organizations = read.filter(({ kind }) => kind === 'organization')
      const accounts = read.filter(({ kind }) => kind === 'account')
      expect(organizations).toHaveLength(6)
      expect(accounts).toHaveLength(5)
      const [band] = organizations
      const [left, right] = band.field
      const misses = [
        ...organizations.map(({ field }) => offBy(field, band.field)),
        ...accounts.map(({ field }) => offBy(field, [left + setIn, right])),
      ].filter((off) => off > 0.5)
      expect(misses, JSON.stringify(band)).toEqual([])
    })
