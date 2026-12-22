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
  IN_DESKTOP,
  IN_VSCODE,
  openPlanFor,
  shortHolderCard,
  threeAgents,
} from './openSessionFixtures.ts'
import { openCard } from './openSessionPage.ts'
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
    read: 'Читать переписку, ',
    copy: 'Скопировать ID сессии',
    overview: 'Обзор',
    panel: 'Переписка сессии',
    activity: 'Выполняет запрос',
    dependency: 'Ждёт ',
    tool: 'Читает файл',
    signal: 'последний сигнал 2\u{A0}мин\u{A0}назад · ',
    waiting: 'ждёт разрешения',
    done: 'Ход завершён',
    agents: /Агент.*3/u,
  },
  {
    locale: 'en',
    read: 'Read transcript for ',
    copy: 'Copy session ID',
    overview: 'Overview',
    panel: 'Session transcript',
    activity: 'Working on the request',
    dependency: 'Waiting on ',
    tool: 'Reading a file',
    signal: 'last signal 2\u{A0}min\u{A0}ago · ',
    waiting: 'awaiting permission',
    done: 'Turn complete',
    agents: 'Agents 3',
  },
] as const

async function wholeRing(drawer: Locator, target: Locator) {
  await expect(target).toBeFocused()
  await expect(target).toHaveCSS('outline-style', 'solid')
  await expect.poll(() => focusStop(drawer)).toMatchObject({ cut: 0 })
}

async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((node) => node === document.activeElement)) return
  }
  throw new Error('Second session not reached from the first')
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
    const link = (id: string) => panel.getByRole('button', { name: words.read + id, exact: true })
    const first = link(IN_VSCODE)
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
    await page.keyboard.press('Tab')
    await wholeRing(drawer, panel.getByRole('button', { name: words.copy }).first())
    await page.keyboard.press('Shift+Tab')
    await wholeRing(drawer, first)
    await page.keyboard.press('Enter')
    await expect(workspaceConversation(page, words.panel)).toBeVisible()
    await page.keyboard.press('Escape')
    await wholeRing(drawer, first)
    const second = link(IN_DESKTOP)
    await expect(second).not.toBeInViewport()
    await tabTo(page, second)
    await wholeRing(drawer, second)
  })

  for (const width of [320, 390, 720, 1280]) {
    test(`identical starts still identify each parent and child in ${words.locale} at ${width}`, async ({
      page,
    }, info) => {
      await openCard(page, { locale: words.locale, width })
      const calls = await transcriptFixture(page)
      const overview = page.getByRole('tabpanel', { name: words.overview, exact: true })
      const copies = overview.getByRole('button', { name: words.copy, exact: true })
      await expect(copies).toHaveCount(7)
      for (const [index, end] of [1, 3, 6, 4, 5, 7, 8].entries()) {
        const label = `6f1c2a8e…000${end}`
        const action = overview.getByRole('button', {
          name: new RegExp(`^${words.read}.*${label}$`, 'u'),
        })
        await expect(action.locator('.holder-id')).toHaveText(label)
        await expect(copies.nth(index)).toHaveAccessibleDescription(
          `6f1c2a8e-0000-4000-8000-00000000000${end}`,
        )
      }
      await page.screenshot(shot(info, `steps-${words.locale}-${width}.png`))
      await page.getByRole('tab', { name: words.agents }).click()
      const panel = page.getByRole('tabpanel', { name: words.agents })
      const agents = threeAgents()
      const parents = ['6f1c2a8e…0001', '6f1c2a8e…0002', '6f1c2a8e…0004']
      const children = ['agent…0001', 'agent…0002', 'agent…0003']
      for (const [i, agent] of agents.entries()) {
        const session = agent.executor.session
        const parent = panel.getByRole('button', { name: words.read + session, exact: true })
        await expect(parent).toHaveText(parents[i])
        const child = panel.getByRole('button', {
          name: words.read + [agent.label, children[i], parents[i]].join(', '),
          exact: true,
        })
        await expect(child).toBeVisible()
        for (const text of [
          parent.getByText(parents[i], { exact: true }),
          panel.getByText(children[i], { exact: true }),
        ]) {
          await expect(text).toBeVisible()
          const fits = await text.evaluate((node) => {
            const range = document.createRange()
            range.selectNodeContents(node)
            const box = range.getBoundingClientRect()
            const line = box.top + box.height / 2
            const runs = [...range.getClientRects()]
            return (
              box.left >= 0 &&
              box.right <= innerWidth &&
              runs.length > 0 &&
              runs.every((run) => run.top < line && run.bottom > line)
            )
          })
          expect(fits).toBe(true)
        }
      }
      await expect(panel.locator('.session-usage')).toHaveCount(0)
      await expect(panel.locator('.agent-columns')).toHaveCount(0)
      await page.screenshot(shot(info, `identities-${words.locale}-${width}.png`))
      const reader = workspaceConversation(page, words.panel)
      const caption = currentWorkspaceTab(page)
      for (const [i, id] of [IN_VSCODE, IN_DESKTOP].entries()) {
        const child = agents[i]
        const parentLink = panel.getByRole('button', { name: words.read + id, exact: true })
        const childLink = panel.getByRole('button', {
          name: words.read + [child.label, children[i], parents[i]].join(', '),
          exact: true,
        })
        for (const [link, agent, title, path, message] of [
          [parentLink, null, parents[i], [], 'Fictional message 12'],
          [childLink, child.agent_id, child.label, [child.label], 'Fictional child response'],
        ] as const) {
          const before = calls.length
          await link.click()
          await expect(reader).toContainText(message)
          await expect(caption).toContainText(title)
          await expect(reader.locator('.transcript-path [aria-current="page"]')).toHaveText([
            ...path,
          ])
          const detail = ['claude', id, agent].filter(Boolean).join(' · ')
          const copy = reader.locator('.session-copy')
          await expect(copy).toHaveAttribute('aria-description', detail)
          // When the tooltip is open its description also includes the action.
          await expect(copy).toHaveAccessibleDescription(
            new RegExp(`^(?:${words.copy} )?${detail}$`),
          )
          const read = calls.slice(before).find((query) => !query.has('progress'))
          expect(read?.get('session_id')).toBe(id)
          expect(read?.get('agent_id')).toBe(agent)
          expect(read?.has('sessionLabel')).toBe(false)
          await page.keyboard.press('Escape')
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
  await installBackend(page, { card: shortHolderCard, agents: threeAgents, openPlan: openPlanFor })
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
  const frame = liveFrame([liveSpace('MAIN', [row])])
  const show = (turn?: SessionTurn) =>
    stream.live(turn ? { ...frame, turns: { [IN_VSCODE]: turn } } : frame)
  return { holder, show, since }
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
      const { holder, show, since } = await session(page, words.locale, width)
      const id = holder.getByRole('button', {
        name: `${words.read}claude, 6f1c2a8e…0001`,
        exact: true,
      })
      await expect(id.locator('.open-action-name')).toHaveText('claude')
      await expect(id.locator('.holder-id')).toHaveText('6f1c2a8e…0001')
      await expect(holder.getByRole('img', { name: 'Claude Code' })).toBeVisible()
      const activity = holder.locator('[data-session-activity]')
      await expect(activity).toHaveCount(0)
      await expect(holder.locator('[data-session-signal]')).toHaveCount(0)
      await show({ state: 'working', since })
      await expect(activity).toHaveText(words.activity)
      await expect(activity).toBeInViewport({ ratio: 1 })
      await expect(id).toBeInViewport({ ratio: 1 })
      const signal = holder.locator('[data-session-signal]')
      await expect(signal).toHaveText(words.signal + LONG_TOOL)
      await expect(signal).toBeInViewport({ ratio: 1 })
      const blocker = page.locator('.drawer [data-hindrance="link"]')
      const reason = words.dependency + blockedWorkItem.reference
      await expect(blocker).toContainText(reason)
      await expect(blocker).toBeInViewport({ ratio: 1 })
      expect(await middle(blocker)).toBeLessThan(await middle(activity))
      await expect(blocker).not.toContainText(words.activity)
      // Even at the narrowest width, the long step holder's glyph stays on the name's line.
      const long = /a-coordinator-with-a-name-long-enough-to-run-out-of-a-phone/u
      const mark = page
        .getByRole('button', { name: long })
        .getByRole('img', { name: 'Claude Code' })
      const actor = page.getByText(long)
      await expect(mark).toHaveCount(1)
      await expect(actor).toHaveCount(1)
      expect(Math.abs((await middle(mark)) - (await middle(actor)))).toBeLessThan(3)
      await page.screenshot(shot(info, `holder-${at}.png`))

      await id.click()
      // The dependency can slide under the pointer as the panes resize. Its preview
      // would own Escape. This case checks the conversation's own return to the holder.
      await page.mouse.move(0, 0)
      const reader = workspaceConversation(page, words.panel)
      const caption = currentWorkspaceTab(page)
      await expect(caption).toContainText('6f1c2a8e…0001')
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
      await page.keyboard.press('Escape')
      await expect(id).toBeFocused()
      await expect(activity).toHaveText(words.waiting)
      await expect(signal).toHaveCount(0)
      await expect(blocker).toContainText(reason)
      await expect(blocker).not.toContainText(words.waiting)
      await show({ state: 'waiting', since })
      await expect(activity).toHaveText(words.done)
      await expect.poll(() => motion(activity)).toBe(0)
      await show()
      await expect(activity).toHaveCount(0)

      await page.getByRole('tab', { name: words.agents }).click()
      await show({ state: 'working', since })
      const parent = page.getByRole('button', { name: `${words.read}${IN_VSCODE}`, exact: true })
      await expect(parent).toHaveText('6f1c2a8e…0001')
      await parent.click()
      await expect(status).toHaveText(words.tool)
    })
  }
