/** A parent's own turn while its agents keep the item moving. All messages are synthetic. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { workspaceConversation } from './conversationReading.ts'
import { focusStop } from './dialogFocus.ts'
import { frames, motionsEnded } from './frames.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import {
  heldSessions,
  IN_DESKTOP,
  IN_VSCODE,
  longTitle,
  openPlanFor,
  shortHolderCard,
  threeAgents,
} from './openSessionFixtures.ts'
import { cardOf, nameIn, openCard, restOn, tabTo } from './openSessionPage.ts'
import { blockedWorkItem, spaceScope, workItemRef } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { currentWorkspaceTab } from './workspacePage.ts'

const card = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const languages = [
  {
    locale: 'ru',
    overview: 'Обзор',
    panel: 'Беседа',
    feed: 'Сообщения',
    activity: 'Выполняет запрос',
    dependency: 'Ждёт ',
    tool: 'Читает файл',
    signal: 'последний сигнал 2\u{A0}мин\u{A0}назад · ',
    waiting: 'ждёт разрешения',
    done: 'Ход завершён',
    agentsWork: 'работают 3\u{A0}агента',
    agents: /Агент.*3/u,
  },
  {
    locale: 'en',
    overview: 'Overview',
    panel: 'Conversation',
    feed: 'Messages',
    activity: 'Working on the request',
    dependency: 'Waiting on ',
    tool: 'Reading a file',
    signal: 'last signal 2\u{A0}min\u{A0}ago · ',
    waiting: 'awaiting permission',
    done: 'Turn complete',
    agentsWork: '3 agents at work',
    agents: 'Agents 3',
  },
] as const

/** Who the steps of `heldCard` name, in their order: conversations, and a person as they signed. */
const STEP_HOLDERS = [
  longTitle.title ?? '',
  'the owner',
  'Terminal run',
  'Codex pass',
  'Lost work',
  'Night attempt',
  'Moved folder',
  'Long silence',
]
/** And the parents of `threeAgents`. */
const PARENTS = [longTitle.title ?? '', 'First draft', 'Lost work']

/**
 * The journal of a conversation. Beside the card it was opened from, the card keeps the focus and
 * Escape with it, so the conversation is closed from inside.
 */
const feedOf = (reader: Locator, name: string) => reader.getByRole('region', { name, exact: true })

async function wholeRing(drawer: Locator, target: Locator) {
  await expect(target).toBeFocused()
  await expect(target).toHaveCSS('outline-style', 'solid')
  await expect.poll(() => focusStop(drawer)).toMatchObject({ cut: 0 })
}

for (const words of languages) {
  test(`the session focus ring clears the tabs and foot in ${words.locale}`, async ({ page }) => {
    await openCard(page, { locale: words.locale, width: 682 })
    await page.setViewportSize({ width: 682, height: 390 })
    await transcriptFixture(page, true)
    const drawer = page.locator('.drawer')
    const tab = drawer.getByRole('tab', { name: words.agents })
    await tab.click()
    const panel = drawer.getByRole('tabpanel', { name: words.agents })
    const parents = panel.locator('.agent-group-head')
    const first = nameIn(parents.first())
    await expect(first).toBeVisible()
    await expect(drawer.locator('[data-drawer-tabs]')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    // Read to the foot. The strip stays in sight, the first link is now above it.
    const body = drawer.locator('[data-overlay-scroller]')
    await body.evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
    await expect(first).not.toBeInViewport()
    await expect(tab).toBeFocused()
    await page.keyboard.press('Tab')
    await wholeRing(drawer, first)
    // Into the name's card and back.
    await page.keyboard.press('Alt+ArrowDown')
    await expect(cardOf(page, IN_VSCODE).locator('.session-copy')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await wholeRing(drawer, first)
    await page.keyboard.press('Enter')
    await expect(workspaceConversation(page, words.panel)).toBeVisible()
    await page.keyboard.press('Escape')
    await wholeRing(drawer, first)
    const second = nameIn(parents.nth(1))
    await expect(second).not.toBeInViewport()
    await tabTo(page, second)
    await wholeRing(drawer, second)
  })

  for (const width of [320, 390, 720, 1280]) {
    test(`each parent and child goes by its own name, and opens, in ${words.locale} at ${width}`, async ({
      page,
    }, info) => {
      await openCard(page, { locale: words.locale, width })
      const calls = await transcriptFixture(page)
      const overview = page.getByRole('tabpanel', { name: words.overview, exact: true })
      // By their names alone: the ids of the conversations all start alike.
      await expect(overview.locator('.step-holder .session-link')).toHaveText(STEP_HOLDERS)
      await page.screenshot(shot(info, `steps-${words.locale}-${width}.png`))
      await page.getByRole('tab', { name: words.agents }).click()
      const panel = page.getByRole('tabpanel', { name: words.agents })
      const agents = threeAgents()
      const heads = panel.locator('.agent-group-head')
      const rows = panel.locator('.agent-name')
      await expect(heads.locator('.session-link')).toHaveText(PARENTS)
      await expect(rows.locator('.session-link')).toHaveText(agents.map(({ label }) => label))
      for (const text of [...(await heads.all()), ...(await rows.all())])
        expect(await text.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      await expect(panel.locator('.session-usage')).toHaveCount(0)
      await expect(panel.locator('.agent-columns')).toHaveCount(0)
      await page.screenshot(shot(info, `identities-${words.locale}-${width}.png`))
      const reader = workspaceConversation(page, words.panel)
      const caption = currentWorkspaceTab(page)
      for (const [i, id] of [IN_VSCODE, IN_DESKTOP].entries()) {
        const child = agents[i]
        for (const [link, agent, title, owner, message] of [
          [nameIn(heads.nth(i)), null, PARENTS[i], [], 'Fictional message 12'],
          [
            nameIn(rows.nth(i)),
            child.agent_id,
            child.label,
            [PARENTS[i]],
            'Fictional child response',
          ],
        ] as const) {
          const before = calls.length
          await link.click()
          // The name's card would own Escape while it shows.
          await page.mouse.move(0, 0)
          await expect(reader).toContainText(message)
          await expect(caption).toContainText(title)
          // An agent opened by itself stands under the name of the conversation it belongs to.
          await expect.soft(reader.locator('.transcript-owner')).toHaveText([...owner])
          // Each is copied by the id its own record goes by.
          await expect(reader.locator('.session-copy')).toHaveAttribute(
            'aria-description',
            agent ?? id,
          )
          const read = calls.slice(before).find((query) => !query.has('progress'))
          expect(read?.get('session_id')).toBe(id)
          expect(read?.get('agent_id')).toBe(agent)
          expect(read?.has('sessionLabel')).toBe(false)
          await expect(page.locator('.reference-preview')).toHaveCount(0)
          await feedOf(reader, words.feed).press('Escape')
          await expect(link).toBeFocused()
        }
      }
    })
  }
}

// A real call's name can be longer than a phone's holder row.
const LONG_TOOL = 'mcp__example-service__apply_changes_to_every_listed_record'

async function session(page: Page, locale: string, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await page.addInitScript((language) => localStorage.setItem('valkama-locale', language), locale)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await installBackend(page, {
    card: shortHolderCard,
    agents: threeAgents,
    openPlan: openPlanFor,
    sessionNames: heldSessions(),
  })
  const stream = await installLiveStreams(page)
  const since = new Date(Date.now() - 1000).toISOString()
  const entries = [
    { id: 'one', kind: 'user', text: 'Read the project guide.' },
    { id: 'two', kind: 'tool', name: 'Read', text: 'guide.md', at: since },
  ]
  await page.route('**/api/session-transcript?**', (route) => {
    const params = new URL(route.request().url()).searchParams
    const ours = params.get('session_id') === IN_VSCODE && !params.has('agent_id')
    if (params.get('progress') === 'signal') {
      const at = new Date(Date.now() - 125_000).toISOString()
      return route.fulfill({ json: { state: 'ready', at, tool: LONG_TOOL, silent: false } })
    }
    return route.fulfill({
      json: {
        state: ours ? 'ready' : 'unavailable',
        entries: ours && !params.has('after') ? entries : [],
        before: null,
        after: 'tail',
        live: true,
        skipped: 0,
      },
    })
  })
  await page.goto(card)
  const holder = page.locator('[data-fact="holder"]')
  await expect(holder).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await motionsEnded(holder)

  const row = liveRow(workItemRef.reference, {
    state: 'working',
    since,
    agents: 3,
    executor: liveSession(IN_VSCODE).executor,
  })
  const show = (turn: SessionTurn, { agents = 3 } = {}) =>
    stream.live({
      ...liveFrame([liveSpace('MAIN', [{ ...row, agents }])]),
      turns: { [IN_VSCODE]: turn },
    })
  /** The session leaves the live frame, and with it all that is known of what it does. */
  const leave = () => stream.live(liveFrame([liveSpace('MAIN', [])]))
  return { holder, leave, show, since }
}

const middle = (target: Locator) =>
  target.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return box.top + box.height / 2
  })

const motion = (target: Locator) =>
  target.evaluate((node) => node.getAnimations({ subtree: true }).length)

for (const words of languages)
  for (const width of [390, 720, 1280]) {
    const at = `${words.locale}-${width}`

    test(`session activity follows its own turn from the card to the conversation at ${at}`, async ({
      page,
    }, info) => {
      const { holder, leave, show, since } = await session(page, words.locale, width)
      const name = nameIn(holder)
      await expect(name).toHaveText('Review notes')
      const activity = holder.locator('[data-session-activity]')
      await expect(activity).toHaveCount(0)
      await show({ state: 'working', since })
      // Its sign stands before the name and says what it does; the words are on its card.
      await expect(activity).toHaveAccessibleName(words.activity)
      await expect(activity).toBeInViewport({ ratio: 1 })
      await expect(name).toBeInViewport({ ratio: 1 })
      expect(Math.abs((await middle(activity)) - (await middle(name)))).toBeLessThan(3)
      const blocker = page.locator('.drawer [data-hindrance="link"]')
      const reason = words.dependency + blockedWorkItem.reference
      await expect(blocker).toContainText(reason)
      await expect(blocker).toBeInViewport({ ratio: 1 })
      expect(await middle(blocker)).toBeLessThan(await middle(activity))
      await expect(blocker).not.toContainText(words.activity)
      const about = await restOn(holder, IN_VSCODE)
      await expect(about.locator('[data-session-activity]')).toHaveText(words.activity)
      const signal = about.locator('[data-session-signal]')
      await expect(signal).toHaveText(words.signal + LONG_TOOL)
      await expect(signal).toBeInViewport({ ratio: 1 })
      await page.screenshot(shot(info, `holder-${at}.png`))

      await name.click()
      // The dependency can slide under the pointer as the panes resize. Its preview
      // would own Escape. This case checks the conversation's own return to the holder.
      await page.mouse.move(0, 0)
      const reader = workspaceConversation(page, words.panel)
      const caption = currentWorkspaceTab(page)
      await expect(caption).toContainText('Review notes')
      const status = reader.locator('[data-session-activity]')
      await expect(status).toHaveText(words.tool)
      await motionsEnded(reader)
      await expect(status).toBeInViewport({ ratio: 1 })
      const text = status.getByText(words.tool, { exact: true })
      await expect.poll(() => motion(text)).toBe(1)
      const light = text.locator('[aria-hidden="true"]')
      const edge = () => light.evaluate((node) => getComputedStyle(node).clipPath)
      const start = await edge()
      await frames(text)
      await expect.poll(edge).not.toBe(start)
      await page.screenshot(shot(info, `activity-${at}.png`))

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect.poll(() => motion(status)).toBe(0)
      await expect(status).toHaveText(words.tool)
      await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'active' })
      await expect.poll(() => motion(text)).toBe(0)
      await expect(text).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)')
      await page.emulateMedia({ forcedColors: 'none' })
      await show({ state: 'waiting', since, wait_reason: 'permission' })
      await expect(status).toHaveText(words.waiting)
      await expect.poll(() => motion(status)).toBe(0)
      await expect(page.locator('.reference-preview')).toHaveCount(0)
      await feedOf(reader, words.feed).press('Escape')
      await expect(name).toBeFocused()
      await expect(activity).toHaveAccessibleName(words.waiting)
      await expect(blocker).toContainText(reason)
      await expect(blocker).not.toContainText(words.waiting)
      // Its own turn is over while its agents work on: the sign says that they do, as the panel.
      await show({ state: 'waiting', since })
      await expect(activity).toHaveAccessibleName(words.agentsWork)
      await expect.poll(() => motion(activity)).toBeGreaterThan(0)
      await show({ state: 'waiting', since }, { agents: 0 })
      await expect(activity).toHaveAccessibleName(words.done)
      await expect.poll(() => motion(activity)).toBe(0)
      await leave()
      await expect(activity).toHaveCount(0)

      await page.getByRole('tab', { name: words.agents }).click()
      await show({ state: 'working', since })
      const parent = nameIn(page.locator('.drawer .agent-group-head').first())
      await expect(parent).toHaveText('Review notes')
      await parent.click()
      await expect(status).toHaveText(words.tool)
    })
  }
