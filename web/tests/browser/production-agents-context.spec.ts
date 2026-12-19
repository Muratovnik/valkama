/**
 * «What the context went to» on an item's Analytics tab in the real app: at the widths the card is
 * used at, in English and Russian, its seven rows stand whole, the share and the cost of each on
 * one line in columns that end on the summary's own edge, or on a line of their own under the name
 * where the drawer is narrow; nothing overlaps and nothing clips. Its columns are the summary's:
 * a share in the tokens column of the list of who worked and a cost in its cost column, with the
 * fixture's figures and with a long name and costs wider than any role's, and that long name
 * breaks after its `/`, not inside a word. Without that list the costs end on the summary's edge.
 * Then each state the block has: nothing while the read waits, nothing for work that took
 * nothing, the line that says where runs
 * still read again stand, a failed first read with its Retry, a failed later read that keeps the
 * rows, and the rows a running turn holds tokens of. The doubles answer on the routes the
 * interface really reads; every figure is the fixture's (`contextUsage`).
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import type { ItemUsage } from '@/shared/api/planningUsageApi.ts'

import { contextUsage, noUsage, richUsage, usageAnswer, whoUsage } from '../fixtures/usage.ts'
import { deferred } from '../fixtures/workItem.ts'
import { CARD, openCardAnalytics, serve, serveGoal } from './agentsUsagePage.ts'
import {
  againstRoles,
  columnsOf,
  inColumns,
  measureBlock,
  offsetsNote,
  outside,
  overlaps,
  strayOf,
  tenth,
} from './contextBlockLayout.ts'
import type { Box } from './contextBlockLayout.ts'
import { requestedShot } from './keptShots.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'
import { accessibleText, breaksIn, copyOf } from './titleBreaks.ts'

const ITEM_USAGE = '**/api/planning/work-item/usage?*'

const WORDS = {
  en: {
    caption: 'What the context went to',
    captionTree: 'What the context went to, with the contents',
    failed: 'Could not read how much work this took.',
    stale: 'Could not update usage. Showing previous figures.',
    retry: 'Retry',
    running: ' · running',
    partial: 'Part of the item’s runs is still being re-read; it stands in “Not attributed”.',
    names: [
      'Bash',
      'Read',
      'skill: plugin:docs-assistant:changelog-review',
      'mcp:valkama/get_work_item',
      'Model output',
      'Other',
      'Not attributed',
    ],
    figures: [
      ['31%', '≈\u{A0}$69.82'],
      ['14%', '≈\u{A0}$31.28'],
      ['9%', '≈\u{A0}$19.25'],
      ['7%', '≈\u{A0}$16.84'],
      ['6%', '≈\u{A0}$33.69'],
      ['30%', '≈\u{A0}$62.57'],
      ['3%', '≈\u{A0}$7.22'],
    ],
  },
  ru: {
    caption: 'На что ушёл контекст',
    captionTree: 'Контекст задачи и подзадач',
    failed: 'Не удалось прочитать, сколько заняла работа.',
    stale: 'Не удалось обновить расходы. Показаны предыдущие значения.',
    retry: 'Повторить',
    running: ' · идёт',
    partial: 'Часть прогонов задачи ещё перечитывается; она стоит в «Не разнесено».',
    names: [
      'Bash',
      'Read',
      'навык: plugin:docs-assistant:changelog-review',
      'mcp:valkama/get_work_item',
      'Ответ модели',
      'Остальное',
      'Не разнесено',
    ],
    figures: [
      ['31\u{A0}%', '≈\u{A0}69,82\u{A0}$'],
      ['14\u{A0}%', '≈\u{A0}31,28\u{A0}$'],
      ['9\u{A0}%', '≈\u{A0}19,25\u{A0}$'],
      ['7\u{A0}%', '≈\u{A0}16,84\u{A0}$'],
      ['6\u{A0}%', '≈\u{A0}33,69\u{A0}$'],
      ['30\u{A0}%', '≈\u{A0}62,57\u{A0}$'],
      ['3\u{A0}%', '≈\u{A0}7,22\u{A0}$'],
    ],
  },
} as const

/** A card shows totals and sessions immediately. Detailed figures share a disclosure. */
async function openBreakdown(section: Locator) {
  await section.getByRole('button', { name: /^(?:Usage breakdown|Разбивка расходов)$/u }).click()
}

/** The block's list, by its hook (`AgentsUsageSummary`). */
const block = (section: Locator) => section.locator('[data-breakdown="context"]')
const rows = (section: Locator) => block(section).locator('[data-source]')

/** Each row as it reads: its name and its two figures, by their hooks. */
const readRows = (section: Locator) =>
  rows(section).evaluateAll((found) =>
    found.map((row) => [
      row.querySelector('.work-usage-name')?.textContent?.trim() ?? '',
      ...[...row.querySelectorAll('[data-fact]')].map((fact) => fact.textContent?.trim() ?? ''),
    ]),
  )

/** The widths the card is drawn at, each window's height and how the block's figures stand. */
const WIDTHS = [
  { width: 1280, height: 800, layout: 'columns' },
  { width: 1024, height: 768, layout: 'columns' },
  { width: 760, height: 800, layout: 'columns' },
  { width: 620, height: 800, layout: 'columns' },
  { width: 390, height: 844, layout: 'lines' },
] as const

const LOCALES = { en: 'en-US', ru: 'ru-RU' } as const
const LANGUAGE = { en: 'English', ru: 'Russian' } as const
/**
 * A tool's name wider than its line at every width, one word to a browser but for its slashes, and
 * the item's cost a hundred times the fixture's, so that each source's cost is too.
 */
const LONG_NAME =
  'mcp:archive_Remote_Docs_Reader_for_Teams/shared_workspace_documents/annotated_revisions_and_attachments/get_annotated_revision_source_with_all_parameters'
const LARGE_COST = 24_067
/** The unattributed share while 40 % of the runs are still read again: 1 − 0.97 × 0.6. */
const REREAD_SHARE = { en: '42%', ru: '42\u{A0}%' } as const

/** The names of the rows with those a running turn holds marked: the first and the fifth. */
const runningNames = (names: readonly string[], running: string) =>
  names.map((name, index) => ([0, 4].includes(index) ? `${name}${running}` : name))

for (const language of ['en', 'ru'] as const) {
  test.describe(`in ${LANGUAGE[language]}`, () => {
    test.use({ locale: LOCALES[language] })
    const words = WORDS[language]

    for (const { width, height, layout } of WIDTHS) {
      test(`the block stands whole at ${width}px`, async ({ page }, info) => {
        await page.setViewportSize({ width, height })
        await serve(page, whoUsage({ context: contextUsage() }))
        await page.goto(CARD)
        const section = await openCardAnalytics(page)
        await openBreakdown(section)
        await expect(rows(section)).toHaveCount(7)
        await expect(block(section)).toHaveAccessibleName(words.caption)
        expect(await readRows(section)).toEqual(
          words.names.map((name, index) => [name, ...words.figures[index]]),
        )
        await block(section).scrollIntoViewIfNeeded()
        const measured = await block(section).evaluate(measureBlock)
        expect(measured.rows).toHaveLength(7)
        for (const row of measured.rows) {
          expect(row.facts).toHaveLength(2)
          expect(row.nameClipped, 'a name cut short').toBe(false)
          // The share and the cost stand on one line, the share first, apart.
          expect(Math.abs(row.facts[0].top - row.facts[1].top)).toBeLessThanOrEqual(1)
          expect(row.facts[0].right).toBeLessThanOrEqual(row.facts[1].left + 0.5)
          for (const fact of row.facts) {
            // After the name on its line, or on a line of its own under it; inside the list.
            expect(fact.left >= row.name.right - 0.5 || fact.top >= row.name.bottom - 0.5).toBe(
              true,
            )
          }
        }
        expect(outside(measured), 'figures outside the list').toBe(0)
        expect(overlaps(measured), 'rows over each other').toBe(0)
        expect(measured.list.right).toBeLessThanOrEqual(measured.summary.right + 0.5)
        expect(Math.abs(measured.list.left - measured.roles.left)).toBeLessThanOrEqual(0.5)
        const columns = columnsOf(measured)
        expect(columns.layout).toBe(layout)
        expect(columns.shares).toBeLessThanOrEqual(1)
        expect(columns.costs).toBeLessThanOrEqual(1)
        // In columns the costs end on the summary's own edge, the edge its lists end on.
        expect(columns.edge).toBeLessThanOrEqual(1)
        // And they stand on the summary's grid: a share in the roles' tokens column, a cost in
        // their cost column, whatever the widest figure of either list is.
        expect(measured.roleColumns.tokens).toHaveLength(3)
        expect(measured.roleColumns.cost).toHaveLength(3)
        const offsets = againstRoles(measured)
        const edges = measured.rows.map((row) => row.facts[1].right)
        info.annotations.push({
          type: 'layout',
          description: `C7 ${language} ${width}px (${columns.layout}): summary ${tenth(measured.summary.left)}–${tenth(measured.summary.right)}, list ${tenth(measured.list.width)}, roles end ${tenth(measured.roles.right)}, list starts ${tenth(measured.list.left)}, share starts ${measured.rows.map((row) => tenth(row.facts[0].left)).join(' ')}, share ends ${measured.rows.map((row) => tenth(row.facts[0].right)).join(' ')}, cost ends ${edges.map((edge) => tenth(edge)).join(' ')}, widest name ${tenth(Math.max(...measured.rows.map((row) => row.name.width)))}; against the roles: ${offsetsNote(offsets)}`,
        })
        console.log(info.annotations.at(-1)?.description)
        expect(offsets.shareEnd, 'a share off the roles’ tokens column').toBeLessThanOrEqual(0.5)
        expect(offsets.costStart, 'a cost starting off the roles’ cost column').toBeLessThanOrEqual(
          0.5,
        )
        expect(offsets.costEnd, 'a cost ending off the roles’ cost column').toBeLessThanOrEqual(0.5)
        await expectNoSilentClipping(page, `the context block at ${width}px`)
        const results = await new AxeBuilder({ page })
          .include('.drawer .agents')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
        expect(results.violations.map((violation) => violation.id)).toEqual([])
        // The pointer off the figures above, whose hints the scroll may have brought under it.
        await block(section).hover({ position: { x: 1, y: 1 } })
        await requestedShot(page, `card-${width}-ready-block-${language}`)
      })
    }

    for (const { width, height } of WIDTHS.filter((one) => one.layout === 'columns')) {
      test(`a long name and large costs keep the roles’ columns at ${width}px, the name breaking after a slash`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height })
        await serve(
          page,
          whoUsage({
            estimated_api_cost_usd: LARGE_COST,
            context: contextUsage({ subjects: [LONG_NAME] }),
          }),
        )
        await page.goto(CARD)
        const section = await openCardAnalytics(page)
        await openBreakdown(section)
        await expect(rows(section)).toHaveCount(7)
        const long = block(section).locator(`[data-source="tool/${LONG_NAME}"]`)
        const name = long.getByText(LONG_NAME, { exact: true })
        await block(section).scrollIntoViewIfNeeded()
        const measured = await block(section).evaluate(measureBlock)
        expect(measured.rows).toHaveLength(7)
        expect(measured.roleColumns.tokens).toHaveLength(3)
        expect(measured.roleColumns.cost).toHaveLength(3)
        expect(inColumns(measured)).toBe(true)
        // The block's widest cost is wider than any of the roles', so the block's figures size
        // the cost column the two lists share.
        expect(Math.max(...measured.rows.map((row) => row.facts[1].width))).toBeGreaterThan(
          Math.max(...measured.roleColumns.cost.map(({ text }) => text.width)),
        )
        const offsets = againstRoles(measured)
        const breaks = await breaksIn(name)
        info.annotations.push({
          type: 'layout',
          description: `C7 long ${language} ${width}px: summary ${tenth(measured.summary.left)}–${tenth(measured.summary.right)}, against the roles: ${offsetsNote(offsets)}; the long name ${tenth(measured.rows[0].name.width)} wide breaks ${breaks.count}×, inside a word at ${JSON.stringify(breaks.inside)}`,
        })
        console.log(info.annotations.at(-1)?.description)
        expect(offsets.shareEnd, 'a share off the roles’ tokens column').toBeLessThanOrEqual(0.5)
        expect(offsets.costStart, 'a cost starting off the roles’ cost column').toBeLessThanOrEqual(
          0.5,
        )
        expect(offsets.costEnd, 'a cost ending off the roles’ cost column').toBeLessThanOrEqual(0.5)
        expect(columnsOf(measured).edge, 'the costs off the summary’s edge').toBeLessThanOrEqual(1)
        // The name is wider than its line and goes on to the next after a «/», nowhere else.
        expect(breaks.count).toBeGreaterThanOrEqual(1)
        expect(breaks.inside, 'a break inside a word').toEqual([])
        // The place to break is no text: the name, its copy and what a screen reader reads of the
        // row, which begins with the name, stay as written.
        expect(await name.evaluate((element) => element.textContent)).toBe(LONG_NAME)
        expect(await copyOf(name), 'what a copy takes').toBe(LONG_NAME)
        const said = await accessibleText(page, long)
        expect(said.slice(0, LONG_NAME.length), 'what a screen reader reads').toBe(LONG_NAME)
        await expectNoSilentClipping(page, `the long name at ${width}px`)
        await block(section).hover({ position: { x: 1, y: 1 } })
        await requestedShot(page, `card-${width}-long-block-${language}`)
      })
    }

    test('without the list of who worked, the costs end on the summary’s edge', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await serve(page, richUsage({ context: contextUsage() }))
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
      // The list the other checks measure against is not drawn for this work.
      await expect(section.locator('[data-breakdown="roles"]')).toHaveCount(0)
      await block(section).scrollIntoViewIfNeeded()
      const ends = await block(section).evaluate((list) => ({
        summary: list.closest('.work-usage')?.getBoundingClientRect().right ?? Number.NaN,
        costs: [...list.querySelectorAll('[data-fact="cost"]')].map(
          (cost) => cost.getBoundingClientRect().right,
        ),
      }))
      expect(ends.costs).toHaveLength(7)
      expect(strayOf(ends.costs, [ends.summary])).toBeLessThanOrEqual(0.5)
    })

    test('nothing stands while the read waits, and no row stands in for one', async ({ page }) => {
      await serve(page, richUsage({ context: contextUsage() }))
      const held = deferred<void>()
      await page.unroute(ITEM_USAGE)
      await page.route(ITEM_USAGE, async (route) => {
        await held.promise
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify(usageAnswer(richUsage({ context: contextUsage() }))),
        })
      })
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await expect(section.locator('.agent')).toHaveCount(1)
      await expect(section.locator('.work-usage')).toHaveCount(0)
      await expect(block(section)).toHaveCount(0)
      await expect(section.locator('[data-source]')).toHaveCount(0)
      await requestedShot(page, `card-1280-loading-${language}`)
      held.resolve()
      // The same locators find the summary and the block once the read answers.
      await expect(section.locator('.work-usage')).toHaveCount(1)
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
    })

    test('work that took nothing has no block', async ({ page }) => {
      await serve(page, noUsage({ context: contextUsage() }))
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await expect(section.locator('.agent')).toHaveCount(1)
      await expect(section.locator('.work-usage')).toHaveCount(0)
      await expect(block(section)).toHaveCount(0)
      await requestedShot(page, `card-1280-empty-${language}`)
    })

    test('runs still read again stand in «Not attributed», and a line under the rows says so', async ({
      page,
    }) => {
      await serve(page, richUsage({ context: contextUsage({ unread: 0.4 }) }))
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
      const unattributed = rows(section).last()
      await expect(unattributed).toHaveAttribute('data-source', 'unattributed')
      // 1 − 0.97 × 0.6 of the tokens.
      await expect(unattributed.locator('[data-fact="share"]')).toHaveText(REREAD_SHARE[language])
      const note = section.locator('[data-part="rereading"]')
      await expect(note).toHaveText(words.partial)
      await note.scrollIntoViewIfNeeded()
      const [list, line] = await Promise.all(
        [block(section), note].map((one) =>
          one.evaluate((element) => element.getBoundingClientRect().toJSON() as Box),
        ),
      )
      expect(line.top).toBeGreaterThanOrEqual(list.bottom - 0.5)
      await expectNoSilentClipping(page, 'the line under the block')
      await requestedShot(page, `card-1280-partial-block-${language}`)
    })

    test('a first read that fails draws no block and reads again on Retry', async ({ page }) => {
      await serve(page, null)
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      const failure = section.getByRole('alert')
      await expect(failure).toContainText(words.failed)
      await expect(block(section)).toHaveCount(0)
      await requestedShot(page, `card-1280-failed-${language}`)
      await page.unroute(ITEM_USAGE)
      await page.route(ITEM_USAGE, (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify(usageAnswer(richUsage({ context: contextUsage() }))),
        }),
      )
      await failure.getByRole('button', { name: words.retry }).click()
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
      await expect(section.getByRole('alert')).toHaveCount(0)
    })

    test('a later read that fails keeps the rows and says so', async ({ page }) => {
      await serve(page, richUsage({ context: contextUsage() }))
      const stream = await installStreamDouble(page)
      await page.clock.install()
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
      const before = await readRows(section)
      await page.unroute(ITEM_USAGE)
      await page.route(ITEM_USAGE, (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
      )
      await page.clock.fastForward('05:00')
      await stream.signal('agents')
      await expect(section.getByRole('alert')).toContainText(words.stale)
      expect(await readRows(section)).toEqual(before)
      await requestedShot(page, `card-1280-refresh-failed-${language}`)
    })

    test('the rows a running turn holds tokens of say it is running', async ({ page }) => {
      await serve(page, richUsage({ context: contextUsage({ running: ['Bash', 'response'] }) }))
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
      const read = await readRows(section)
      expect(read.map(([name]) => name)).toEqual(runningNames(words.names, words.running))
      await block(section).scrollIntoViewIfNeeded()
      await expectNoSilentClipping(page, 'running rows')
      await requestedShot(page, `card-1280-provisional-block-${language}`)
    })

    test('the goal’s clock label and value fit at 320px', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 720 })
      await serveGoal(page, richUsage({ scope: 'tree', context: contextUsage() }), () =>
        richUsage(),
      )
      await page.goto(CARD)
      await openCardAnalytics(page)
      const fact = page.locator('.drawer .usage-line [data-fact="time"]')
      await expect(fact).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      const overflow = await fact.evaluate((element) => {
        const line = element.closest('.usage-facts')
        if (!line) throw new Error('no usage line around the clock')
        const words = document.createRange()
        words.selectNodeContents(element)
        const text = words.getBoundingClientRect()
        const frame = line.getBoundingClientRect()
        return Math.max(frame.left - text.left, text.right - frame.right)
      })
      expect(
        overflow,
        'the complete clock label and value fit inside the usage line',
      ).toBeLessThanOrEqual(0.5)
    })

    test('a goal’s block counts its contents and says so', async ({ page }) => {
      const whole: ItemUsage = richUsage({ scope: 'tree', context: contextUsage() })
      await serveGoal(page, whole, () => richUsage())
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await openBreakdown(section)
      await expect(rows(section)).toHaveCount(7)
      await expect(block(section)).toHaveAccessibleName(words.captionTree)
    })
  })
}

test('figures moved out of the list at 390px are counted outside it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await serve(page, whoUsage({ context: contextUsage() }))
  await page.goto(CARD)
  const section = await openCardAnalytics(page)
  await openBreakdown(section)
  await expect(rows(section)).toHaveCount(7)
  await block(section).scrollIntoViewIfNeeded()
  expect(outside(await block(section).evaluate(measureBlock))).toBe(0)
  // Each row's first figure 2px past the list's edge, which the figure's dot never takes it.
  await page.addStyleTag({
    content: '[data-breakdown="context"] [data-fact="share"] { translate: -2px 0; }',
  })
  expect(outside(await block(section).evaluate(measureBlock))).toBe(7)
})
