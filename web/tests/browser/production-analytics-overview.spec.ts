/**
 * The overview of the Analytics page in the real app, where the page opens. The oracle is the
 * requirement: its three figures, what changed from the period before right under them, the period's
 * chart across the panel and the three cards of first values, in that order, the first screen
 * naming the project behind a change; how high the chart stands is
 * `production-analytics-overview-field`'s; a figure is the control that chooses the page's measure, pressed by more than a colour and from
 * the keyboard, and the address keeps it; the chart outlines the period before on its own scale;
 * what changed names the projects, models and tasks that moved most by the measure's own units, and
 * what is left; a card's heading opens
 * its section and a row narrows the view; a single day stands as its hours. Each run prints what
 * it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { pageAt, record, serve } from './analyticsPage.ts'
import { shot } from './boardPage.ts'
import { backToOverview, expectNameThroughTick, openOverview, WORLD } from './overviewPage.ts'
import { MODELS } from './served/analyticsOverview.ts'
import { LONG_TITLE, WIDE_CHANGES } from './served/overviewPage.ts'
import { test } from './test.ts'

const path = (page: Page) => page.url().slice(new URL(page.url()).origin.length)

/** Where each part of the overview stands against the panel that holds it, and how it scrolls. */
async function overviewLayout(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('.analytics-panel')
    if (!panel) throw new Error('no panel')
    // It runs in the page, where nothing outside it is in scope.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page
    const place = (element: Element) => {
      const { top, bottom, left, right } = element.getBoundingClientRect()
      return {
        top: Math.round(top),
        bottom: Math.round(bottom),
        left: Math.round(left),
        right: Math.round(right),
      }
    }
    const parts = ['.spending-tiles', '.overview-changes', '.spending-days', '.overview-top']
    return {
      panel: {
        ...place(panel),
        scrollHeight: panel.scrollHeight,
        clientHeight: panel.clientHeight,
        scrollTop: panel.scrollTop,
      },
      parts: parts.flatMap((selector) =>
        [...panel.querySelectorAll(selector)].map((element) => ({ selector, ...place(element) })),
      ),
      document: {
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
      },
    }
  })
}

test('opens a plain address on the overview, its parts in order at 1440×900', async ({
  page,
}, info) => {
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/analytics/usage?')) asked.push(request.url())
  })
  await serve(page, WORLD)
  const panel = await openOverview(page, 1440, 900)
  await expect(page.locator('.analytics-rail [aria-current="page"]')).toHaveText(/^Overview/u)
  expect(path(page)).toBe(pageAt())
  const layout = await overviewLayout(page)
  await record(info, 'analytics overview 1440x900', { layout, reads: asked.length })
  await page.screenshot(shot(info, 'analytics-overview-1440x900.png'))
  // The document stands still: whatever the overview lacks room for, its panel scrolls.
  expect(layout.document.scrollHeight).toBe(layout.document.clientHeight)
  expect(layout.panel.scrollTop).toBe(0)
  const count = (selector: string) => layout.parts.filter((part) => part.selector === selector)
  expect(count('.spending-tiles')).toHaveLength(1)
  expect(count('.spending-days')).toHaveLength(1)
  expect(count('.overview-changes')).toHaveLength(1)
  expect(count('.overview-top')).toHaveLength(3)
  for (const part of layout.parts) {
    expect(part.top, part.selector).toBeGreaterThanOrEqual(layout.panel.top)
    expect(part.right, part.selector).toBeLessThanOrEqual(layout.panel.right)
  }
  // The chart spans the panel as the figures do, what changed between the two; the three cards
  // stand in one row under it.
  const [tiles] = count('.spending-tiles')
  const [chart] = count('.spending-days')
  expect([chart?.left, chart?.right]).toEqual([tiles?.left, tiles?.right])
  const [changes] = count('.overview-changes')
  expect(changes?.top).toBeGreaterThan(tiles?.bottom ?? 0)
  expect(changes?.bottom, 'what changed stands on the first screen').toBeLessThan(900)
  expect(chart?.top).toBeGreaterThan(changes?.bottom ?? 0)
  const row = count('.overview-top')
  expect(new Set(row.map(({ top }) => top)).size).toBe(1)
  expect(row.every((card) => card.top > (chart?.bottom ?? 0))).toBe(true)
  expect(row[0]?.left).toBe(tiles?.left)
  const cardTitles = panel.locator('.overview-cards h3')
  await expect(cardTitles).toHaveText(['Tasks', 'Models', 'Projects'])
  // The context tile shares its listing read. The overview and rail share period reads.
  expect(new Set(asked).size).toBe(asked.length)
  const reads = asked.map((url) => new URL(url).searchParams)
  const context = reads.filter((query) => query.get('group_by') === 'context_source')
  expect(context.map((query) => query.get('listing'))).toEqual(['true'])
  // The week before is read by project, whose steps the chart outlines, and by model.
  expect(reads.length - context.length).toBe(13)
})

test('a figure chooses the measure, pressed by a check, from the keyboard, into the address', async ({
  page,
}) => {
  await serve(page, WORLD)
  const panel = await openOverview(page, 1440, 900)
  const figures = panel.getByRole('radiogroup', { name: 'What the charts show' })
  const radios = figures.getByRole('radio')
  await expect(radios).toHaveCount(3)
  await expect(radios.nth(0)).toHaveAttribute('aria-checked', 'true')
  await expect(radios.nth(0).locator('.tile-chosen')).toBeVisible()
  await expect(figures.locator('.tile-chosen')).toHaveCount(1)
  await radios.nth(0).focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => path(page)).toBe(pageAt({ measure: 'tokens' }))
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true')
  await expect(radios.nth(1).locator('.tile-chosen')).toBeVisible()
  await expect(figures.locator('.tile-chosen')).toHaveCount(1)
  await expect(panel.locator('.spending-days h3')).toHaveText('Tokens per day, by project')
  // The cards and what changed say the measure chosen: model-a's 13 hours of the week's 19, at
  // a hundred thousand tokens an hour, and their share of the whole.
  await expect(panel.locator('[data-card="model"] .ranked-value').first()).toHaveText(
    /^1\.3M \u{B7} 68%$/u,
  )
  await page.reload()
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true')
})

test('the chart outlines the period before on its own scale, in the legend, the hint and the table', async ({
  page,
}) => {
  await serve(page, WORLD)
  const panel = await openOverview(page, 1440, 900)
  const days = panel.locator('.spending-days')
  // Monday the 2nd held twelve hours, more than this Monday: the scale reaches past it.
  await expect(days.locator('.period-before')).toHaveCount(3)
  await expect(days.locator('.chart-mark[data-mark="outline"]')).toHaveText('period before')
  await expect(days.locator('.period-scale')).toContainText('15')
  const heights = await days.locator('.period-slot').evaluateAll((slots) =>
    slots.map((slot) => {
      const stack = slot.querySelector('.period-stack')?.getBoundingClientRect()
      // The period before is a short mark: its height on the plot is where its middle stands.
      const mark = slot.querySelector('.period-before')?.getBoundingClientRect()
      const floor = stack?.bottom ?? 0
      const before = mark ? floor - (mark.top + mark.bottom) / 2 : 0
      return { stack: Math.round(stack?.height ?? 0), before: Math.round(before) }
    }),
  )
  // Monday: eight hours against twelve; Wednesday so far: four hours against a quarter of one.
  expect(heights[0]?.before).toBeGreaterThan(heights[0]?.stack ?? 0)
  expect(heights[2]?.before).toBeLessThan(heights[2]?.stack ?? 0)
  // The latest day's hint says the figure of the period before in words.
  await expect(days.locator('.period-column[tabindex="0"]')).toHaveAttribute(
    'data-tooltip',
    /period before 15\smin/u,
  )
  await days.getByRole('radio', { name: 'Table' }).click()
  await expect(days.locator('thead th').nth(-2)).toHaveText('period before')
  await expect(days.locator('tbody tr').first().locator('td').nth(-2)).toHaveText(/^12\sh$/u)
})

interface ChangedLine {
  amount: string
  name: string
  rows: number
  whole: boolean
}

/**
 * What changed as it is read, a column by its dimension: each line's name, its amount, how many
 * lines of text it takes, and whether the amount stands whole inside its line, clear of the name.
 */
const changedColumns = (panel: Locator): Promise<Record<string, ChangedLine[]>> =>
  panel.locator('[data-changed]').evaluateAll((columns) =>
    Object.fromEntries(
      columns.map((column) => [
        (column as HTMLElement).dataset.changed ?? '',
        [...column.querySelectorAll('.overview-changes-line')].map((line) => {
          const part = (name: string) => {
            const found = line.querySelector<HTMLElement>(`.overview-changes-${name}`)
            if (!found) throw new Error(`a line with no ${name}`)
            return found
          }
          const [name, amount] = [part('name'), part('amount')]
          const [names, amounts] = [name.getBoundingClientRect(), amount.getBoundingClientRect()]
          return {
            name: name.textContent.trim(),
            amount: amount.textContent.replaceAll(/\s+/gu, ' ').trim(),
            rows: Math.round(names.height / Number.parseFloat(getComputedStyle(name).lineHeight)),
            whole:
              amount.scrollWidth <= amount.clientWidth + 1 &&
              amounts.right <= line.getBoundingClientRect().right + 0.5 &&
              names.right <= amounts.left,
          }
        }),
      ]),
    ),
  )

test('what changed names the projects, models and tasks that moved most, each adding up to the whole', async ({
  page,
}) => {
  await serve(page, WORLD)
  const panel = await openOverview(page, 1440, 900)
  const changes = panel.locator('.overview-changes')
  // Nineteen hours against eighteen and a quarter.
  await expect(changes.locator('[data-part="whole"]')).toHaveText(/^\+\s45\smin$/u)
  const columns = await changedColumns(panel)
  const read = Object.fromEntries(
    Object.entries(columns).map(([by, lines]) => [by, lines.map((one) => [one.name, one.amount])]),
  )
  expect(read).toEqual({
    project: [
      ['beta', '+ 3 h'],
      ['gamma', '+ 3 h'],
      ['alpha', '− 5 h 15 min'],
    ],
    model: [
      ['model-b', '+ 4 h 45 min'],
      ['model-c', '+ 1 h'],
      ['model-a', '− 5 h'],
    ],
    // Four smaller rises are left: MAIN-3 and MAIN-5 by two hours, MAIN-4 and MAIN-6 by one.
    work_item: [
      [expect.stringMatching(/^MAIN-2 /u), '+ 2 h 45 min'],
      ['No task', '− 4 h'],
      [expect.stringMatching(/^MAIN-1 /u), '− 4 h'],
      ['The rest', '+ 6 h'],
    ],
  })
  // A task is a link to its card, a project opens its side panel, work on no task leads nowhere.
  const tasks = changes.locator('[data-changed="work_item"] [data-way]')
  await expect(tasks.first()).toHaveAttribute('href', /MAIN-2/u)
  await expect(tasks.nth(1)).not.toHaveAttribute('href')
  await changes.locator('[data-changed="project"] [data-way]').first().click()
  await expect(page.getByRole('dialog')).toContainText('beta')
})

/** The overview's address at a width: under 1200 pixels the page opens on its section. */
const overviewAt = (width: number, state: Record<string, string>) =>
  pageAt(width < 1200 ? { open: 'section', ...state } : state)

const SIZES = [
  [1440, 900],
  [1280, 800],
  [1024, 768],
  [390, 844],
] as const

/** The measure each world is read in: the cost for the five-digit one, the time otherwise. */
const measureOf = (world: string): Record<string, string> =>
  world.includes('cost') ? { measure: 'cost' } : {}

for (const locale of ['en-US', 'ru-RU'])
  test.describe(locale, () => {
    test.use({ locale })
    for (const [world, work] of Object.entries(WIDE_CHANGES))
      test(`what changed keeps a wide amount whole on its line: ${world}`, async ({
        page,
      }, info) => {
        await serve(page, work)
        for (const [width, height] of SIZES) {
          const panel = await openOverview(page, width, height, overviewAt(width, measureOf(world)))
          const columns = await changedColumns(panel)
          await record(info, `changes-wide ${locale} ${world} ${width}`, columns)
          expect(Object.keys(columns), `${width}`).toEqual(['project', 'model', 'work_item'])
          const lines = Object.values(columns).flat()
          expect(lines.length, `${width}`).toBeGreaterThanOrEqual(9)
          expect(
            lines.filter(({ rows, whole }) => rows !== 1 || !whole),
            `${width}`,
          ).toEqual([])
        }
      })
  })

/** What holds focus: its tag, its name, whether its ring is drawn, and where it stands. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement
    return {
      tag: active?.tagName,
      name: active?.getAttribute('aria-label') ?? active?.textContent?.trim(),
      ringed: active?.matches(':focus-visible') ?? false,
      panel: active?.matches('.analytics-panel') ?? false,
      card: active?.closest<HTMLElement>('[data-card]')?.dataset.card ?? null,
    }
  })

/** A card's heading pressed by the pointer or by a key. */
const OPEN_BY = {
  click: (heading: Locator) => heading.click(),
  Enter: (heading: Locator) => heading.press('Enter'),
}

for (const key of ['click', 'Enter'] as const)
  test(`a card’s heading opened by ${key} takes focus to the section, and Back brings it to the heading`, async ({
    page,
  }, info) => {
    await serve(page, WORLD)
    const panel = await openOverview(page, 1440, 900)
    const heading = panel.locator('[data-card="model"]').getByRole('button', { name: 'Models' })
    await OPEN_BY[key](heading)
    await expect.poll(() => path(page)).toBe(pageAt({ by: 'model' }))
    await expect(panel.locator('.dimension-panel:not([inert])')).toBeVisible()
    const opened = await focused(page)
    await backToOverview(page, panel, key === 'Enter')
    await expect(heading).toBeFocused()
    const back = await focused(page)
    await record(info, `card-focus ${key}`, { opened, back })
    // The section's panel, named as the rail names the section, ringed only after a key.
    expect(opened).toEqual({
      tag: 'SECTION',
      name: 'Model',
      ringed: key === 'Enter',
      panel: true,
      card: null,
    })
    expect(back).toMatchObject({ tag: 'BUTTON', name: 'Models', card: 'model' })
  })

test('a section chosen on the rail keeps the focus on its tile', async ({ page }) => {
  await serve(page, WORLD)
  await openOverview(page, 1440, 900)
  const tile = page.locator('.analytics-rail [data-section="model"]')
  await tile.click()
  await expect.poll(() => path(page)).toBe(pageAt({ by: 'model' }))
  await expect(tile).toBeFocused()
})

test('a single day stands as its hours beside the day before', async ({ page }, info) => {
  await serve(page, WORLD)
  const day = pageAt({ period: 'custom', from: '2026-11-10', to: '2026-11-10' })
  const panel = await openOverview(page, 1440, 900, day)
  const days = panel.locator('.spending-days')
  await expect(days.locator('h3')).toHaveText('Agent time per hour, by project')
  await expect(days.locator('.period-slot')).toHaveCount(24)
  // The day is past, so each of its hours has begun and narrows the view to itself, as a day does.
  await expect(days.locator('button.period-column')).toHaveCount(24)
  // The day before worked at ten, the hour this day did too.
  await expect(days.locator('.period-slot[data-key*="T10:00"] .period-before')).toHaveCount(1)
  await expect(days.locator('.period-before')).toHaveCount(1)
  await page.screenshot(shot(info, 'analytics-overview-day-1440x900.png'))
})

test('a card’s figure is as wide as itself, and the name of its row takes the rest', async ({
  page,
}, info) => {
  await serve(page, MODELS)
  const panel = await openOverview(page, 1440, 900)
  const models = panel.locator('[data-card="model"]')
  // Each figure with its share of the week's 6 h 59 min: 10 800, 7 200 and 7 140 of 25 140 seconds.
  await expect(models.locator('.ranked-value')).toHaveText([
    /^3\sh \u{B7} 43%$/u,
    /^2\sh \u{B7} 29%$/u,
    /^1\sh\s59\smin \u{B7} 28%$/u,
  ])
  const rows = await models.locator('.ranked-line').evaluateAll((lines) =>
    lines.map((line) => {
      const label = line.querySelector('.ranked-label')
      const figure = line.querySelector('.ranked-value')?.getBoundingClientRect()
      return {
        name: label?.textContent ?? '',
        cut: !label || label.scrollWidth > label.clientWidth,
        nameWidth: Math.round(label?.getBoundingClientRect().width ?? 0),
        figureRight: Math.round(figure?.right ?? 0),
      }
    }),
  )
  await record(info, 'model rows', rows)
  // The long figure of the last row takes no room from the names above it.
  expect(rows.map((row) => [row.name, row.cut])).toEqual([
    ['claude-sonnet-5-5', false],
    ['claude-opus-5-5', false],
    ['gpt-6.1-sol', false],
  ])
  expect(rows[0]?.nameWidth).toBeGreaterThan(rows[2]?.nameWidth ?? 0)
  // The figures still end on one edge.
  expect(new Set(rows.map((row) => row.figureRight)).size).toBe(1)
})

for (const locale of ['en', 'ru'] as const)
  test(`a name cut in what changed says itself whole, and a whole one shows none, at 320px in ${locale}`, async ({
    page,
  }, info) => {
    await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
    await serve(page, LONG_TITLE)
    const panel = await openOverview(page, 320, 900, overviewAt(320, {}))
    const changes = panel.locator('.overview-changes')
    const cut = changes.locator('[data-changed="work_item"] [data-way="up"]').first()
    const whole = changes.locator('[data-changed="project"] [data-way]').first()
    const name = cut.locator('.overview-changes-name')
    const measured = await name.evaluate((element) => ({
      text: element.textContent ?? '',
      shown: element.clientWidth,
      holds: element.scrollWidth,
    }))
    await record(info, `changes-cut-${locale}`, measured)
    expect(measured.holds, 'the name is cut').toBeGreaterThan(measured.shown)

    // Its words laid whole over the cut ones.
    const hint = page.locator('.whole-text')
    await page.mouse.move(0, 0)
    await name.hover()
    await expectNameThroughTick(panel, hint, measured.text)

    // A name the card holds whole has no hint: one shown already hands over at once, and goes.
    await whole.locator('.overview-changes-name').hover()
    await expect(hint).toBeHidden()

    // From the keyboard too: the task's link in focus says its name whole.
    await page.mouse.move(0, 0)
    await changes.locator('[data-changed="model"] [data-way]').last().focus()
    await page.keyboard.press('Tab')
    await expect(cut).toBeFocused()
    await expect(hint).toBeVisible()
    await expect(hint).toHaveText(measured.text)
  })
