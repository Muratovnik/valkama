/**
 * A session's card as its state changes under it, in the real app with the plan's route
 * answered: what its button says in every state the session can be in, and every card of one
 * session telling what a press on one of them found out.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import {
  agentsInEveryState,
  CRASHED,
  heldSessions,
  IN_DESKTOP,
  IN_TERMINAL,
  IN_VSCODE,
  openPlanFor,
  shortHolderCard,
} from './openSessionFixtures.ts'
import { cardOf, keysToOpening, nameIn, restOn } from './openSessionPage.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

interface Opening {
  always?: string
  /** Where the page's clock starts, installed before the page loads. */
  clock?: string
  locale?: 'en' | 'ru'
  /** A program this computer lacks, where every session that has not ended for good opens. */
  missing?: string
  width?: number
}

/** The plan of a session whose place is a program this computer lacks. */
const lacking = (answer: Record<string, unknown>, host: string) =>
  answer.state === 'gone' || answer.state === 'headless'
    ? answer
    : {
        ...answer,
        opens: null,
        one_action: false,
        steps: [{ kind: 'explain', reason: 'not-installed', host }],
      }

/** The card, with its holder and one agent for each state; `lost` makes one session gone. */
async function openCard(
  page: Page,
  { always, clock, locale = 'en', missing, width = 1280 }: Opening = {},
) {
  await page.setViewportSize({ width, height: 1200 })
  await page.addInitScript(
    ({ language, place }) => {
      localStorage.setItem('valkama-locale', language)
      if (place)
        localStorage.setItem(
          'valkama-settings',
          JSON.stringify({ sessions: { claude: { fallback: 'vscode', always: place } } }),
        )
    },
    { language: locale, place: always },
  )
  const lost = new Set<string>()
  await installBackend(page, {
    agents: agentsInEveryState,
    card: shortHolderCard,
    sessionNames: heldSessions(),
    openPlan: (query) => {
      const planned = openPlanFor(query) as Record<string, unknown>
      const answer = missing ? lacking(planned, missing) : planned
      return lost.has(query.get('session') ?? '')
        ? {
            ...answer,
            state: 'gone',
            opens: null,
            one_action: false,
            steps: [{ kind: 'explain', reason: 'gone', archived: true }],
          }
        : answer
    },
  })
  if (clock) await page.clock.install({ time: new Date(clock) })
  await page.goto(CARD)
  await expect(nameIn(page.locator('.drawer .card-holder'))).toBeVisible()
  return { lost }
}

/** The card's Agents tab, in the language it is open in, and the rows under it. */
async function showAgents(page: Page) {
  const tab = page
    .locator('.drawer .inspector-tabs')
    .getByRole('tab', { name: /^(?:Agents|Агенты) /u })
  await tab.click()
  await expect(page.locator('.drawer .agents')).toBeVisible()
}

/** The states a parent can be in, by its name, and what its card's button says in each. */
const STATES = [
  ['Review notes', 'Open in VS Code', 'Открыть в VS Code'],
  ['First draft', 'Open in Claude Desktop', 'Открыть в Claude Desktop'],
  ['Terminal run', 'Show what can be done', 'Показать, что можно сделать'],
  ['Lost work', 'not in client', 'нет в клиенте'],
  ['Night attempt', 'No window · open', 'Без окна · открыта'],
  ['Codex pass', 'Open in Codex', 'Открыть в Codex'],
  ['Moved folder', 'session folder unknown', 'неизвестна папка сессии'],
  ['Long silence', 'Show what can be done', 'Показать, что можно сделать'],
] as const

for (const locale of ['en', 'ru'] as const)
  test(`a session’s card says what its button does in each of its states, in ${locale}`, async ({
    page,
  }) => {
    await openCard(page, { locale })
    await showAgents(page)
    const heads = page.locator('.drawer .agents .agent-group-head')
    const agents = agentsInEveryState()
    await expect(heads).toHaveCount(STATES.length)
    for (const [index, [name, en, ru]] of STATES.entries()) {
      const head = heads.nth(index)
      await expect(nameIn(head)).toHaveText(name)
      const card = await restOn(head, agents[index].session_id)
      // What opens is a button, and what does not is words with their why.
      await expect(card.locator('button.open-action, .open-action-still')).toHaveText([
        locale === 'en' ? en : ru,
      ])
    }
  })

for (const [locale, always, words] of [
  ['en', undefined, 'Open the parent session in VS Code'],
  ['ru', 'cursor', 'Открыть родительскую сессию в Cursor'],
] as const)
  test(`an agent’s card opens its parent and says so, in ${locale}`, async ({ page }) => {
    await openCard(page, { always, locale })
    await showAgents(page)
    const [agent] = agentsInEveryState()
    const card = await restOn(page.locator('.drawer .agents .agent-name').first(), agent.agent_id)
    await expect(card.locator('button.open-action')).toHaveText(words)
  })

test('a press that finds the session gone tells every card of it, and keeps focus', async ({
  page,
}) => {
  const { lost } = await openCard(page)
  const opening = await keysToOpening(page.locator('.drawer .card-holder'), IN_VSCODE)
  await expect(opening).toHaveText('Open in VS Code')
  lost.add(IN_VSCODE)
  await page.keyboard.press('Enter')
  await expect(
    page.getByRole('status').filter({ hasText: 'The client no longer has this session.' }),
  ).toHaveCount(1)
  const card = cardOf(page, IN_VSCODE)
  await expect(card.locator('.open-action-still')).toHaveText('not in client')
  // Focus stays on the card, now on the way to why it opens nothing.
  await expect(card.locator('.info-tip-trigger')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await showAgents(page)
  const groups = page.locator('.drawer .agents .agent-group-head')
  // The agents' parent is the same session, and its card says so; another's is as it was.
  const parent = await restOn(groups.first(), IN_VSCODE)
  await expect(parent.locator('.open-action-still')).toHaveText('not in client')
  const other = await restOn(groups.nth(1), IN_DESKTOP)
  await expect(other.locator('button.open-action')).toHaveText('Open in Claude Desktop')
})

// The session fell silent at 09:15 on the 10th: 2 days 23 hours before the clock's 08:30
// on the 13th, which is 2.97 days and no «2 days».
for (const [locale, heading, silent] of [
  [
    'en',
    'Session status unknown',
    ', 2\u{A0}d\u{A0}23\u{A0}h\u{A0}ago. The session may have ended unexpectedly',
  ],
  [
    'ru',
    'Статус сессии неизвестен',
    ', 2\u{A0}дн.\u{A0}23\u{A0}ч\u{A0}назад. Сессия могла завершиться без уведомления',
  ],
] as const)
  test(`a silent session says how long ago in the units the agents use, in ${locale}`, async ({
    page,
  }) => {
    await openCard(page, { clock: '2026-08-13T08:30:00Z', locale })
    const row = page.locator('.step-holder').filter({ hasText: 'Long silence' })
    const card = await restOn(row, CRASHED)
    await card.locator('button.open-action').click()
    await expect(page.getByRole('dialog', { name: heading })).toContainText(silent)
  })

/**
 * How many lines the first run of `words` inside `root` is laid out on, found whatever
 * kind of space stands between its parts, so a span that can break is found broken.
 */
const linesOf = (root: Locator, words: string) =>
  root.evaluate((node, parts) => {
    const escaped = parts.map((part) => part.replaceAll('.', String.raw`\.`))
    const pattern = new RegExp(escaped.join(String.raw`\s`), 'u')
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let at = walker.nextNode(); at; at = walker.nextNode()) {
      const found = pattern.exec(at.textContent ?? '')
      if (!found) continue
      const range = document.createRange()
      range.setStart(at, found.index)
      range.setEnd(at, found.index + found[0].length)
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
    }
    return 0
  }, words.split('\u{A0}'))

// At 07:30 on the 16th the agents last showed activity 2 days 23 hours ago, and the
// silent session fell quiet 5 days 22 hours ago: two units each, on a phone's line.
for (const [locale, agentSpan, silentSpan] of [
  ['en', '2\u{A0}d\u{A0}23\u{A0}h\u{A0}ago', '5\u{A0}d\u{A0}22\u{A0}h\u{A0}ago'],
  ['ru', '2\u{A0}дн.\u{A0}23\u{A0}ч\u{A0}назад', '5\u{A0}дн.\u{A0}22\u{A0}ч\u{A0}назад'],
] as const)
  for (const width of [320, 390])
    test(`a two-unit age stays on one line at ${width}px, in ${locale}`, async ({ page }) => {
      await openCard(page, { clock: '2026-08-16T07:30:00Z', locale, width })
      await showAgents(page)
      const agent = page.locator('.drawer .agents .agent').first()
      await expect(agent).toContainText(agentSpan)
      expect(await linesOf(agent, agentSpan)).toBe(1)

      await page.locator('.drawer .inspector-tabs').getByRole('tab').first().click()
      const row = page.locator('.step-holder').filter({ hasText: 'Long silence' })
      const card = await restOn(row, CRASHED)
      await card.locator('button.open-action').click()
      const panel = page.locator('.open-panel')
      await expect(panel).toContainText(silentSpan)
      expect(await linesOf(panel, silentSpan)).toBe(1)
    })

for (const [locale, look, first, second] of [
  ['en', 'See it in VS Code:', 'Open the project window in VS Code', 'Open the session in VS Code'],
  ['ru', 'Посмотреть в VS Code:', 'Открыть окно проекта в VS Code', 'Открыть сессию в VS Code'],
] as const)
  test(`each action of a running session's panel names where it leads, in ${locale}`, async ({
    page,
  }) => {
    await openCard(page, { locale })
    const row = page.locator('.step-holder').filter({ hasText: 'Terminal run' })
    const card = await restOn(row, IN_TERMINAL)
    await card.locator('button.open-action').click()
    const panel = page.locator('.open-panel')
    await expect(panel).toContainText(look)
    await expect(panel.getByRole('button')).toHaveText([first, second])
    await expect(page.getByRole('button', { name: first, exact: true })).toBeFocused()
  })

// Nothing on the card itself says it: the session's own card does, with its why beside it.
for (const [locale, said] of [
  ['en', 'VS Code is not installed'],
  ['ru', 'VS Code не установлен'],
] as const)
  for (const width of [1500, 390])
    test(`a session whose program is missing says so on its card, ${width}px in ${locale}`, async ({
      page,
    }) => {
      await openCard(page, { locale, missing: 'vscode', width })
      const card = await restOn(page.locator('.drawer .card-holder'), IN_VSCODE)
      const still = card.locator('.open-action-still')
      await expect(still).toHaveText(said)
      // Its glyph stands on the line of the last word, right after it.
      const place = await still.evaluate((node) => {
        const glyph = node.querySelector('.info-tip-trigger svg')?.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(node.firstChild ?? node)
        const last = [...range.getClientRects()].at(-1)
        if (!glyph || !last) return null
        return {
          gap: glyph.left - last.right,
          off: Math.abs(glyph.top + glyph.height / 2 - (last.top + last.height / 2)),
        }
      })
      expect(place?.off).toBeLessThanOrEqual(4)
      expect(place?.gap).toBeGreaterThanOrEqual(0)
      expect(place?.gap).toBeLessThanOrEqual(12)
      const ink = (part: string) =>
        card.locator(part).evaluate((node) => getComputedStyle(node).color)
      expect(await ink('.session-card-name')).not.toBe(await ink('.open-action-still'))
    })
