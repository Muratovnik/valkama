/**
 * Who spent an item's work and under which organization, on its Analytics tab in the real app, at
 * the three widths the card is used at: the strip of organizations with its marks where work under
 * one known organization is followed by work under another, and each organization with its share. Every box is measured after the
 * last write, and nothing on the tab may clip what it holds. The tab's link opens the Analytics
 * page filtered to the item, and the app takes that address as the page's own.
 *
 * The figures of an organization stand in the columns of who did the work, at every width of the
 * card and in both languages, and a refresh that failed is said nearer the summary it speaks of
 * than the sessions under it: on an edge of their own the lists of one summary read as three
 * tables, and 32px from both the line belonged to neither.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'

import { DEFAULT_VIEW, readAddress } from '@/shared/api/analyticsAddress.ts'

import { ORG_A, whoUsage } from '../fixtures/usage.ts'
import { expectReportAlignment } from './agentsUsageAlignment.ts'
import { CARD, openCardAnalytics, serve } from './agentsUsagePage.ts'
import { shot } from './boardPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { noWorkThisWeek } from './served/agentsUsage.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'

interface Box {
  bottom: number
  left: number
  right: number
  top: number
  width: number
}

/** Which share of a number's width stands on its mark, by the point it says (`PlacedTick.edge`). */
const POINT: Record<string, number> = { start: 0, middle: 0.5, end: 1 }

/** A box to a tenth of a pixel, for the record the run prints. */
const tenth = (value: number) => Math.round(value * 10) / 10
const brief = (box: Box) => `${tenth(box.left)}+${tenth(box.width)}`

/** What the strip and its words measure, read in the page in one pass. */
function measureAccounts(root: Element) {
  const read = (element: Element): Box => {
    const { left, right, top, bottom, width } = element.getBoundingClientRect()
    return { left, right, top, bottom, width }
  }
  const all = (selector: string) => [...root.querySelectorAll(selector)].map((one) => read(one))
  const strip = root.querySelector('.account-strip')
  const drawer = root.closest('.drawer')
  if (!strip || !drawer) throw new Error('the strip or its drawer is missing')
  return {
    strip: read(strip),
    drawer: read(drawer),
    parts: all('.account-part'),
    marks: all('.account-mark'),
    numbers: all('.chart-tick'),
    // Which point of its number stands on a mark: its middle unless the mark is near an end.
    edges: [...root.querySelectorAll<HTMLElement>('.chart-tick')].map((tick) => tick.dataset.edge),
    rows: all('.account-row'),
    changes: all('.account-change'),
  }
}

/** Each row of who did the work: the list's box, the name's and each of its three figures'. */
function measureRoles(list: Element) {
  const read = (element: Element): Box => {
    const { left, right, top, bottom, width } = element.getBoundingClientRect()
    return { left, right, top, bottom, width }
  }
  return [...list.querySelectorAll('.work-usage-row')].map((row) => {
    const name = row.querySelector('.work-usage-name')
    if (!name) throw new Error('a row without its name')
    return {
      list: read(list),
      name: read(name),
      facts: [...row.querySelectorAll('.usage-fact')].map((fact) => read(fact)),
    }
  })
}

/**
 * How far the figures of one column stray from each other down the list, where the drawer gives
 * them columns: time under time, cost under cost. A narrow drawer sets them in a line of their
 * own under each name, where they are not columns and nothing is compared.
 */
function columnSpread(rows: ReturnType<typeof measureRoles>) {
  const inColumns = rows.every((row) => row.facts[0].top < row.name.bottom - 0.5)
  if (!inColumns) return { inColumns: 'lines', spread: 0 }
  const spreads = [0, 1, 2].map((column) => {
    const ends = rows.map((row) => row.facts[column].right)
    return Math.max(...ends) - Math.min(...ends)
  })
  return { inColumns: 'columns', spread: Math.max(...spreads) }
}

const two = (value: number) => String(value).padStart(2, '0')

/** The day a moment falls on in this machine's calendar, which is the browser's: `2026-08-13`. */
function dayOf(moment: string, daysLater = 0): string {
  const at = new Date(moment)
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate() + daysLater)
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
}

test('the tab opens Analytics filtered to the item, over the days of its work', async ({
  page,
}) => {
  const usage = whoUsage()
  // The fixture's work: four stretches of one day, the first begun at 08:00 UTC, the last at 18:00.
  const [first, last] = ['2026-08-13T08:00:00Z', '2026-08-13T18:00:00Z']
  await page.clock.setFixedTime(new Date(2026, 10, 11, 14, 30))
  await serve(page, usage)
  const asked: URLSearchParams[] = []
  await page.route('**/api/analytics/usage?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    asked.push(query)
    return route.fulfill({ json: noWorkThisWeek(query) })
  })
  await page.goto(CARD)
  const section = await openCardAnalytics(page)
  await section.getByRole('link', { name: 'Usage', exact: true }).click()
  await expect(page).toHaveURL(/\/modules\/analytics\/global\?state=/u)
  // The app takes the address as the page's own: it opens the page, not the route's recovery.
  const analytics = page.locator('.analytics-page')
  await expect(analytics).toBeVisible()
  await expect(page.locator('.route-recovery')).toHaveCount(0)
  // The page reads the view the link wrote, says a filter is set and asks for the item's work.
  const state = new URL(page.url()).searchParams.get('state') ?? ''
  // The link names its section, so the page opens on the item's tasks and not on its overview.
  expect(readAddress(JSON.parse(Buffer.from(state, 'base64url').toString('utf8')))).toEqual({
    ...DEFAULT_VIEW,
    by: 'work_item',
    open: true,
    period: 'custom',
    from: dayOf(first),
    to: dayOf(last),
    filters: { work_item: [usage.work_item_id] },
  })
  await expect(analytics.locator('.analytics-rail [aria-current="page"]')).toHaveText(/^Task/u)
  // The bar says one filter is set: its chip, in the row under the bar's line.
  await expect(analytics.locator('.analytics-bar-chips [data-filter-chip]')).toHaveText([
    /^Task: .+$/u,
  ])
  // The page's own read, the period beside the one before, asks for the item's work alone.
  const own = () => asked.filter((query) => query.get('compare') === 'true')
  await expect.poll(() => own().length).toBeGreaterThan(0)
  expect(own().map((query) => query.get('work_item'))).toEqual(own().map(() => usage.work_item_id))
  // And for those days whole, not for this week: the tab's figures are of all the item's work.
  expect(own().map((query) => [query.get('from'), query.get('to')])).toEqual(
    own().map(() => [dayOf(first), dayOf(last, 1)]),
  )
})

test('nearby changes keep both marks and the full history without overlapping digits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const usage = whoUsage()
  const [first, next, unknown, last] = usage.account_stretches
  const seconds = usage.agent_seconds - 2
  await serve(page, {
    ...usage,
    account_stretches: [
      { ...first, seconds: seconds - last.seconds },
      { ...next, seconds: 1 },
      { ...unknown, seconds: 1 },
      last,
    ],
    accounts: usage.accounts.map((entry) => {
      const duration = entry.account.id === ORG_A ? seconds : 1
      return { ...entry, seconds: duration, share: duration / usage.agent_seconds }
    }),
  })
  await page.goto(CARD)
  const section = await openCardAnalytics(page)
  await section.getByRole('button', { name: 'Usage breakdown' }).click()
  const accounts = section.locator('.usage-accounts')
  await expect(accounts.locator('.account-mark')).toHaveCount(2)
  await expect(accounts.locator('.chart-tick')).toHaveCount(1)
  await accounts.getByRole('button', { name: 'Organization changes' }).click()
  await expect(accounts.locator('.account-change:visible')).toHaveCount(3)
  await expectNoSilentClipping(page, 'organization changes')
})

/** Where each figure of a list's rows ends or, wrapped under the name, starts, by its key. */
function figureEdges(section: Element) {
  const rows = (selector: string) =>
    [...section.querySelectorAll(selector)].map((row) =>
      Object.fromEntries(
        [...row.querySelectorAll<HTMLElement>('[data-fact]')].map((fact) => {
          const { left, right } = fact.getBoundingClientRect()
          return [fact.dataset.fact, { left, right }]
        }),
      ),
    )
  const { right } = (section.querySelector('.work-usage') as Element).getBoundingClientRect()
  return {
    right,
    roles: rows('[data-breakdown="roles"] .work-usage-row'),
    accounts: rows('.account-row'),
  }
}

for (const language of ['en', 'ru'] as const)
  // Three columns where there is room, the last of them ending on the summary's own edge, and one
  // line of figures from the same start where there is none.
  for (const { width, side, keys, last } of [
    { width: 1280, side: 'right', keys: ['time', 'tokens', 'cost'], last: ['cost'] },
    { width: 620, side: 'right', keys: ['time', 'tokens', 'cost'], last: ['cost'] },
    { width: 390, side: 'left', keys: ['time'], last: [] },
  ] as const)
    test(`at ${width}px the organizations' figures share the roles' columns and a failed refresh stays by the summary (${language})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 })
      await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), language)
      await serve(page, whoUsage())
      const stream = await installStreamDouble(page)
      await page.clock.install()
      await page.goto(CARD)
      const section = await openCardAnalytics(page)
      await section
        .getByRole('button', { name: /^(?:Usage breakdown|Разбивка расходов)$/u })
        .click()
      const { right, roles, accounts } = await section.evaluate(figureEdges)
      expect(roles).toHaveLength(3)
      expect(accounts).toHaveLength(3)
      for (const row of accounts)
        for (const key of keys)
          expect(Math.abs(row[key][side] - roles[0][key][side]), key).toBeLessThanOrEqual(0.5)
      for (const row of accounts)
        for (const key of last) expect(Math.abs(row[key].right - right)).toBeLessThanOrEqual(0.5)

      await page.unroute('**/api/planning/work-item/usage?*')
      await page.route('**/api/planning/work-item/usage?*', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
      )
      await page.clock.fastForward('05:00')
      await stream.signal('agents')
      await expect(section.getByRole('alert')).toBeVisible()
      const room = await section.evaluate((root) => {
        const box = (selector: string) =>
          (root.querySelector(selector) as Element).getBoundingClientRect()
        const alert = box('[role="alert"]')
        return {
          over: alert.top - box('.work-usage-totals').bottom,
          under: box('.agent-group').top - alert.bottom,
        }
      })
      expect(room.over).toBeGreaterThanOrEqual(0)
      expect(room.over, 'nearer the summary than the sessions').toBeLessThan(room.under)
    })

for (const width of [1440, 1024, 390]) {
  test(`the organizations the work ran under stand whole at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 })
    const usage = whoUsage()
    await serve(page, usage)
    await page.goto(CARD)
    const section = await openCardAnalytics(page)
    await section.getByRole('button', { name: 'Usage breakdown' }).click()
    const accounts = section.locator('.usage-accounts')
    await expect(accounts.locator('.account-part')).toHaveCount(4)
    // The work ran under `a`, `b`, one nobody recorded, then `a`: the unknown stretch is drawn and
    // listed but is not a change, so the marks are where `b` and where `a` again start.
    const changedAt = [1, 3]
    await expect(accounts.locator('.account-mark')).toHaveCount(changedAt.length)
    await expect(accounts.locator('.account-row')).toHaveCount(3)
    await expect(accounts.locator('.account-row').first()).toContainText(ORG_A.slice(0, 8))
    await expect(accounts.locator('.account-change')).toHaveCount(changedAt.length + 1)
    await expect(accounts.locator('.account-change').first()).toBeHidden()
    await accounts.getByRole('button', { name: 'Organization changes', exact: false }).click()
    await expect(accounts.locator('.account-change').first()).toBeVisible()
    await accounts.scrollIntoViewIfNeeded()
    const measured = await accounts.evaluate(measureAccounts)
    const { strip, parts, marks, numbers } = measured
    // The parts tile the strip in time order, each as long as its share of the time.
    expect(Math.abs(parts[0].left - strip.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(parts[3].right - strip.right)).toBeLessThanOrEqual(1)
    for (const [index, part] of parts.entries()) {
      const share = usage.account_stretches[index].seconds / usage.agent_seconds
      expect(Math.abs(part.width - strip.width * share)).toBeLessThan(1.5)
    }
    // Each mark stands on the boundary its change begins at, its number over the strip.
    for (const [index, mark] of marks.entries()) {
      const begins = parts[changedAt[index]]
      expect(Math.abs(mark.left + mark.width / 2 - begins.left)).toBeLessThanOrEqual(1)
      expect(strip.top - numbers[index].bottom).toBeGreaterThanOrEqual(6)
      expect(numbers[index].left).toBeGreaterThanOrEqual(measured.drawer.left)
      expect(numbers[index].right).toBeLessThanOrEqual(measured.drawer.right)
      // Never past the strip's ends, and by its point on its mark unless that would hang past.
      expect(numbers[index].left).toBeGreaterThanOrEqual(strip.left - 0.5)
      expect(numbers[index].right).toBeLessThanOrEqual(strip.right + 0.5)
      const point = POINT[measured.edges[index] ?? 'middle'] ?? 0.5
      const wanted = mark.left + mark.width / 2 - point * numbers[index].width
      const held = Math.min(Math.max(wanted, strip.left), strip.right - numbers[index].width)
      expect(Math.abs(numbers[index].left - held), 'a number off its mark').toBeLessThanOrEqual(1)
    }
    for (const row of [...measured.rows, ...measured.changes])
      expect(row.right).toBeLessThanOrEqual(strip.right + 0.5)
    // The stretch nobody recorded the organization of is the plain neutral, as its swatch in the
    // list beside «Unknown organization» is: never hatched, since a hatch says a figure not final.
    const paints = await accounts.evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('.account-part, .account-swatch')].map((mark) => ({
        slot: mark.dataset.slot,
        paint: getComputedStyle(mark).backgroundColor,
        mask: getComputedStyle(mark).maskImage,
      })),
    )
    const unknown = paints.filter((mark) => mark.slot === 'apart')
    expect(unknown, 'the unknown stretch and its swatch').toHaveLength(2)
    expect(new Set(unknown.map((mark) => mark.paint)).size, 'one neutral').toBe(1)
    expect(paints.map((mark) => mark.mask)).toEqual(paints.map(() => 'none'))
    await expect(accounts.locator('.account-row').filter({ hasText: 'Unknown' })).toHaveCount(1)
    info.annotations.push({
      type: 'layout',
      description: `R2 ${width}px: strip ${brief(strip)}, parts ${parts.map((part) => brief(part)).join(' ')}, marks ${marks.map((mark) => tenth(mark.left + mark.width / 2)).join(' ')}, rows end ${measured.rows.map((row) => tenth(row.right)).join(' ')}`,
    })
    console.log(info.annotations.at(-1)?.description)
    await expectNoSilentClipping(page, `organizations at ${width}px`)
    const results = await new AxeBuilder({ page })
      .include('.drawer .agents')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(results.violations.map((violation) => violation.id)).toEqual([])
    await page.screenshot(shot(info, `agents-organizations-${width}.png`))
  })

  test(`who did the work stands in its columns at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 })
    await serve(page, whoUsage())
    await page.goto(CARD)
    const section = await openCardAnalytics(page)
    await section.getByRole('button', { name: 'Usage breakdown' }).click()
    const roles = section.locator('[data-breakdown="roles"]')
    await expect(roles.locator('.work-usage-row')).toHaveCount(3)
    await expect(roles.locator('.work-usage-row').last()).toContainText('Adviser')
    await roles.scrollIntoViewIfNeeded()
    const rows = await roles.evaluate(measureRoles)
    for (const row of rows) {
      expect(row.facts).toHaveLength(3)
      for (const fact of row.facts) {
        // A figure stands after its name on the name's line, or on a line of its own under it.
        expect(fact.left >= row.name.right - 0.5 || fact.top >= row.name.bottom - 0.5).toBe(true)
        expect(fact.right).toBeLessThanOrEqual(row.list.right + 0.5)
      }
    }
    // Where the drawer gives the figures columns, each lines up down the list.
    const { inColumns, spread } = columnSpread(rows)
    expect(spread).toBeLessThanOrEqual(1)
    // The way to Analytics starts at the lists' edge, on one line, inside the tab.
    const link = section.locator('[data-card-analytics="report"]')
    const { box, size } = await link.evaluate((element) => ({
      box: element.getBoundingClientRect().toJSON() as Box,
      size: Number.parseFloat(getComputedStyle(element).fontSize),
    }))
    await expectReportAlignment(section, rows[0].list.left)
    expect(box.right).toBeLessThanOrEqual(rows[0].list.right + 0.5)
    // A second line would make it at least two of its letters tall.
    expect(box.bottom - box.top).toBeLessThan(2 * size)
    info.annotations.push({
      type: 'layout',
      description: `R3 ${width}px (${inColumns}): list ${brief(rows[0].list)}, names ${rows.map((row) => brief(row.name)).join(' ')}, figure ends ${rows[0].facts.map((fact) => tenth(fact.right)).join(' ')}; R4 link ${brief(box)} h ${tenth(box.bottom - box.top)}`,
    })
    console.log(info.annotations.at(-1)?.description)
    await expectNoSilentClipping(page, `who did the work at ${width}px`)
    await page.screenshot(shot(info, `agents-roles-${width}.png`))
  })
}
