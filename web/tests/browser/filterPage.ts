/**
 * The Work filter's browser-spec harness: a space whose labels overlap, so «all» and «any»
 * let different work through, and the parts of the bar those specs read.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { boardSpace } from './boardFixtures.ts'
import type { Brief } from './boardFixtures.ts'
import { boardRoute } from './boardPage.ts'
import { filterSpace } from './served/filter.ts'
import { spaceAnswer } from './servedAnswers.ts'

/** A moment on the reader's own clock, the browser's and this runner's alike. */
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 9, day, hours, minutes).toISOString()

/**
 * The space's finished work, each card come to stand in Done at its moment: MAIN-406 at the first
 * moment of 21 October, MAIN-422 at the last minute of the 25th, MAIN-421 at the first of the
 * 26th and the goal MAIN-420 at the last minute of the 20th.
 */
const CLOSED: Record<string, string> = {
  'MAIN-406': at(21, 0),
  'MAIN-422': at(25, 23, 59),
  'MAIN-421': at(26, 0),
  'MAIN-420': at(20, 23, 59),
}

/** The labelled space, its finished cards come to a close at the moments above. */
export const closedSpace = (): Brief[] =>
  boardSpace().map((item) =>
    CLOSED[item.reference] ? { ...item, closed_at: CLOSED[item.reference] } : item,
  )

/** The space's read, laid over the backend's: these items, in this workflow when one is given. */
export async function serveSpace(page: Page, items?: Brief[], workflow?: unknown) {
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(
      spaceAnswer(new URL(route.request().url()).searchParams, filterSpace(items, workflow)),
    ),
  )
}

/** The flat board, or the view the state names, over the labelled space. */
export async function openSpace(
  page: Page,
  { height = 900, items, state = {}, width = 1440, workflow }: OpenSpace = {},
) {
  await page.setViewportSize({ width, height })
  await installBackend(page)
  await serveSpace(page, items, workflow)
  await page.goto(boardRoute(state))
  await expect(page.locator('.workspace-head')).toBeVisible()
}

interface OpenSpace {
  height?: number
  items?: Brief[]
  state?: Record<string, string>
  width?: number
  /** The space's own workflow, where the fixture's three states say too little. */
  workflow?: unknown
}

export const field = (page: Page) => page.getByRole('combobox', { name: 'Filter work' })
export const menu = (page: Page) => page.getByRole('listbox', { name: 'Facets to filter by' })
export const allOf = (page: Page) => page.getByRole('option', { name: 'Labels: all of those' })
export const anyOf = (page: Page) => page.getByRole('option', { name: 'Labels: any of those' })
export const chips = (page: Page) => page.locator('.workspace-chips .filter-chip')
export const words = (page: Page) => page.locator('.workspace-chips .filter-chip-join')

/** Where something stands on screen, which a test goes on to measure. */
export async function boxOf(what: Locator) {
  const box = await what.boundingBox()
  if (!box) throw new Error('nothing to measure on screen')
  return box
}

/** The tiles the board draws, by reference and in no particular order. */
export const shownTiles = (page: Page) =>
  page
    .locator('.work-item-board li[data-reference]')
    .evaluateAll((nodes) =>
      nodes
        .map((node) => (node as HTMLElement).dataset.reference ?? '')
        .toSorted((left, right) => left.localeCompare(right)),
    )

/** The module state the address holds now. */
export function addressState(page: Page) {
  const url = new URL(page.url())
  return parsePlatformRoute(`${url.pathname}${url.search}`).state ?? {}
}

/** What the menu's rows are, in the order it draws them, with a mark on each one that is in. */
export const menuLabels = (page: Page) =>
  menu(page)
    .getByRole('group', { name: 'Label', exact: true })
    .locator('.option-row')
    .evaluateAll((rows) =>
      rows.map(
        (row) =>
          `${row.getAttribute('aria-selected') === 'true' ? '+' : ''}${row.textContent?.trim()}`,
      ),
    )

/**
 * The menu stepped into one facet's values: the field pressed where the menu is not open yet,
 * then the facet's row. The menu opens on the facets.
 */
export async function openFacet(page: Page, facet: string) {
  if (!(await menu(page).isVisible())) await field(page).press('ArrowDown')
  await menu(page).getByRole('option', { name: facet, exact: true }).click()
  await expect(menu(page).getByRole('option', { name: 'Back to the facets' })).toHaveText(facet)
}

export async function checkFilterLists(region: Locator, rows: Locator) {
  await checkFilterHits(
    region.getByRole('button', { name: /^(Можно брать|Из другого пространства)$/u }),
    2,
  )
  for (const name of ['Цель', 'Этап']) {
    const group = region.getByRole('button', { name, exact: true })
    await group.click()
    const searchStart = await region
      .getByRole('searchbox', { name: `Поиск · ${name}` })
      .evaluate((input) => {
        const style = getComputedStyle(input)
        return (
          input.getBoundingClientRect().left +
          Number.parseFloat(style.paddingLeft) +
          Number.parseFloat(style.borderLeftWidth)
        )
      })
    const position = await checkFilterHits(rows, 50, searchStart)
    await checkFilterHits(region.getByRole('button', { name: 'Показать ещё' }), 1)
    await rows.last().click({ position })
    await expect(rows.last()).toHaveAttribute('aria-pressed', 'true')
    await rows.last().click()
    await group.click()
  }
}

async function checkFilterHits(buttons: Locator, count: number, searchStart?: number) {
  await expect(buttons).toHaveCount(count)
  const edges = await buttons.evaluateAll(
    (rows, start) =>
      rows.map((row) => {
        row.scrollIntoView({ block: 'center', behavior: 'instant' })
        const bounds = row.getBoundingClientRect()
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
        const ranges: Range[] = []
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const content = text.textContent ?? ''
          if (!content.trim() || text.parentElement?.closest('[aria-hidden="true"]')) continue
          const range = document.createRange()
          range.setStart(text, content.search(/\S/u))
          range.setEnd(text, content.trimEnd().length)
          ranges.push(range)
        }
        const first = ranges.at(0)
        const last = ranges.at(-1)
        if (!first || !last) throw new Error(`No label: ${row.outerHTML}`)
        const end = last.cloneRange()
        first.setEnd(first.startContainer, first.startOffset + 1)
        end.setStart(end.endContainer, end.endOffset - 1)
        if (start !== undefined && Math.abs(first.getBoundingClientRect().left - start) > 1)
          throw new Error(`Misaligned label ${first.getBoundingClientRect().left} vs ${start}`)
        const misses = [first, end].flatMap((range) => {
          const box = range.getBoundingClientRect()
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          return row.contains(hit) && box.top >= bounds.top && box.bottom <= bounds.bottom
            ? []
            : [{ label: row.textContent, hit: hit?.textContent, box, bounds }]
        })
        const box = end.getBoundingClientRect()
        return {
          misses,
          position: { x: box.x + box.width / 2 - bounds.x, y: box.y + box.height / 2 - bounds.y },
        }
      }),
    searchStart,
  )
  expect(edges.flatMap((edge) => edge.misses)).toEqual([])
  return edges.at(-1)?.position
}
