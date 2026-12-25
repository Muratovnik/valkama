/**
 * The Analytics measurement matrix runs one fresh browser page per declared width and state.
 * The exhaustive section, period and hover survey is in tests/sweep; these cells make the
 * non-default paths and their user-visible results reproducible without a copied store.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { LONG_TABLE, WORST_NAMES, WORST_USAGE, worstQuota } from '../fixtures/analyticsWorst.ts'
import matrixFile from './analytics-measurement-matrix.json' with { type: 'json' }
import { NOW, openPanel, pageAt, record, serve, serveQuota, shortfalls } from './analyticsPage.ts'
import { drawnName, expectOneBaseline, letters, rowNamed } from './tableNames.ts'
import { test } from './test.ts'

interface Cell {
  enter: { action: 'click' | 'wait'; selector: string }[]
  measure: (keyof typeof measures)[]
  name: string
  section?: string
  usage?: keyof typeof WORST_USAGE
  widths?: number[]
}

interface Matrix {
  data: { path: string }
  height: number
  launch: { ignoreDefaultArgs: string[] }
  measure: Cell['measure']
  states: Cell[]
  widths: number[]
}

test.describe.configure({ timeout: 30_000 })

const EMPTY = 'За этот период ничего не потрачено'
const KINDS = ['Запись в кэш на 5 мин', 'Выход', 'Запись в кэш на 1 ч', 'Вход']
const QUOTA_ENDED = /^Сброшено в \d{2}:\d{2}, новых показаний нет$/u
const QUOTA_BEFORE = /^45\s?% к сбросу$/u

/** Width beyond the window on either side, with a nonempty target established by the browser. */
async function sideOverrun(locator: Locator) {
  await expect(locator).toBeVisible()
  return locator.evaluate((element) => {
    const { left, right, width } = element.getBoundingClientRect()
    return { left, right, width, overrun: Math.max(-left, right - innerWidth, 0) }
  })
}

async function headingFits(heading: Locator, info: TestInfo) {
  const box = await sideOverrun(heading)
  await record(info, 'heading', box)
  expect(box.width).toBeGreaterThan(0)
  expect(box.overrun).toBeLessThanOrEqual(0.5)
}

const kindsRing = (page: Page) => page.getByRole('figure', { name: 'Токены по видам', exact: true })
const kindsTable = (page: Page) => page.getByRole('table', { name: 'Токены по видам', exact: true })
const options = (page: Page) => page.getByRole('listbox')
const overviewHeading = (page: Page) => page.getByRole('heading', { name: 'Обзор', exact: true })

async function overview(page: Page, info: TestInfo) {
  await expect(page.getByText(EMPTY, { exact: true })).toHaveCount(0)
  await expect(options(page)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await headingFits(overviewHeading(page), info)
}

async function empty(page: Page, info: TestInfo) {
  await expect(overviewHeading(page)).toHaveCount(0)
  await headingFits(page.getByText(EMPTY, { exact: true }), info)
}

async function filter(page: Page, info: TestInfo) {
  const menu = options(page)
  const unplaced = menu.getByRole('option', { name: WORST_NAMES.account, exact: true })
  await expect(menu.getByRole('option', { name: 'Неизвестно', exact: true })).toBeVisible()
  await expect(unplaced).toBeInViewport({ ratio: 1 })
  await expect(unplaced).toHaveAttribute('aria-selected', 'false')
  const box = await sideOverrun(menu)
  await record(info, 'open-filter', box)
  expect(box.overrun).toBeLessThanOrEqual(0.5)
  await unplaced.click()
  await expect(page.locator('[data-filter-chip]')).toContainText(WORST_NAMES.account)
}

async function ring(page: Page, info: TestInfo) {
  const chart = kindsRing(page)
  const legend = chart.locator('[data-hint-list="legend"]')
  const entries = legend.getByRole('listitem').filter({ has: page.locator('[data-series]') })
  await expect(entries).toHaveCount(KINDS.length)
  const names = entries.locator('[data-part="name"]')
  await expect(page.getByRole('radio', { name: 'Кольцо', exact: true })).toBeChecked()
  await expect(chart.locator('[data-sector]')).toHaveCount(4)
  await expect(names).toHaveText(KINDS)
  const figures = entries.locator('[data-part="figure"]')
  await expect(figures).toHaveText([/60\s?%/u, /20\s?%/u, /16\s?%/u, /4\s?%/u])
  const text = await shortfalls(
    page,
    'figure[aria-label="Токены по видам"] [data-hint-list="legend"] [data-series] [data-part="name"]',
  )
  const box = await sideOverrun(chart)
  await record(info, 'ring-and-legend', { box, text })
  expect(box.overrun).toBeLessThanOrEqual(0.5)
  expect(text).toHaveLength(KINDS.length)
  for (const name of text) expect.soft(name.short, name.text).toBeLessThanOrEqual(0.5)
}

async function kindTable(page: Page, info: TestInfo) {
  const table = kindsTable(page)
  await expect(
    page
      .getByRole('radiogroup', { name: 'Показать «Токены по видам» как' })
      .getByRole('radio', { name: 'Таблица', exact: true }),
  ).toBeChecked()
  await expect(kindsRing(page)).toHaveCount(0)
  await expect(table.locator('tbody').getByRole('rowheader')).toHaveText([
    ...KINDS,
    'Чтение кэша',
    'Рассуждения',
  ])
  const row = rowNamed(table, KINDS[0])
  await expect(row.getByRole('cell').first()).toContainText(/90/u)
  const name = await drawnName(row)
  await record(info, 'token-kind-row', name)
  expect(letters(name.shown)).toBe(letters(KINDS[0]))
  expectOneBaseline(name, KINDS[0])
}

async function dense(page: Page, info: TestInfo) {
  const dialog = page.getByRole('dialog')
  const scope = dialog.locator('[data-detail="all"]')
  const table = scope.getByRole('table')
  const rows = table.locator('tbody').getByRole('row')
  await expect(dialog).toHaveCSS('transform', 'none')
  await expect(rows).toHaveCount(LONG_TABLE)
  const frame = await scope.locator('[data-region="table-frame"]').evaluate((node) => {
    const css = getComputedStyle(node)
    return {
      gutter:
        (node as HTMLElement).offsetWidth -
        node.clientWidth -
        Number.parseFloat(css.borderLeftWidth) -
        Number.parseFloat(css.borderRightWidth),
      height: node.clientHeight,
      scrollHeight: node.scrollHeight,
    }
  })
  const long = await drawnName(rowNamed(table, WORST_NAMES.long))
  const short = await drawnName(rowNamed(table, WORST_NAMES.short))
  await record(info, 'long-table-rows', { frame, long, short })
  expect(frame.scrollHeight).toBeGreaterThan(frame.height)
  expect(frame.gutter, 'the vertical scrollbar takes room inside the table frame').toBeGreaterThan(
    0,
  )
  expect(letters(long.shown)).toMatch(/^MAIN-1Восстановить/u)
  expect(letters(short.shown)).toBe(letters(WORST_NAMES.short))
  expectOneBaseline(long, WORST_NAMES.long)
  expectOneBaseline(short, WORST_NAMES.short)

  const hint = page.locator('[data-hint-surface]')
  await table.getByRole('link', { name: WORST_NAMES.long, exact: true }).hover()
  await expect(hint).toHaveText(WORST_NAMES.long)
  const search = dialog.getByRole('textbox')
  await search.hover()
  await expect(hint).toHaveCount(0)
  await table.getByRole('link', { name: WORST_NAMES.short, exact: true }).hover()
  await expect(hint).toHaveCount(0)
  await search.fill(WORST_NAMES.lastTitle)
  await expect(rows).toHaveCount(1)
  await expect(rows.getByRole('rowheader')).toHaveText(WORST_NAMES.last)
  await expect(rows.getByRole('cell').first()).toContainText(/^1\s?мин/u)
  await search.clear()
  await expect(rows).toHaveCount(LONG_TABLE)
}

async function detail(page: Page, info: TestInfo) {
  const dialog = page.getByRole('dialog')
  const heading = dialog.getByRole('heading', { name: WORST_NAMES.long, exact: true })
  await expect(dialog).toHaveCSS('transform', 'none')
  await headingFits(heading, info)
  const time = dialog.locator('[data-detail="value"] [data-part="figures"] [data-figure="time"]')
  await expect(time.locator('dd')).toHaveText(/^16\s?ч\s+40\s?мин$/u)
  await expect(time.locator('dt')).toBeVisible()
  await dialog.getByRole('button', { name: 'Закрыть подробности' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(
    page.locator('[data-rows]').getByRole('rowheader', { name: WORST_NAMES.long }),
  ).toBeVisible()
}

async function quotaChart(page: Page, info: TestInfo) {
  const work = page.locator('[data-account="Work"] [data-window="five_hour"]')
  const leads = work.locator('[data-lead]')
  const ended = leads.nth(0)
  const before = leads.nth(1)
  await expect(page.getByRole('radio', { name: 'График', exact: true }).first()).toBeChecked()
  await expect(leads).toHaveCount(2)
  await expect(ended).toHaveText(QUOTA_ENDED)
  await expect(before).toHaveText(QUOTA_BEFORE)
  await expect(
    page
      .locator(
        '[data-account]:not([data-account="Work"]) [data-window="five_hour"] [data-lead="share"]',
      )
      .first(),
  ).toBeVisible()
  const track = work.locator('[data-mark="track"]')
  const [resetBox, shareBox, trackBox] = await Promise.all([
    sideOverrun(ended),
    sideOverrun(before),
    sideOverrun(track),
  ])
  await record(info, 'reset-lead-and-bar', { resetBox, shareBox, trackBox })
  expect(Math.abs(resetBox.left - trackBox.left)).toBeLessThanOrEqual(1)
  expect(Math.abs(shareBox.left - trackBox.left)).toBeLessThanOrEqual(1)
  expect(Math.max(resetBox.overrun, shareBox.overrun, trackBox.overrun)).toBeLessThanOrEqual(0.5)
}

async function quotaTable(page: Page, info: TestInfo) {
  const work = page.locator('[data-account="Work"]')
  const row = work.locator('tr[data-key="five_hour"]')
  const value = row.locator('[data-cell="value"]')
  await expect(row).toBeVisible()
  await expect(value).toContainText(/Сброшено в \d{2}:\d{2}, новых показаний нет/u)
  await expect(value).toContainText(/45\s?% к сбросу/u)
  await expect(row.locator('[data-cell="forecast"]')).toHaveText('—')
  const standing = page.locator('[data-account^="a1b2c3d4"] tr[data-key="five_hour"]')
  await expect(standing.locator('[data-cell="value"]')).toHaveText(/^\d+\s?%$/u)
  await expect(standing.locator('[data-cell="forecast"]')).not.toHaveText('—')
  const box = await sideOverrun(work.getByRole('table').first())
  await record(info, 'reset-table', box)
  expect(box.overrun).toBeLessThanOrEqual(0.5)
}

const measures = { overview, empty, filter, ring, kindTable, dense, detail, quotaChart, quotaTable }

function nonemptyUnique<T>(values: T[], label: string) {
  if (!Array.isArray(values) || values.length === 0 || new Set(values).size !== values.length)
    throw new Error(`${label}: expected a nonempty list without duplicates`)
}

function checkCell(cell: Cell, supportedWidths: number[]) {
  if (!cell.name.trim()) throw new Error('each cell needs a name')
  const widths = cell.widths ?? supportedWidths
  nonemptyUnique(widths, `${cell.name} widths`)
  if (!widths.every((width) => supportedWidths.includes(width)))
    throw new Error(`${cell.name}: a width is not declared by the matrix`)
  nonemptyUnique(cell.measure, `${cell.name} measures`)
  for (const name of cell.measure)
    if (!Object.hasOwn(measures, name)) throw new Error(`${cell.name}: unknown measure ${name}`)
  if (cell.usage !== undefined && !Object.hasOwn(WORST_USAGE, cell.usage))
    throw new Error(`${cell.name}: unknown fixture ${cell.usage}`)
  if (
    !Array.isArray(cell.enter) ||
    cell.enter.some(
      ({ action, selector }) => !['click', 'wait'].includes(action) || !selector.trim(),
    )
  )
    throw new Error(`${cell.name}: an entry action needs a supported action and selector`)
}

function checkedMatrix(file: Matrix) {
  if (file.data?.path !== 'web/tests/fixtures/analyticsWorst.ts')
    throw new Error('data.path must name the fixture this spec serves')
  if (!Number.isSafeInteger(file.height) || file.height <= 0)
    throw new Error('height must be a positive whole number')
  if (!file.launch?.ignoreDefaultArgs.includes('--hide-scrollbars'))
    throw new Error('the matrix must launch with visible scrollbars')
  nonemptyUnique(file.widths, 'widths')
  if (!file.widths.every((width) => Number.isSafeInteger(width) && width > 0))
    throw new Error('widths must be positive whole numbers')
  nonemptyUnique(
    file.states?.map(({ name }) => name),
    'states',
  )
  const cells: Cell[] = [{ name: 'default', enter: [], measure: file.measure }, ...file.states]
  nonemptyUnique(
    cells.map(({ name }) => name),
    'cell names',
  )
  for (const cell of cells) checkCell(cell, file.widths)
  return cells
}

const matrix = matrixFile as Matrix
const cells = checkedMatrix(matrix)
test.use({ locale: 'ru-RU', launchOptions: matrix.launch })

test('the matrix rejects a declaration that would silently omit a measurement', () => {
  const [state] = matrix.states
  expect(() => checkedMatrix({ ...matrix, widths: [] })).toThrow(/widths/u)
  expect(() => checkedMatrix({ ...matrix, measure: [] })).toThrow(/default measures/u)
  expect(() => checkedMatrix({ ...matrix, states: [{ ...state, widths: [] }] })).toThrow(/widths/u)
  expect(() => checkedMatrix({ ...matrix, states: [{ ...state, measure: [] }] })).toThrow(
    /measures/u,
  )
  expect(() =>
    checkedMatrix({ ...matrix, states: [{ ...state, usage: 'missing' as Cell['usage'] }] }),
  ).toThrow(/unknown fixture/u)
  expect(() => checkedMatrix({ ...matrix, data: { path: 'wrong.ts' } })).toThrow(/data.path/u)
  expect(checkedMatrix(matrix).map(({ name }) => name)).toEqual([
    'default',
    ...matrix.states.map(({ name }) => name),
  ])
})

async function runCell(page: Page, info: TestInfo, cell: Cell, width: number) {
  await page.setViewportSize({ width, height: matrix.height })
  await serve(page, WORST_USAGE[cell.usage ?? 'focused'])
  await serveQuota(page, worstQuota(NOW))
  await openPanel(page, pageAt(cell.section ? { by: cell.section } : {}))
  for (const step of cell.enter) {
    const target = page.locator(step.selector)
    if (step.action === 'wait') await expect(target).toBeVisible()
    else await target.click({ timeout: 5000 })
  }
  await page.evaluate(() => document.fonts.ready)
  for (const measurement of cell.measure) await measures[measurement](page, info)
}

for (const cell of cells)
  for (const width of cell.widths ?? matrix.widths)
    test(`${cell.name} at ${width}px`, async ({ page }, info) => {
      await runCell(page, info, cell, width)
      expect(page.viewportSize()).toEqual({ width, height: matrix.height })
    })
