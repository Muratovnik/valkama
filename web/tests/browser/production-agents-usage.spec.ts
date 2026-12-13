/**
 * How much work an item took, on its Agents tab in the real app: the whole at the head with what
 * each figure counts, each agent's share beside it, and its session's total with what bound to no
 * item. The doubles answer on the routes the interface
 * really reads, `/api/planning/work-item/usage` and `/api/planning/session/usage`.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { agentsUsageExample } from '../fixtures/agentsUsageExample.ts'
import { noUsage, richUsage, usageAnswer } from '../fixtures/usage.ts'
import { CARD, narrowUsageRows, openAgents, serve, serveGoal } from './agentsUsagePage.ts'
import { record } from './analyticsPage.ts'
import { shot } from './boardPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import {
  emptySession,
  extremeUsage,
  goalWhole,
  noCacheWriteUsage,
  unpricedUsage,
} from './served/agentsUsage.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'

test('the tab counts the session’s own run with the agents the record names', async ({ page }) => {
  const { item, sessions } = agentsUsageExample()
  await serve(page, item, sessions)
  await page.goto(CARD)
  await expect(page.locator('.drawer .inspector-tabs').getByRole('tab').nth(1)).toHaveText(
    'Agents 2',
  )
  const section = await openAgents(page)
  const rows = section.locator('.agent')
  await expect(rows).toHaveCount(2)
  // Most time first, each with what it spent, the run the record does not name included.
  await expect(rows.nth(0)).toContainText('Build the export')
  await expect(rows.nth(0)).toContainText('≈\u{A0}8\u{A0}h\u{A0}20\u{A0}min')
  await expect(rows.nth(0)).toContainText('≈\u{A0}$180.00')
  await expect(rows.nth(1)).toContainText('Main agent')
  await expect(rows.nth(1)).toContainText('3.7M\u{A0}tokens')
})

test('the head says the whole, and each figure says what it counts', async ({ page }) => {
  const { item, sessions } = noCacheWriteUsage()
  await serve(page, item, sessions)
  await page.goto(CARD)
  const section = await openAgents(page)
  const sessionCount = section.locator('.work-usage-figures').getByRole('button')
  await expect(sessionCount).toHaveText('Sessions 1')
  await expect(sessionCount).toHaveAccessibleDescription(/each once/u)
  const head = section.locator('.work-usage-totals')
  await expect(head).toBeHidden()
  await section
    .getByRole('button', { name: /^(?:Usage breakdown|How usage is calculated)$/u })
    .click()
  const figure = (name: RegExp) => head.getByRole('button', { name })
  await expect(head.getByRole('button')).toHaveText([
    'Time spent ≈\u{A0}9\u{A0}h',
    'Agent time ≈\u{A0}11\u{A0}h\u{A0}14\u{A0}min',
    'Cost ≈\u{A0}$240.67',
    // A kind nobody reported adds nothing, and the cached reads stay apart.
    'Tokens 17.9M',
  ])
  // What each figure counts is its description and its why, and not a line under the figures.
  await expect(figure(/^Time spent/u)).toHaveAccessibleDescription(
    /history is rebuilt from transcripts/u,
  )
  await expect(figure(/^Agent time/u)).toHaveAccessibleDescription(/Agents worked in parallel/u)
  await expect(figure(/^Cost/u)).toHaveAccessibleDescription(/at API prices and not a bill/u)
  await expect(figure(/^Tokens/u)).toHaveAccessibleDescription(/Reads from the cache are counted/u)
  await expect(section.locator('.work-usage-note')).toHaveCount(0)
  await figure(/^Cost/u).hover()
  await expect(page.getByRole('tooltip')).toContainText('not a bill')
  // The kinds and the models are the Analytics page's, which the link under the figures opens.
  await expect(section.locator('.work-usage')).not.toContainText('Read from cache')
  await expect(section.locator('.work-usage')).not.toContainText('claude-example-2')
})

test('a cost that leaves models out says which, and is marked incomplete', async ({ page }) => {
  await serve(page, unpricedUsage())
  await page.goto(CARD)
  const section = await openAgents(page)
  await section
    .getByRole('button', { name: /^(?:Usage breakdown|How usage is calculated)$/u })
    .click()
  await expect(section.locator('.work-usage-totals')).toContainText('Cost ≈\u{A0}$240.67 (partial)')
  await expect(section.locator('.work-usage-note')).toHaveText(
    'The cost is incomplete: no price for model-with-no-price.',
  )
})

/** What the session's agents left out of work, two hours and three minutes of it background. */
const LEFT_OUT = { human: 10, subagent: 20, parent: 25, background: 7380, external: 30, gap: 40 }

function usageWithExcluded(excluded: typeof LEFT_OUT) {
  const {
    item,
    sessions: [session],
  } = agentsUsageExample()
  const [main, ...subagents] = session.runs
  return { item, session: { ...session, excluded, runs: [{ ...main, excluded }, ...subagents] } }
}

test('the session’s head says its whole, its background beside its work and what bound to no item', async ({
  page,
}) => {
  const { item, session } = usageWithExcluded(LEFT_OUT)
  await serve(page, item, session)
  await page.goto(CARD)
  const section = await openAgents(page)
  const totals = section.locator('.session-usage-row')
  await expect(totals).toHaveCount(3)
  await expect(totals.nth(0)).toContainText('Whole session')
  // The work on the clock is the session's alone: the background adds nothing to it.
  const time = totals.nth(0).locator('[data-fact="time"]')
  await expect(time).toHaveText('≈\u{A0}1\u{A0}d\u{A0}20\u{A0}h')
  await expect(totals.nth(0)).toContainText('54.3M\u{A0}tokens')
  await expect(totals.nth(0)).toContainText('≈\u{A0}$1,875.16')
  // Right under it, under its own word and in the column of the session's time.
  await expect(totals.nth(1).locator('.session-usage-label')).toHaveText('Background')
  const background = totals.nth(1).locator('[data-fact="background"]')
  // What it is, the figure says to the keyboard and a finger as to the pointer.
  const figure = background.getByRole('button', { name: '2\u{A0}h\u{A0}3\u{A0}min' })
  await expect(figure).toHaveAccessibleDescription(/It is not work/u)
  const [work, beside] = await Promise.all([time.boundingBox(), background.boundingBox()])
  expect(
    work && beside ? Math.abs(work.x + work.width - (beside.x + beside.width)) : null,
  ).toBeLessThan(1)
  await figure.focus()
  const why = page.locator('.info-tip-panel')
  await expect(why).toContainText('It is not work')
  await page.keyboard.press('Escape')
  await expect(why).toHaveCount(0)
  await figure.click()
  await expect(why).toContainText('It is not work')
  await expect(totals.nth(2)).toContainText('No task')
  await expect(totals.nth(2)).toContainText('≈\u{A0}1\u{A0}d\u{A0}17\u{A0}h')
  await expect(totals.nth(2)).toContainText('36M\u{A0}tokens')
  await expect(totals.nth(2)).toContainText('≈\u{A0}$1,634.49')
})

test('a session that waited for no background work says so in the background’s row', async ({
  page,
}) => {
  const { item, session } = usageWithExcluded({ ...LEFT_OUT, background: 0 })
  await serve(page, item, session)
  await page.goto(CARD)
  const section = await openAgents(page)
  const totals = section.locator('.session-usage-row')
  await expect(totals).toHaveCount(3)
  await expect(totals.nth(0)).toContainText('Whole session')
  await expect(totals.nth(1).locator('.session-usage-label')).toHaveText('Background')
  await expect(totals.nth(1).getByRole('button')).toHaveText('no background')
  await expect(totals.nth(2)).toContainText('No task')
})

async function expectInlineReadings(groups: Locator) {
  const labels = groups.last().locator('.agent-spent .missing-label')
  await expect(labels).toHaveText(['Tokens', 'Cost'])
  await expect(labels.first()).toBeVisible()
}

async function expectSharedColumns(groups: Locator) {
  await expect(groups.last().locator('.agent-columns')).toBeVisible()
  for (const key of ['time', 'tokens', 'cost']) {
    const ends = await groups
      .locator(`[data-fact="${key}"]`)
      .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().right))
    expect(ends.length).toBeGreaterThanOrEqual(5)
    expect(Math.max(...ends) - Math.min(...ends), key).toBeLessThan(1)
  }
}

for (const [width, checkReadings] of [
  [390, expectInlineReadings],
  [720, expectSharedColumns],
  [1280, expectSharedColumns],
] as const) {
  test(`session totals and individual runs share columns and show missing readings at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const { item, sessions } = agentsUsageExample({ twoSessions: true })
    await serve(page, item, sessions)
    await page.goto(CARD)
    const section = await openAgents(page)
    const groups = section.locator('.agent-group')
    await expect(groups).toHaveCount(2)
    await expect(groups.first().locator('.session-usage-row').first()).toBeVisible()
    const second = groups.last()
    await expect(second.locator('.session-usage-row').first()).toContainText('0 tokens')
    await expect(second.locator('.session-usage-row').first()).toContainText('$2.15 (partial)')
    await expect(second.locator('.agent-spent [data-fact="cost"]')).toContainText('no data')
    await checkReadings(groups)
    await expectNoSilentClipping(page, `two sessions at ${width}px`)
    await groups.first().scrollIntoViewIfNeeded()
    await page.screenshot(shot(info, `two-sessions-${width}.png`))
  })
}

/** What the session's read waits on until a test answers it. */
const UNANSWERED = () => {}

/** Where the first agent's row stands, from the top of the drawer's scrolled content. */
const firstAgentTop = (section: Locator) =>
  section
    .locator('.agent')
    .first()
    .evaluate((row) => Math.round(row.getBoundingClientRect().top * 10) / 10)

for (const width of [620, 760, 1024, 1280])
  for (const [name, left] of [
    ['with background', LEFT_OUT],
    ['without background', { ...LEFT_OUT, background: 0 }],
  ] as const)
    test(`at ${width}px the agents do not move when the session’s read answers, ${name}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const { item, session } = usageWithExcluded(left)
      await serve(page, item, session)
      let answer: () => void = UNANSWERED
      const held = new Promise<void>((resolve) => (answer = resolve))
      await page.route('**/api/planning/session/usage?*', async (route) => {
        await held
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify(usageAnswer(session)),
        })
      })
      await page.goto(CARD)
      const section = await openAgents(page)
      await expect(section.locator('.session-usage.is-waiting')).toBeVisible()
      await expect(section.locator('.session-progress')).toContainText('Loading session usage')
      await expect(section.locator('.session-usage')).toHaveAttribute('aria-busy', 'true')
      expect(await narrowUsageRows(section)).toEqual([])
      const waiting = await firstAgentTop(section)
      answer()
      await expect(section.locator('.session-usage-row')).toHaveCount(3)
      await expect(section.locator('.session-progress')).toHaveCount(0)
      const answered = await firstAgentTop(section)
      await record(info, `agents shift ${width} ${name}`, { waiting, answered })
      expect(answered).toBe(waiting)
    })

test('a session nothing was read for has no totals and no zeros', async ({ page }) => {
  await serve(page, agentsUsageExample().item, emptySession())
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent')).toHaveCount(2)
  await expect(section.locator('.session-usage')).toHaveCount(0)
  await expect(section.locator('.session-usage-row')).toHaveCount(0)
  await expect(section.locator('.agent-spent').first()).toBeVisible()
  await expect(section.locator('.agent-columns')).toHaveCount(1)
  await expect(section).not.toContainText('$0.00')
})

test('a session keeps its columns when there are no figures for this item', async ({ page }) => {
  await serve(page, noUsage())
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent')).toHaveCount(1)
  await expect(section.locator('.work-usage')).toHaveCount(0)
  await expect(section.locator('.agent-spent')).toHaveCount(0)
  await expect(section.locator('.session-usage-row').first()).toBeVisible()
  await expect(section.locator('.agent-columns')).toHaveCount(1)
})

test('a failed read says so on the tab and reads again on request', async ({ page }) => {
  const { item, sessions } = agentsUsageExample()
  await serve(page, null, sessions)
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent')).toHaveCount(1)
  const failure = section.getByRole('alert')
  await expect(failure).toContainText('Could not read how much work this took.')
  expect(await narrowUsageRows(section)).toEqual([])
  await page.unroute('**/api/planning/work-item/usage?*')
  await page.route('**/api/planning/work-item/usage?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(usageAnswer(item)),
    }),
  )
  await failure.getByRole('button', { name: 'Retry' }).click()
  await expect(section.locator('.work-usage')).toBeVisible()
  await expect(section.getByRole('alert')).toHaveCount(0)
})

test('a later read that fails keeps the numbers, says so and reads again on request', async ({
  page,
}) => {
  const { item, sessions } = agentsUsageExample()
  await serve(page, item, sessions)
  const stream = await installStreamDouble(page)
  await page.clock.install()
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.work-usage')).toBeVisible()

  await page.unroute('**/api/planning/work-item/usage?*')
  await page.route('**/api/planning/work-item/usage?*', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  )
  await page.clock.fastForward('05:00')
  await stream.signal('agents')
  const failure = section.getByRole('alert')
  await expect(failure).toContainText('Could not read how much work this took.')
  await expect(section.locator('.work-usage')).toBeVisible()
  expect(await narrowUsageRows(section)).toEqual([])

  await page.unroute('**/api/planning/work-item/usage?*')
  await page.route('**/api/planning/work-item/usage?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(usageAnswer(item)),
    }),
  )
  await failure.getByRole('button', { name: 'Retry' }).click()
  await expect(section.getByRole('alert')).toHaveCount(0)
  await expect(section.locator('.work-usage')).toBeVisible()
})

test('a goal’s tab lists its own agents, and its counter counts only them', async ({ page }) => {
  const asked = await serveGoal(page, goalWhole(), () => richUsage())
  await page.goto(CARD)
  await expect(page.locator('.drawer .inspector-tabs').getByRole('tab').nth(1)).toHaveText(
    'Agents 2',
  )
  const section = await openAgents(page)
  const rows = section.locator('.agent')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Build the export')
  await expect(rows.nth(0)).toContainText('≈\u{A0}8\u{A0}h\u{A0}20\u{A0}min')
  await expect(rows.nth(1)).toContainText('Main agent')
  // The children's runs have no row on the goal, so no short id stands in for them.
  await expect(section).not.toContainText('a3a79fc9')
  await expect(section).not.toContainText('a58241d0')
  // The summary keeps the whole of the goal, the children's time included.
  await section
    .getByRole('button', { name: /^(?:Usage breakdown|How usage is calculated)$/u })
    .click()
  await expect(section.locator('.work-usage-totals').getByRole('button').nth(1)).toHaveText(
    'Agent time ≈\u{A0}16\u{A0}h\u{A0}40\u{A0}min',
  )
  expect(asked).toEqual(expect.arrayContaining(['tree', 'item']))
})

test('a goal whose own runs did not read says so on the tab and reads them on request', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 900 })
  let answering = false
  await serveGoal(page, goalWhole(), () => (answering ? richUsage() : null))
  await page.goto(CARD)
  const section = await openAgents(page)
  // The whole still stands; the rows stand without their figures, and say why.
  await expect(section.locator('.work-usage')).toBeVisible()
  await expect(section.locator('.agent')).toHaveCount(1)
  await expect(section.locator('.agent-spent')).toHaveCount(0)
  const failure = section.getByRole('alert')
  await expect(failure).toContainText('Could not read how much work this took.')
  await expectNoSilentClipping(page, 'own runs failed at 390px')
  const results = await new AxeBuilder({ page })
    .include('.drawer .agents')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
  await page.screenshot(shot(info, 'agents-usage-own-runs-failed-390.png'))
  answering = true
  await failure.getByRole('button', { name: 'Retry' }).click()
  await expect(section.locator('.agent')).toHaveCount(2)
  await expect(section.locator('.agent-spent').first()).toContainText(
    '≈\u{A0}8\u{A0}h\u{A0}20\u{A0}min',
  )
  await expect(section.getByRole('alert')).toHaveCount(0)
})

for (const width of [390, 1280]) {
  test(`a long list with extreme numbers stands whole at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await serve(page, extremeUsage())
    await page.goto(CARD)
    const section = await openAgents(page)
    await expect(section.locator('.agent')).toHaveCount(41)
    await expect(section.locator('.agent-spent').first()).toContainText('≈\u{A0}$13,000.55')
    await expectNoSilentClipping(page, `agents usage at ${width}px`)
    const results = await new AxeBuilder({ page })
      .include('.drawer .agents')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(results.violations.map((violation) => violation.id)).toEqual([])
    await page.screenshot(shot(info, `agents-usage-${width}.png`))
  })
}
