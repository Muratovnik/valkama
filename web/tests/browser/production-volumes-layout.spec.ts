/**
 * The Volumes page's layout at the widths the shell takes each of its forms in — 1280, 1024, 760,
 * 620, 390 and 320px — in both languages, scrollbars drawn, on the longest data the page meets: counts
 * of four figures, ages of months, a goal six levels deep under titles of a sentence and a half,
 * and commits whose subjects and repositories run long. The oracle is DESIGN.md: the figures of a
 * row of numbers stand at one height (System rules, «A KPI figure»); a row's action stands in the
 * columns read first, so «Attach to a card» is in the commits' frame, and a table stands by whether
 * its columns fit its frame (Rows and tables): at 1280 every column of the goals stands in it, and
 * the commits, stacked where their columns do not fit, never scroll sideways or cut a word; a
 * goal's title keeps a width of its own whatever its indent while the table has room for it, and
 * comes down to no less than its longest word where it has not, and the parent it names stands
 * under it on its edge (Volumes) — held to 11rem, the titles left «Left ≈» past the frame at 1280;
 * the work outside goals, by project and by label, stacks as the commits do where its columns do
 * not fit, each figure beside its category's name — scrolling sideways, its last categories stood
 * out of sight until the table's end; on a phone the periods stand whole in their row,
 * and no row is held for the reader's own days until they are chosen (Analytics, the bar). Each
 * run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { goalRow, spentOf, volumesAnswer } from '../support/volumesDouble.ts'
import { record, shortfalls } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { bandsAroundVerdict, expectGoalMeasures } from './volumesSpendPage.ts'

const WIDTHS = [1280, 1024, 760, 620, 390, 320] as const

const WORDS = {
  en: {
    commits: 'Commits on no card',
    attach: 'Attach to a card',
    period: 'Period',
    all: 'All sections',
    goals: 'Goals',
    outside: 'Outside goals',
    blocked: 'Blocked',
  },
  ru: {
    commits: 'Коммиты без карточки',
    attach: 'Прикрепить к карточке',
    period: 'Период',
    all: 'Все разделы',
    goals: 'Цели',
    outside: 'Вне целей',
    blocked: 'Заблокировано',
  },
} as const

/** The space between the bar's last control and the first number: the bar's foot and the panel's top. */
const BAND = 16 + 12

const TITLE =
  'Move the volumes read onto the new work model, counting what each stage spent and judging the estimates by the closed tasks of the alpha/beta/gamma service'

/** The least width a goal's words keep whatever its indent while the table has room: 11rem. */
const WORDS_LEAST = 11 * 16

/** A goal six levels deep, each level under a title of a sentence and a half, with large figures. */
function deepGoals() {
  let deep = goalRow({
    reference: 'MAIN-17',
    kind: 'stage',
    parent: 'MAIN-16',
    title: TITLE,
    total: 12,
    closed: 3,
    spent: spentOf(123 * 3600 + 45 * 60, 12_345_678),
    spentWithCancelled: spentOf(234 * 3600 + 5 * 60, 23_456_789),
    remaining: { seconds: 98 * 3600, anew: 9_876_543, basis: 17, estimated: 5, unestimated: 2 },
  })
  for (let level = 6; level >= 1; level -= 1)
    deep = goalRow({
      reference: `MAIN-1${level}`,
      kind: level === 1 ? 'goal' : 'stage',
      parent: level === 1 ? null : `MAIN-1${level - 1}`,
      title: `${TITLE} (level ${level})`,
      total: 120,
      closed: 33,
      baseline: 140,
      spent: spentOf(1234 * 3600 + 45 * 60, 123_456_789),
      spentWithCancelled: spentOf(2345 * 3600 + 5 * 60, 234_567_890),
      remaining: {
        seconds: 987 * 3600,
        anew: 98_765_432,
        basis: 170,
        estimated: 50,
        unestimated: 2,
      },
      children: [deep],
    })
  return [deep]
}

/** Commits on no card with long subjects and a repository named at length. */
const COMMITS = Array.from({ length: 3 }, (_, at) => ({
  repository: 'alpha-service-backend',
  display_name: 'Alpha service backend monorepo',
  hash: `abcdef0${at}23456789`,
  subject:
    'Fix the parser of the volumes read so that a goal of eight levels sums its stages and reports the tasks begun before usage was counted',
  committed_at: '2026-03-02T10:00:00Z',
  session: 'c0ffee00-1111-4222-8333-444455556666',
  agent: null,
  client: 'claude',
  reported_at: '2026-03-02T10:00:05Z',
}))

/** A row's figures outside goals at their largest: five digits in every category. */
const LARGEST = {
  triage: 98_765,
  deferred: 97_654,
  ready: 96_543,
  active: 95_432,
  review: 94_321,
  completed: 93_210,
  blocked: 92_099,
  cancelled: 90_988,
}

/** Work outside goals under long names, by project and by label, each row at the largest figures. */
const OUTSIDE = {
  byProject: [
    {
      project: 'alpha',
      name: 'Alpha service backend monorepo with the volumes read and its migration tooling',
      categories: LARGEST,
    },
    ...Array.from({ length: 4 }, (_, at) => ({
      project: `project-${at}`,
      name: `Project ${at}`,
      categories: LARGEST,
    })),
    { project: null, categories: LARGEST },
  ],
  byLabel: [
    { label: 'needs an owner decision before the release candidate', categories: LARGEST },
    ...Array.from({ length: 4 }, (_, at) => ({ label: `label ${at}`, categories: LARGEST })),
    { label: null, categories: LARGEST },
  ],
}

async function openPage(page: Page, width: number) {
  await installBackend(page)
  // Routed after the backend's own, so these answer.
  await page.route('**/api/planning/volumes?*', (route) =>
    route.fulfill({
      json: volumesAnswer({
        categories: {
          triage: 1234,
          deferred: 12,
          ready: 345,
          active: 67,
          review: 8,
          completed: 1234,
          blocked: 3,
          cancelled: 99,
        },
        waiting: 23,
        unattached: 1234,
        goals: deepGoals(),
        outside: OUTSIDE,
      }),
    }),
  )
  await page.route('**/api/planning/commits/unattached?*', (route) =>
    route.fulfill({ json: { total: COMMITS.length, items: COMMITS } }),
  )
  await page.setViewportSize({ width, height: 900 })
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }))
  await expect(page.locator('[data-number]')).toHaveCount(11)
  await page.evaluate(() => document.fonts.ready)
}

/**
 * How a table stands in its frame: how far its widest cell or heading reaches past the frame's
 * inner edges, what is left to scroll sideways, its step and the words its cells break inside, a
 * word being broken when its letters stand on more than one line.
 */
const framesFit = (section: Locator) =>
  section.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('[data-region="table-frame"]')].map((frame) => {
      const box = frame.getBoundingClientRect()
      const left = box.left + frame.clientLeft
      const right = left + frame.clientWidth
      // A stacked table's heading row is cut away, read only aloud: its cells are not drawn.
      const heads = [...frame.querySelectorAll('thead')]
      const hidden = new Set(heads.filter((head) => getComputedStyle(head).clipPath !== 'none'))
      const drawn = [...frame.querySelectorAll('th, td')].filter(
        (one) => !hidden.has(one.closest('thead') as HTMLTableSectionElement),
      )
      const cells = drawn.map((one) => {
        const own = one.getBoundingClientRect()
        return { cell: one.className, by: Math.max(left - own.left, own.right - right) }
      })
      const worst = cells.toSorted((one, other) => other.by - one.by)[0] ?? { cell: '', by: 0 }
      const past = Math.max(0, worst.by)
      const broken: string[] = []
      const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const found of (node.textContent ?? '').matchAll(/[^\s/]+/gu)) {
          const range = document.createRange()
          range.setStart(node, found.index)
          range.setEnd(node, found.index + found[0].length)
          const lines = new Set(
            [...range.getClientRects()]
              .filter((rect) => rect.width > 0)
              .map((rect) => Math.round(rect.top)),
          )
          if (lines.size > 1) broken.push(found[0])
        }
      }
      return {
        fit: root.closest<HTMLElement>('[data-fit]')?.dataset.fit,
        past,
        worst: worst.cell,
        sideways: frame.scrollWidth - frame.clientWidth,
        broken,
      }
    }),
  )

/** How the first table of a section stands in its frame (`framesFit`). */
async function tableFit(page: Page, region: string) {
  // The section first: its frame is a region of the same name once it scrolls.
  const [first = null] = await framesFit(
    page.getByRole('region', { name: region, exact: true }).first(),
  )
  return first
}

/** The numbers by the row they stand in: for each row, the top of each figure. */
const figureRows = (page: Page) =>
  page.locator('[data-number]').evaluateAll((numbers) => {
    const rows = new Map<number, number[]>()
    for (const number of numbers) {
      const top = Math.round(number.getBoundingClientRect().top)
      const figure = number.querySelector('[data-part="figure"]')?.getBoundingClientRect().top
      rows.set(top, [...(rows.get(top) ?? []), figure ?? Number.NaN])
    }
    return [...rows.values()]
  })

// Playwright hides scrollbars, and one that arrives narrows what it scrolls on a real screen.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

for (const lang of ['en', 'ru'] as const)
  for (const width of WIDTHS)
    test.describe(`Volumes' layout, ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })
      const words = WORDS[lang]

      test('figures, actions, titles and the bar stand where the rules put them', async ({
        page,
      }, info) => {
        await openPage(page, width)

        const triage = page.locator('[data-number="triage"] [data-part="figure"]')
        await expect(triage).toHaveText(lang === 'ru' ? '1 234' : '1,234')

        // The figures of each row of numbers at one height.
        const rows = await figureRows(page)
        expect(rows.flat()).toHaveLength(11)
        // The states' tiles are of one height in each of their rows, and what needs attention is
        // a line of its own.
        const heights = await page.locator('[data-count-window]').evaluateAll((groups) =>
          groups.map((group) => {
            const byRow = new Map<number, number[]>()
            for (const number of group.querySelectorAll('[data-number]')) {
              const { height, top } = number.getBoundingClientRect()
              byRow.set(Math.round(top), [...(byRow.get(Math.round(top)) ?? []), height])
            }
            return [...byRow.values()].map((row) => Math.max(...row) - Math.min(...row))
          }),
        )
        expect(heights).toHaveLength(3)
        expect(Math.max(...heights.flat())).toBeLessThanOrEqual(1)
        const parts = await shortfalls(page, '[data-number] [data-part]')
        // Eleven labels and figures, six open category ages and one waiting age.
        expect(parts).toHaveLength(29)
        expect(parts.filter((part) => part.short > 0.5)).toEqual([])
        const extra = await page
          .locator('.volumes-numbers')
          .evaluate((list) => list.scrollWidth - list.clientWidth)
        expect(extra).toBeLessThanOrEqual(0)
        const spreads = rows.map((tops) => Math.max(...tops) - Math.min(...tops))
        for (const spread of spreads) expect.soft(spread).toBeLessThanOrEqual(0.5)

        // On a phone and wider: every period whole in its row, nothing scrolled sideways.
        const strip = page.getByRole('radiogroup', { name: words.period })
        const periods = await strip.evaluate((group) => {
          const row = group.getBoundingClientRect()
          const options = [...group.querySelectorAll('[role="radio"]')].map((one) => {
            const box = one.getBoundingClientRect()
            return Math.max(row.left - box.left, box.right - row.right, 0)
          })
          return { options, sideways: group.scrollWidth - group.clientWidth }
        })
        expect(periods.options).toHaveLength(4)
        for (const past of periods.options) expect.soft(past).toBeLessThanOrEqual(0.5)
        expect.soft(periods.sideways).toBeLessThanOrEqual(0)

        // No room held for days nobody chose over the line on the numbers, nor under it.
        const bands = await bandsAroundVerdict(page)
        for (const band of bands) expect.soft(band).toBeLessThanOrEqual(BAND + 0.5)

        // «Attach to a card» in the commits' frame before any sideways scroll.
        await page.locator('[data-number="commits"]').click()
        const commits = page.getByRole('region', { name: words.commits })
        await expect(commits.locator('[data-commit]')).toHaveCount(3)
        const frame = commits.locator('[data-region="table-frame"]')
        await expect(
          commits.locator('[data-commit]').first().getByRole('button', { name: words.attach }),
        ).toBeVisible()
        const attachPast = await frame.evaluate((element, name) => {
          const box = element.getBoundingClientRect()
          const attach = [...element.querySelectorAll('[data-commit] button')].find(
            (one) => one.textContent?.trim() === name,
          )
          const own = attach?.getBoundingClientRect()
          return own ? Math.max(box.left - own.left, own.right - box.right, 0) : Number.NaN
        }, words.attach)
        expect.soft(attachPast).toBeLessThanOrEqual(0.5)

        // The commits stand in their frame at every width, as columns or as blocks, and no word of
        // theirs is cut: on a phone, scrolling sideways, the repository's name was cut inside a word.
        const commitsFit = await tableFit(page, words.commits)
        expect(commitsFit).not.toBeNull()
        expect.soft(commitsFit?.past).toBeLessThanOrEqual(0.5)
        expect.soft(commitsFit?.sideways).toBeLessThanOrEqual(0)
        expect.soft(commitsFit?.broken).toEqual([])
        expect.soft(width >= 600 || commitsFit?.fit === 'stack', 'stacked on a phone').toBe(true)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        // The work outside goals stands in its frames at every width, by project and by label: as
        // columns where they fit, else a block a row. It never scrolls sideways or cuts a word, and
        // stacked, each figure is drawn beside its category's name, which the column's heading
        // says aloud: scrolling, «Done», «Blocked» and «Cancelled» stood out of sight.
        const outside = page.getByRole('region', { name: words.outside, exact: true })
        await expect(outside).toBeHidden()
        await page.getByRole('radio', { name: words.all, exact: true }).click()
        await expect(outside).toBeVisible()
        await expect(
          outside.getByRole('heading', { name: lang === 'ru' ? /4\s554\s072/ : /4,554,072/ }),
        ).toBeVisible()
        const rowsOutside = OUTSIDE.byProject.length + OUTSIDE.byLabel.length
        await expect(outside.locator('tr[data-row]')).toHaveCount(rowsOutside)
        const outsideFit = await framesFit(outside)
        expect(outsideFit).toHaveLength(2)
        for (const one of outsideFit) {
          expect.soft(one.past).toBeLessThanOrEqual(0.5)
          expect.soft(one.sideways).toBeLessThanOrEqual(0)
          expect.soft(one.broken).toEqual([])
        }
        const stacked = outsideFit[0]?.fit === 'stack'
        expect.soft(width >= 600 || stacked, 'stacked on a phone').toBe(true)
        const blocked = await outside
          .locator('[data-category="blocked"]')
          .evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell, '::before').content))
        expect(blocked).toHaveLength(rowsOutside)
        for (const name of blocked)
          expect.soft(name).toBe(stacked ? `"${words.blocked}" / ""` : 'none')

        // The deepest goal's title keeps its width, and the parent it names stands on its edge.
        const deepest = page.locator('tr[data-reference="MAIN-17"]')
        const title = await deepest.locator('[data-part="title"]').boundingBox()
        const detail = await deepest.locator('[data-part="detail"]').boundingBox()
        const reference = await deepest.locator('[data-part="reference"]').boundingBox()
        expect(title && detail && reference).toBeTruthy()
        const goal = {
          title: title?.width ?? 0,
          detailOff: Math.abs((detail?.x ?? Number.NaN) - (title?.x ?? Number.NaN)),
          referenceOff: Math.abs((reference?.x ?? Number.NaN) - (title?.x ?? Number.NaN)),
        }
        const goalsFit = await tableFit(page, words.goals)
        expect(goalsFit).not.toBeNull()
        // Even the deeply nested title keeps its reading width beside the labelled measures, but in
        // a table whose columns fit at their least alone: there it gives way to its longest word.
        expect
          .soft(
            goalsFit?.fit === 'least' || goal.title >= WORDS_LEAST - 0.5,
            `the deepest title ${goal.title}px, the table ${goalsFit?.fit}`,
          )
          .toBe(true)
        expect.soft(goalsFit?.broken).toEqual([])
        expect.soft(goal.detailOff).toBeLessThanOrEqual(0.5)
        expect.soft(goal.referenceOff).toBeLessThanOrEqual(0.5)
        expect.soft(goalsFit?.past).toBeLessThanOrEqual(0.5)
        expect.soft(goalsFit?.sideways).toBe(0)
        expect.soft(width > 390 || goalsFit?.fit === 'stack').toBe(true)
        expect.soft(width < 1280 || goalsFit?.fit !== 'stack').toBe(true)
        await expectGoalMeasures(deepest, lang)
        await page.screenshot(shot(info, `volumes-goals-${lang}-${width}.png`))

        await record(info, `volumes layout ${lang} ${width}`, {
          spreads,
          periods,
          bands,
          attachPast,
          goal,
          goalsFit,
          commitsFit,
          outsideFit,
        })
      })
    })

test('sort headings stay with the visible figures until the last goal leaves', async ({
  page,
}, info) => {
  await openPage(page, 1280)
  await page.getByRole('radio', { name: WORDS.en.all, exact: true }).click()
  const outside = page.getByRole('region', { name: WORDS.en.outside, exact: true })
  await expect(outside).toBeVisible()
  const last = page.locator('tr[data-reference="MAIN-17"]')
  const frame = page.locator('[data-region="table-frame"]').filter({ has: last })
  const panel = page.locator('.volumes-panel')
  const headings = frame.getByRole('columnheader')
  const sort = headings.nth(3)
  const button = sort.getByRole('button')
  await expect(headings).toHaveCount(5)
  await button.press('Enter')
  await expect(sort).toHaveAttribute('aria-sort', 'descending')

  const edge = await panel.evaluate((box) => box.getBoundingClientRect().top + box.clientTop)
  const top = () =>
    headings.evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().top))
  const pinned = () =>
    expect
      .poll(async () => {
        const positions = await top()
        return positions.map((y) => Math.abs(y - edge) <= 1)
      })
      .toEqual(Array.from({ length: 5 }, () => true))
  await frame.evaluate((box) => box.scrollIntoView({ block: 'start' }))
  await pinned()
  await panel.evaluate((box) => box.scrollBy(0, 160))
  await expect
    .poll(() => frame.evaluate((box) => box.getBoundingClientRect().top))
    .toBeLessThan(edge - 150)
  await pinned()
  await expect(button).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Enter')
  await expect(sort).toHaveAttribute('aria-sort', 'ascending')
  await frame.evaluate((box) => {
    box.scrollTop = box.scrollHeight
  })
  expect(await frame.evaluate((box) => box.scrollTop)).toBeGreaterThan(0)
  await pinned()
  await last.focus()
  await page.keyboard.press('ArrowUp')
  const previous = page.locator('tr[data-reference="MAIN-16"]')
  await expect(previous).toBeFocused()
  await pinned()
  const above = await sort.evaluate((cell) => cell.getBoundingClientRect().bottom)
  expect(await previous.evaluate((row) => row.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
    above - 1,
  )
  await record(info, 'goal headings', {
    edge,
    frame: await frame.boundingBox(),
    headings: await top(),
    above,
    row: await previous.boundingBox(),
  })

  const leave = await last.evaluate((row) => row.getBoundingClientRect().top)
  await panel.evaluate((box, dy) => box.scrollBy(0, dy), leave - edge - 8)
  await expect(outside.getByRole('heading').first()).toBeInViewport({ ratio: 1 })
  await expect
    .poll(() => sort.evaluate((cell) => cell.getBoundingClientRect().top))
    .toBeLessThan(edge - 1)
  const end = await last.evaluate((row) => row.getBoundingClientRect().top)
  expect(end).toBeGreaterThan(edge)
  expect(await sort.evaluate((cell) => cell.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    end + 1,
  )
})
