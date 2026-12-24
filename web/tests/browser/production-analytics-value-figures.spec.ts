/**
 * What a task's side panel says its figures are of, in the real app over the browser double. The
 * oracle is the requirement (`DESIGN.md`, Analytics): the heading of the figures names the period
 * of the page as the page names a period, and another period chosen is named instead; under them
 * the task's figures of all time, its agents' time and its cost, are the very figures the task's
 * card says in its line, by the same names, since both are one read said one way: the agents'
 * time is the card's «Agent time», never its «Time spent». A session's panel says its
 * figures of all time as the card's Analytics tab reads them, with how long its agents waited for
 * their own background work beside the agents' time under its own word, and neither those nor the
 * period's figures and share count that wait as work.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'

import { readAddress } from '@/shared/api/analyticsAddress.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { task } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { WORK_GROUP as WORK } from '../fixtures/quotaSpent.ts'
import { richUsage, sessionUsage, usageAnswer } from '../fixtures/usage.ts'
import { openCardAnalytics } from './agentsUsagePage.ts'
import { pageAt, record, serve, serveTask } from './analyticsPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { workItem } from './planningFixtures.ts'
import { test } from './test.ts'

/** The task the backend holds, whose card opens. */
const IMPORT = task(264, workItem.title)
const NAME = `MAIN-264 ${workItem.title}`

/** Two hours of it on Tuesday and one on Wednesday, beside another task on Monday. */
const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 10, 10),
    group: { work_item: IMPORT, ...WORK },
    spend: { seconds: 7200, tokens: 2_000_000, cost: 20 },
  },
  {
    at: new Date(2026, 10, 11, 10),
    group: { work_item: IMPORT, ...WORK },
    spend: { seconds: 3600, tokens: 800_000, cost: 8 },
  },
  {
    at: new Date(2026, 10, 9, 10),
    group: { work_item: task(2, 'Write the release notes'), ...WORK },
    spend: { seconds: 1800, tokens: 100_000, cost: 1 },
  },
]

/** What the task's work came to over all its time, as the card's read answers it. */
const ALL_TIME = 1234.56

const detail = { by: 'work_item', detail: JSON.stringify({ by: 'work_item', value: IMPORT.id }) }

async function openPanel(page: Page, state: Record<string, string>) {
  await page.goto(pageAt(state))
  const panel = page.getByRole('dialog', { name: `Details: ${NAME}` })
  await expect(panel).toBeVisible()
  await expect(panel.locator('[data-part="figures"]')).toBeVisible()
  return panel
}

test('a task’s panel names the period of its figures and says the figures of all time its card says', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page, WORLD)
  await serveTask(page)
  const asked: string[] = []
  await page.route('**/api/planning/work-item/usage?*', async (route) => {
    asked.push(new URL(route.request().url()).search)
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(usageAnswer(richUsage({ estimated_api_cost_usd: ALL_TIME }))),
    })
  })

  // The week, from Monday the 9th to Wednesday afternoon.
  const panel = await openPanel(page, detail)
  const figures = panel.locator('[data-part="figures"]')
  const heading = figures.getByRole('heading')
  await expect(heading).toHaveText('Figures · Nov 9 – 11')
  await expect(figures.locator('[data-figure="time"] dd')).toHaveText('3 h')
  await expect(figures.locator('[data-figure="cost"] dd')).toHaveText('≈ $28.00')
  const allTime = panel.locator('[data-part="all-time"]')
  await expect(allTime.getByRole('heading')).toHaveText('All time')
  const agents = allTime.locator('[data-figure="agents"]')
  await expect(agents.locator('dt')).toHaveText('Agent time')
  await expect(agents.locator('dd')).toHaveText('≈\u{A0}11\u{A0}h\u{A0}14\u{A0}min')
  const costFact = allTime.locator('[data-figure="cost"]')
  await expect(costFact.locator('dt')).toHaveText('Cost')
  const cost = costFact.locator('dd')
  await expect(cost).toHaveText('≈\u{A0}$1,234.56')
  const name = await agents.locator('dt').textContent()
  const time = await agents.locator('dd').textContent()
  const said = {
    agents: `${name ?? ''} ${time ?? ''}`,
    cost: `Cost ${(await cost.textContent()) ?? ''}`,
  }

  // The task's card says the same figures in its line, the agents' time by the same name.
  await panel.getByRole('link', { name: 'Open the card' }).click()
  const analytics = await openCardAnalytics(page)
  const totals = analytics.getByRole('button', { name: /^Time spent/u })
  await expect(totals.locator('[data-fact="cost"]')).toHaveText(said.cost)
  await expect(totals.locator('[data-fact="agents"]')).toHaveText(said.agents)

  // The reader's own days, Tuesday and Wednesday: the panel names them instead.
  const own = await openPanel(page, {
    ...detail,
    period: 'custom',
    from: '2026-11-10',
    to: '2026-11-11',
  })
  await expect(own.locator('[data-part="figures"]').getByRole('heading')).toHaveText(
    'Figures · Nov 10 – 11',
  )
  // The panel asks as the card does: the item by its reference, its own work alone.
  expect(new Set(asked)).toEqual(new Set(['?id=MAIN-264&scope=item']))
  await record(info, 'value figures', { said, asked })
})

/** A session's work over the week, seven hours of it on Monday, beside another session's. */
const SESSION = {
  id: '11111111-0000-4000-8000-000000000001',
  unknown: false,
  family: 'claude',
  opened_in: '',
  opened_host: '',
  title: 'Session 1',
}
const SESSION_WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 9, 10),
    group: { executor: SESSION, ...WORK },
    spend: { seconds: 7 * 3600, tokens: 700_000, cost: 7 },
  },
  {
    at: new Date(2026, 10, 10, 10),
    group: {
      executor: { ...SESSION, id: SESSION.id.replace('1', '2'), title: 'Session 2' },
      ...WORK,
    },
    spend: { seconds: 3 * 3600, tokens: 300_000, cost: 3 },
  },
]

/** The words of the figures of all time, then the background, the agents' and the period's time. */
const WORDS = {
  en: {
    figures: ['Agent time', 'Background', 'Cost'],
    timeline: 'Timeline',
    background: '2\u{A0}h\u{A0}3\u{A0}min',
    agents: '≈\u{A0}11\u{A0}h\u{A0}6\u{A0}min',
    period: '7\u{A0}h',
  },
  ru: {
    figures: ['Время агентов', 'Фон', 'Стоимость'],
    timeline: 'Хронология',
    background: '2\u{A0}ч\u{A0}3\u{A0}мин',
    agents: '≈\u{A0}11\u{A0}ч\u{A0}6\u{A0}мин',
    period: '7\u{A0}ч',
  },
} as const

for (const locale of ['en', 'ru'] as const)
  test(`in ${locale} a session’s panel says its background beside its agents’ time of all time, and no figure of work counts it`, async ({
    page,
  }, info) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await page.setViewportSize({ width: 1440, height: 900 })
    await serve(page, SESSION_WORLD)
    const asked: string[] = []
    await page.route('**/api/planning/session/usage?*', async (route) => {
      asked.push(new URL(route.request().url()).search)
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(
          usageAnswer(
            sessionUsage({
              session_id: SESSION.id,
              agent_seconds: 40_000,
              estimated_api_cost_usd: ALL_TIME,
              excluded: { human: 1, subagent: 2, parent: 3, background: 7380, external: 4, gap: 5 },
            }),
          ),
        ),
      })
    })
    await page.goto(
      pageAt({ by: 'executor', detail: JSON.stringify({ by: 'executor', value: SESSION.id }) }),
    )
    const panel = page.getByRole('dialog')
    const allTime = panel.locator('[data-part="all-time"]')
    await expect(allTime.locator('[data-figure="background"] dd')).toHaveText(
      WORDS[locale].background,
    )
    // Beside the agents' time, under its own word, before the cost.
    await expect(allTime.locator('dt')).toHaveText([...WORDS[locale].figures])
    await expect(allTime.locator('[data-figure="agents"] dd')).toHaveText(WORDS[locale].agents)
    // The period's figures are the session's work alone: seven hours, 70% of the page's ten.
    const figures = panel.locator('[data-part="figures"]')
    await expect(figures.locator('[data-figure="time"] dd')).toHaveText(WORDS[locale].period)
    await expect(figures.locator('[data-figure="share"] dd')).toContainText('70')
    expect(new Set(asked)).toEqual(new Set([`?session_id=${SESSION.id}`]))
    await record(info, `session all time ${locale}`, {
      figures: await allTime.locator('dt, dd').allTextContents(),
    })

    const name = WORDS[locale].timeline
    await allTime.getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    expect(readAddress(parsePlatformRoute(page.url()).state).timeline).toEqual({
      scope: 'session',
      references: [SESSION.id],
    })
  })

/** How a read of all time is answered: with its figures, or by a failure in their place. */
type Answer = (route: Route) => Promise<void>

/** A read of all time that fails, as a server that could not answer it does. */
const fails: Answer = (route) =>
  route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'failed', message: 'failed' } }),
  })

/**
 * How a panel is served and opened: a session's, or a task's, each with its figures of all time,
 * read as `answer` says, or answered with its figures where it says nothing.
 */
const PANELS = {
  executor: async (page: Page, answer?: Answer) => {
    await serve(page, SESSION_WORLD)
    await page.route(
      '**/api/planning/session/usage?*',
      answer ??
        ((route) =>
          route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify(usageAnswer(sessionUsage({ session_id: SESSION.id }))),
          })),
    )
    return pageAt({ by: 'executor', detail: JSON.stringify({ by: 'executor', value: SESSION.id }) })
  },
  task: async (page: Page, answer?: Answer) => {
    await serve(page, WORLD)
    await serveTask(page)
    await page.route(
      '**/api/planning/work-item/usage?*',
      answer ??
        ((route) =>
          route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify(usageAnswer(richUsage({ estimated_api_cost_usd: ALL_TIME }))),
          })),
    )
    return pageAt(detail)
  },
} as const

for (const locale of ['en', 'ru'] as const)
  for (const kind of ['executor', 'task'] as const)
    test(`in ${locale} a ${kind}’s panel starts the figures of the period and of all time at one edge at every width`, async ({
      page,
    }, info) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(await PANELS[kind](page))
      const panel = page.getByRole('dialog')
      const allTime = panel.locator('[data-part="all-time"]')
      await expect(allTime.locator('dd').first()).not.toBeEmpty()
      const measured: Record<number, number[]> = {}
      for (const width of [1280, 1024, 760, 620, 390]) {
        await page.setViewportSize({ width, height: 900 })
        // The left edge of each list's figures and of its names, in the panel's own terms.
        const edges = await panel.evaluate((element) =>
          ['figures', 'all-time'].flatMap((part) => {
            const list = element.querySelector(`[data-part="${part}"]`)
            const name = list?.querySelector('dt')?.getBoundingClientRect().left ?? Number.NaN
            const figure = list?.querySelector('dd')?.getBoundingClientRect().left ?? Number.NaN
            return [name, figure]
          }),
        )
        measured[width] = edges
        const [periodName, periodFigure, allName, allFigure] = edges
        expect(Math.abs(periodName - allName), `names at ${width}px`).toBeLessThan(0.5)
        expect(Math.abs(periodFigure - allFigure), `figures at ${width}px`).toBeLessThan(0.5)
      }
      await record(info, `one edge ${kind} ${locale}`, measured)
    })

/**
 * The left edge of the first figure of the period's list, from the panel's own: the panel may
 * still be sliding in when it is first measured.
 */
const periodFigureEdge = (panel: Locator) =>
  panel.evaluate((element) => {
    const figure = element.querySelector('[data-part="figures"] dd')
    return (
      (figure?.getBoundingClientRect().left ?? Number.NaN) - element.getBoundingClientRect().left
    )
  })

for (const locale of ['en', 'ru'] as const)
  for (const kind of ['executor', 'task'] as const)
    test(`in ${locale} a ${kind}’s figures of the period stay put when the read of all time fails`, async ({
      page,
    }, info) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width: 1280, height: 900 })
      // The read of all time waits until the figures of the period are measured, then fails.
      let answer!: () => void
      const answered = new Promise<void>((resolve) => (answer = resolve))
      await page.goto(
        await PANELS[kind](page, async (route) => {
          await answered
          await fails(route)
        }),
      )
      const panel = page.getByRole('dialog')
      const allTime = panel.locator('[data-part="all-time"]')
      await expect(panel.locator('[data-part="figures"] dd').first()).not.toBeEmpty()
      await expect(allTime.locator('[data-figure="failed"]')).toHaveCount(0)
      await expect(allTime.locator('[data-figure]')).toHaveCount(kind === 'executor' ? 3 : 2)
      const waiting = await periodFigureEdge(panel)
      answer()
      await expect(allTime.locator('[data-figure]')).toHaveCount(1)
      await expect(allTime.locator('[data-figure="failed"]')).toBeVisible()
      const failed = await periodFigureEdge(panel)
      expect(Math.abs(failed - waiting), 'the period’s figures after the failure').toBeLessThan(0.5)
      await record(info, `failure ${kind} ${locale}`, { waiting, failed })
    })

for (const [elapsed, expected] of [
  [45, '<1\u{A0}min'],
  [30, '<1\u{A0}min'],
] as const)
  test(`all-time agent work matches the card for 45 work seconds in ${elapsed}s`, async ({
    page,
  }) => {
    await serve(page, WORLD)
    await serveTask(page)
    await page.route('**/api/planning/work-item/usage?*', (route) =>
      route.fulfill({
        json: usageAnswer(
          richUsage({ elapsed_seconds: elapsed, agent_seconds: 45, quality: 'observed' }),
        ),
      }),
    )
    const panel = await openPanel(page, detail)
    await expect(panel.locator('[data-part="all-time"] [data-figure="agents"] dd')).toHaveText(
      expected,
    )
  })

for (const width of [1440, 1024])
  test(`at ${width}px the figures of all time stand whole inside the panel`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await serve(page, WORLD)
    await serveTask(page)
    await page.route('**/api/planning/work-item/usage?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(usageAnswer(richUsage({ estimated_api_cost_usd: ALL_TIME }))),
      }),
    )
    const panel = await openPanel(page, detail)
    const allTime = panel.locator('[data-part="all-time"]')
    await expect(allTime.locator('[data-figure="agents"] dd')).not.toBeEmpty()
    const rows = await allTime.evaluate((element) => {
      const room = element.getBoundingClientRect()
      return [...element.querySelectorAll('dt, dd')].map((cell) => {
        const box = cell.getBoundingClientRect()
        return {
          text: cell.textContent,
          inside: box.left >= room.left - 0.5 && box.right <= room.right + 0.5,
          lines: Math.round(box.height / Number.parseFloat(getComputedStyle(cell).lineHeight)),
        }
      })
    })
    await record(info, `value figures of all time ${width}`, rows)
    expect(rows).toHaveLength(4)
    for (const row of rows) {
      expect(row.inside, `${row.text} inside the panel`).toBe(true)
      expect(row.lines, `${row.text} on one line`).toBe(1)
    }
    await expectNoSilentClipping(
      page,
      `figures of all time at ${width}px`,
      '[data-part="all-time"]',
    )
  })
