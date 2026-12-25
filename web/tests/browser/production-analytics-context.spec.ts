/**
 * The section «Context composition» of the Analytics page, over the made-up store's answer
 * (`fixtures/contextSection.ts`), at the widths of its mockups and in both languages, and in every
 * state the plan names.
 *
 * At each width: the page never scrolls sideways; the table has its six columns — the name, the
 * cost, what a source added, the cache reads, the cache writes, the input — each drawn, whatever
 * the width; what the model answered and the calls that brought a source stand under its name, not
 * in a column; a table wider than its frame scrolls in it with the names held at its start; a
 * skill's window stands under its name and is in no sum: the total's cache reads are the store's
 * 5,940, not the 7,440 the window would make them. Each width's measurements are recorded, and a
 * shot taken where VALKAMA_SHOT_DIR asks for them.
 *
 * The states: the rail's tile after the pauses with the first class and the count of classes, and
 * the section's opening counted; a first read that waits draws no row; a period of no context
 * shows the page's empty view and the tile no data; a first read that fails says so with a retry
 * that reads again; a read again that fails keeps the figures and the bar says so; while runs wait
 * to be read again a note says how far reading has come and «Not attributed» says why; an open
 * session's rows say «running» under a note. Each absence is paired with an answer that shows it.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { CONTEXT_SECTION } from '@/shared/api/analyticsAddress.ts'
import { messages } from '@/shared/i18n/index.ts'

import { contextAnswer, noContext } from '../fixtures/contextSection.ts'
import type { ContextAnswer } from '../fixtures/contextSection.ts'
import {
  expectNamesInView,
  openPanel,
  pageAt,
  pageScroll,
  record,
  scrolledNames,
  serve,
  serveTask,
} from './analyticsPage.ts'
import {
  ADDRESS,
  CLASSES,
  LOCALES,
  openAll,
  panelOf,
  rowsOf,
  serveContext,
  SHARES,
  SOURCES,
  speak,
  words,
} from './contextPanel.ts'
import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'

const WIDTHS = [1280, 1024, 760, 620, 390] as const

/** The store's figures the table must say, and what a window added to them would make. */
const STORE_READ = 5940
const WITH_WINDOW_READ = 7440

const entryOf = (page: Page) =>
  page.locator(`.analytics-rail-entry[data-section="${CONTEXT_SECTION}"]`)
const tileOf = (page: Page) => entryOf(page).locator('.rail-tile')

/** The table's figures as the page draws a count of tokens: compact, as the browser writes it. */
const compact = (page: Page, value: number) =>
  page.evaluate(
    (count) =>
      new Intl.NumberFormat(document.documentElement.lang, {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(count),
    value,
  )

/** Where the section's parts stand, rounded to a tenth of a pixel. */
function measured(page: Page) {
  return page.evaluate(() => {
    // This body is serialized and evaluated in the page, so a module-scope
    // helper would not be in scope here.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
    const width = (element: Element | null) =>
      element ? Math.round(element.getBoundingClientRect().width * 10) / 10 : null
    const panel = document.querySelector('.context-panel')
    const frame = panel?.querySelector<HTMLElement>('[data-region="table-frame"]')
    const rail = document.querySelector<HTMLElement>('.analytics-rail')
    return {
      section: width(panel ?? null),
      frame: frame?.clientWidth ?? null,
      table: frame?.scrollWidth ?? null,
      names: width(panel?.querySelector('thead th') ?? null),
      heads: [...(panel?.querySelectorAll<HTMLElement>('thead th') ?? [])].map((head) => ({
        text: head.textContent.trim(),
        width: width(head),
        drawn: head.checkVisibility(),
      })),
      rail: rail?.checkVisibility() ? width(rail) : null,
    }
  })
}

for (const locale of LOCALES) {
  test(`${locale}: bars, ring and tree count all 6,893 tokens once and name the same shares`, async ({
    page,
  }) => {
    await speak(page, locale)
    await serve(page)
    await serveContext(page, contextAnswer())
    await page.setViewportSize({ width: 1280, height: 900 })
    await openPanel(page, ADDRESS)
    const panel = panelOf(page)
    const views = panel.locator('[data-shown]')
    const shown = messages[locale].analytics.shown
    const bars = views.getByRole('radio', { name: shown.bars, exact: true })
    const ring = views.getByRole('radio', { name: shown.ring, exact: true })
    const table = views.getByRole('radio', { name: shown.table, exact: true })
    await expect(bars).toBeChecked()
    for (const button of [bars, ring, table]) {
      await expect(button.locator('svg')).toHaveCount(1)
      await expect(button).toHaveAttribute('data-tooltip-kind', 'name')
    }
    // The store reports 3,480 tool tokens including Bash's 2,440. The 161 which have no
    // source belong to the same whole. Neither reasoning nor a skill window is added again.
    const expected = async (count: number, share: number) =>
      `${await compact(page, count)} · ${new Intl.NumberFormat(locale, { style: 'percent' }).format(share)}`
    const tools = await expected(3480, 0.5)
    await expect(views.locator('[data-key="tool"]')).toContainText(tools)
    const tool = rowsOf(page, 'class').and(page.locator('[data-klass="tool"]'))
    await expect(tool.locator('[data-part="tokens"]')).toHaveText(tools)
    await expect(rowsOf(page, 'unattributed').locator('[data-part="tokens"]')).toHaveText(
      await expected(161, 0.02),
    )
    await bars.press('ArrowRight')
    await expect(ring).toBeFocused()
    await expect(ring).toBeChecked()
    const toolEntry = views
      .getByRole('listitem')
      .filter({ has: page.locator('[data-series="tool"]') })
    await expect(toolEntry.locator('[data-part="figure"]')).toHaveText(tools)
    await ring.press('ArrowRight')
    await expect(table).toBeChecked()
    await expect(views.locator('tbody td[data-numeric]')).toHaveCount(7)
    await expect(views.locator('tbody td[data-numeric]').first()).toHaveText(tools)
    await table.press('Home')
    await expect(bars).toBeChecked()
    await openAll(page)
    const bash = rowsOf(page, 'source').filter({ hasText: 'Bash' })
    await expect(bash.locator('[data-part="tokens"]')).toHaveText(await expected(2440, 0.35))
  })

  test(`${locale}: six columns at every width, the names held as the table scrolls, the window outside the sum`, async ({
    page,
  }, info) => {
    await speak(page, locale)
    await serve(page)
    const said = words(locale)
    const seen: Record<number, unknown> = {}
    const scrollingAt: Record<number, number> = {}
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1000 })
      await openPanel(page, ADDRESS)
      await expect(rowsOf(page, 'class')).toHaveCount(CLASSES.length)
      await expect(rowsOf(page, 'unattributed')).toHaveCount(1)
      await expect(page.locator('.context-figures')).toContainText(
        locale === 'ru' ? 'Токены с чтением кэша' : 'Tokens including cache reads',
      )
      await openAll(page)
      await page.evaluate(() => document.fonts.ready)

      // The six columns, each drawn, and five figures on every row.
      const parts = await measured(page)
      expect(
        parts.heads.map((head) => head.text),
        `the heads at ${width}px`,
      ).toEqual(
        ['source', 'cost', 'appended', 'read', 'write', 'anew'].map(
          (key) => said.heads[key as keyof typeof said.heads],
        ),
      )
      for (const head of parts.heads) {
        expect(head.drawn, `«${head.text}» at ${width}px`).toBe(true)
        expect(head.width ?? 0, `«${head.text}» at ${width}px`).toBeGreaterThan(0)
      }
      const figures = await panelOf(page)
        .locator('tbody tr[data-role]')
        .evaluateAll((rows) => rows.map((row) => row.querySelectorAll('td[data-figure]').length))
      expect(figures, `the rows at ${width}px`).toHaveLength(CLASSES.length + SOURCES + SHARES + 1)
      for (const count of figures) expect(count).toBe(5)

      // The answer and the calls under the name, in no column of their own.
      const bash = rowsOf(page, 'source').filter({ hasText: 'Bash' })
      await expect(bash.locator('[data-part="detail"]')).toContainText(
        said.calls.replace('{count}', '6'),
      )
      const response = rowsOf(page, 'source').and(page.locator('[data-klass="output"]'))
      await expect(response.locator('[data-part="detail"]')).toContainText(
        said.output.split('{tokens}')[0] ?? '',
      )

      // The skill's window under its name, and in no sum.
      const skill = rowsOf(page, 'source').and(page.locator('[data-klass="skill"]'))
      await expect(skill.locator('[data-part="window"]')).toContainText(
        said.window.split('{tokens}')[0] ?? '',
      )
      const total = panelOf(page).locator('tfoot [data-figure="read"]')
      await expect(total).toHaveText(await compact(page, STORE_READ))
      expect(await compact(page, WITH_WINDOW_READ)).not.toBe(await compact(page, STORE_READ))

      // Sideways: the page never; the table in its frame, its names held at its start.
      expect(await pageScroll(page), `the page at ${width}px`).toBe(0)
      const names = await scrolledNames(page)
      scrollingAt[width] = expectNamesInView(names)

      seen[width] = { ...parts, scroll: names.map((one) => one.scroll) }
      await requestedShot(page, `${locale}-${width}`)
      await requestedShot(panelOf(page), `${locale}-${width}-section`)
    }
    await record(info, `context-${locale}`, seen)
    // At the narrowest the table is wider than its frame, as the mockups measured it.
    expect(scrollingAt[390], 'the table scrolls at 390px').toBe(1)
  })
}

test('the rail: the tile after the pauses says the first class and the classes; an opening is counted', async ({
  page,
}) => {
  await speak(page, 'ru')
  await serve(page)
  const uses = await serveTask(page)
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openPanel(page, pageAt())
  const sections = await page
    .locator('.analytics-rail-entry')
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.section))
  expect(sections.slice(4, 10)).toEqual([
    'pauses',
    CONTEXT_SECTION,
    'timeline',
    'waits',
    'mcp_activity',
    'seat',
  ])
  await expect(tileOf(page)).toHaveAttribute('data-state', 'ready')
  await expect(tileOf(page)).toContainText(messages.ru.analytics.context.classes.tool)
  await expect(entryOf(page)).toContainText('6 частей')
  expect(uses).toEqual(['page_open', 'overview_open'])

  await entryOf(page).click()
  await expect(rowsOf(page, 'class')).toHaveCount(6)
  await expect.poll(() => uses).toEqual(['page_open', 'overview_open', 'context_open'])
})

test('a first read that waits draws no row, and the tile has no words of its own', async ({
  page,
}) => {
  await speak(page, 'ru')
  await serve(page)
  const answer = await serveContext(page, 'hold')
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openPanel(page, ADDRESS)
  await expect(panelOf(page).getByRole('heading', { name: 'Состав контекста' })).toBeVisible()
  await expect(tileOf(page)).toHaveAttribute('data-state', 'loading')
  await expect(panelOf(page).locator('tbody tr')).toHaveCount(0)

  // The control: answered, the same page draws the rows.
  answer(contextAnswer())
  await page.locator('.analytics-refresh').click()
  await expect(rowsOf(page, 'class')).toHaveCount(6)
})

test('a period of no context shows the page’s empty view, and the tile no data', async ({
  page,
}) => {
  await speak(page, 'ru')
  await serve(page)
  const answer = await serveContext(page, noContext())
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openPanel(page, ADDRESS)
  await expect(panelOf(page).locator('.data-empty')).toContainText(
    messages.ru.analytics.empty.title,
  )
  await expect(tileOf(page)).toHaveAttribute('data-state', 'empty')
  await expect(tileOf(page)).toContainText('Нет данных')
  await expect(rowsOf(page, 'class')).toHaveCount(0)

  answer(contextAnswer())
  await page.locator('.analytics-refresh').click()
  await expect(rowsOf(page, 'class')).toHaveCount(6)
  await expect(panelOf(page).locator('.data-empty')).toHaveCount(0)
})

test('a first read that fails says so and reads again; a read again that fails keeps the figures', async ({
  page,
}) => {
  await speak(page, 'ru')
  await serve(page)
  const answer = await serveContext(page, 'failed')
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openPanel(page, ADDRESS)
  const failed = panelOf(page).locator('.platform-state-panel')
  await expect(failed).toContainText(messages.ru.analytics.context.failed)
  await expect(tileOf(page)).toHaveAttribute('data-state', 'failed')
  await expect(rowsOf(page, 'class')).toHaveCount(0)

  answer(contextAnswer())
  await failed.getByRole('button', { name: 'Повторить' }).click()
  await expect(rowsOf(page, 'class')).toHaveCount(6)
  await expect(page.locator('.analytics-page-bar .refresh-failed')).toHaveCount(0)
  const before = await panelOf(page).locator('tbody').textContent()

  // Read again, refused: the rows stay as they were, and the bar says the read failed.
  answer('failed')
  await page.locator('.analytics-refresh').click()
  await expect(page.locator('.analytics-page-bar .refresh-failed')).toBeVisible()
  await expect(rowsOf(page, 'class')).toHaveCount(6)
  await expect(panelOf(page).locator('tbody')).toHaveText(before ?? '')
  await expect(tileOf(page)).toHaveAttribute('data-state', 'ready')
})

test('the notes of runs still read again and of an open session, and their rows', async ({
  page,
}) => {
  await speak(page, 'ru')
  await serve(page)
  const answer = await serveContext(page, contextAnswer())
  await page.setViewportSize({ width: 1280, height: 1000 })
  await openPanel(page, ADDRESS)
  const said = messages.ru.analytics.context
  // Two runs of three read again, one waiting; the row it names by the class's one name.
  await expect(panelOf(page).locator('[data-note="partial"]')).toHaveText(
    'Перечитано 67 % прогонов. Остальное до перечитывания стоит в «Не разнесено».',
  )
  await expect(rowsOf(page, 'unattributed').locator('[data-part="detail"]')).toHaveText(
    said.reasons.not_reread,
  )
  await expect(panelOf(page)).not.toContainText(said.provisional)
  const help = panelOf(page).locator('.level-about .info-tip-trigger').first()
  await help.click()
  await expect(page.getByRole('tooltip')).toContainText(said.provisional)
  await page.keyboard.press('Escape')
  await openAll(page)
  const running = panelOf(page).locator('tbody tr[data-role="source"]', {
    has: page.locator('[data-part="detail"]', { hasText: said.running }),
  })
  await expect(running).toHaveCount(3)

  // Read again with every run read and no turn running: no note, no mark.
  const settled = contextAnswer()
  settled.usage.reading = { runs_current: 3, runs_waiting: 0 }
  for (const row of settled.usage.rows) row.running = false
  answer(settled)
  await page.locator('.analytics-refresh').click()
  await expect(panelOf(page).locator('[data-note]')).toHaveCount(0)
  await expect(rowsOf(page, 'class')).toHaveCount(6)
  await expect(running).toHaveCount(0)
  await help.click()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await expect(page.getByRole('tooltip')).not.toContainText(said.provisional)
  await expect(rowsOf(page, 'unattributed').locator('[data-part="detail"]')).toHaveCount(0)
})

/** A tool's name as long as a client writes one: a server, a `/`, then words joined by `_`. */
const LONG_TOOL = 'mcp:claude_ai_Claude_Data/get_certified_query_source_with_all_parameters'

test('a long source name breaks only after its separators, at 1280px and 390px', async ({
  page,
}) => {
  await speak(page, 'en')
  await serve(page)
  const long = JSON.parse(
    JSON.stringify(contextAnswer()).replaceAll('mcp:valkama/get_work_item', LONG_TOOL),
  ) as ContextAnswer
  await serveContext(page, long)
  const lines: Record<number, number> = {}
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await openPanel(page, ADDRESS)
    await openAll(page)
    await page.evaluate(() => document.fonts.ready)
    const label = rowsOf(page, 'source')
      .filter({ hasText: 'get_certified' })
      .locator('[data-part="name"]')
    // The name as written, character for character, and in no more pieces than it has separators.
    await expect(label).toHaveText(LONG_TOOL)
    // Each piece the name is drawn in, the last a text of its own (`slashBreaks.ts`).
    const pieces = await label.evaluate((element) =>
      [...element.childNodes].map((piece) => {
        // The lines of the piece's own characters: its text alone, without the place to break
        // its `::after` draws after it, which may stand at the start of the next line.
        const text = document.createRange()
        text.selectNodeContents(piece)
        const tops = [...text.getClientRects()].map((rect) => Math.round(rect.top))
        return { text: piece.textContent, tops: [...new Set(tops)] }
      }),
    )
    expect(pieces.map((piece) => piece.text).join('')).toBe(LONG_TOOL)
    expect(pieces).toHaveLength(LONG_TOOL.split(/[:/_]/u).length)
    // Each piece on one line: a line ends after a separator, never inside a word.
    for (const piece of pieces) expect(piece.tops, `«${piece.text}» at ${width}px`).toHaveLength(1)
    lines[width] = new Set(pieces.flatMap((piece) => piece.tops)).size
    expect(await pageScroll(page), `the page at ${width}px`).toBe(0)
    await requestedShot(panelOf(page), `en-${width}-long-name`)
  }
  // The control: at 390px the name does take several lines, so the check above has lines to see.
  expect(lines[390], 'lines of the name at 390px').toBeGreaterThan(1)
})
