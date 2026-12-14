/** A task, two parent sessions and a child run have four distinct destinations. */
import assert from 'node:assert/strict'

import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { readAddress } from '@/shared/api/analyticsAddress.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { agentsUsageExample } from '../fixtures/agentsUsageExample.ts'
import { CARD, narrowUsageRows, openAgents, serve } from './agentsUsagePage.ts'
import { shot } from './boardPage.ts'
import { brokenWords } from './brokenWords.ts'
import { conversations } from './conversationReading.ts'
import { hint } from './hintFramesPage.ts'
import { IN_DESKTOP, IN_VSCODE, threeAgents } from './openSessionFixtures.ts'
import { openCard } from './openSessionPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { workItemRef } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

const counts = (writes: number, sessions: number) => ({
  writes,
  sessions,
  pairs: sessions,
  measured_pairs: sessions,
  partial_sessions: 0,
  tunnel_writes: 0,
  unconfirmed_writes: 0,
  without_usage: 0,
  first_at: '2026-08-13T08:01:00Z',
  last_at: '2026-08-13T08:01:08Z',
})

async function address(link: Locator) {
  const href = await link.getAttribute('href')
  if (!href) throw new Error('Missing report address')
  const route = parsePlatformRoute(href)
  expect(route.module_id).toBe('analytics')
  return readAddress(route.state)
}

async function read(
  page: Page,
  opener: Locator,
  session: string,
  agent: string | null,
  caption?: Locator,
) {
  const request = page.waitForRequest((call) => {
    const url = new URL(call.url())
    return url.pathname === '/api/session-transcript' && !url.searchParams.has('progress')
  })
  await opener.click()
  const sent = await request
  const query = new URL(sent.url()).searchParams
  expect(query.get('session_id')).toBe(session)
  expect(query.get('agent_id')).toBe(agent)
  expect(query.has('sessionLabel')).toBe(false)
  if (caption) await expect(caption).toContainText(`${session.slice(0, 8)}…${session.slice(-4)}`)
  const conversation = page.locator('.transcript-pages')
  await expect(conversation).toBeVisible()
  await expect(conversation).toContainText(
    agent ? 'Fictional child response' : 'Fictional message 12',
  )
  await page.keyboard.press('Escape')
  await expect(conversation).toHaveCount(0)
  await expect(opener).toBeVisible()
  await expect(opener).toBeFocused()
}

for (const words of conversations) {
  const width = words.locale === 'ru' ? 390 : 1280
  test(`one session label from holder to parent and child in ${words.locale}`, async ({ page }) => {
    await openCard(page, { locale: words.locale, width })
    await transcriptFixture(page, true)
    const first = '6f1c2a8e…0001'
    const caption = page
      .getByRole('dialog', { name: words.panel })
      .locator('.overlay-header-context')
    const holder = page.locator('.drawer .card-holder').getByRole('button', { name: words.read })
    await expect(holder).toHaveText(first)
    await expect(page.locator('.step-holder').first()).toContainText(first)
    await read(page, holder, IN_VSCODE, null, caption)
    await page.getByRole('tab', { name: words.agents }).click()
    const groups = page.locator('.drawer .agents .agent-group')
    for (const [index, session] of [IN_VSCODE, IN_DESKTOP].entries()) {
      const group = groups.nth(index)
      const opener = group.locator('button.agent-group-id')
      await expect(opener).toHaveText(index ? '6f1c2a8e…0002' : first)
      await read(page, opener, session, null, caption)
      await read(
        page,
        group.locator('.agent-name button'),
        session,
        threeAgents()[index].agent_id,
        caption,
      )
    }
  })
}

for (const locale of ['ru', 'en'] as const) {
  const ru = locale === 'ru'
  const label = ru ? 'Учтено' : 'Time counted'
  for (const width of [320, 390, 720, 1280]) {
    test(`one item and two session logs stay with their own rows in ${locale} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 920 })
      await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
      const { item, sessions } = agentsUsageExample({ twoSessions: true })
      item.mcp = counts(7, 2)
      const writes = [177, 31]
      for (const [index, session] of sessions.entries()) session.mcp = counts(writes[index], 1)
      // The named run has 8 h 20 min of work in an 8 h 40 min interval.
      await serve(page, item, sessions, '2026-08-13T16:40:00Z')
      await transcriptFixture(page)
      await page.goto(CARD)
      const taskTimeline = page.getByRole('link', {
        name: ru ? 'Шкала задачи' : 'Task timeline',
        exact: true,
      })
      await expect(taskTimeline).toBeVisible()
      const taskView = await address(taskTimeline)
      expect(taskView.timeline).toEqual({
        scope: 'item',
        references: [workItemRef.reference],
      })
      const section = await openAgents(page)
      const groups = section.locator('.agent-group')
      await expect(groups).toHaveCount(2)
      const task = section.locator(':scope > .mcp-usage-note')
      await expect(task).toContainText(ru ? 'По задаче' : 'This task')
      await expect(task).toContainText('7')
      const count = /\p{L}+\s+—\s+\d+\./gu
      expect(await brokenWords(page, '.mcp-usage-note', count)).toEqual([])
      const log = await address(task.getByRole('link'))
      expect(log.by).toBe('mcp_activity')
      expect(log.filters.work_item).toEqual([item.work_item_id])
      for (const [index, session] of sessions.entries()) {
        const group = groups.nth(index)
        const note = group.locator('.mcp-usage-note')
        await expect(note).toContainText(ru ? 'Вся сессия' : 'Whole session')
        await expect(note).toContainText(String(writes[index]))
        const short = session.session_id.slice(0, 13)
        await expect(group.locator('.agent-group-id')).toHaveText(short)
        const link = note.getByRole('link')
        await expect(link).toHaveAccessibleName(new RegExp(short, 'u'))
        const own = await address(link)
        expect(own.by).toBe('mcp_activity')
        expect(own.filters.executor).toEqual([session.session_id])
        expect(own.filters.work_item).toBeUndefined()
        const timeline = group.getByRole('link', {
          name: ru ? 'Шкала сессии' : 'Session timeline',
          exact: true,
        })
        await expect(timeline).toBeVisible()
        const sessionView = await address(timeline)
        expect(sessionView.timeline).toEqual({
          scope: 'session',
          references: [session.session_id],
        })
      }

      expect(await narrowUsageRows(section)).toEqual([])
      const positions = await groups.evaluateAll((elements) =>
        elements.map((group) => {
          const box = (selector: string) => {
            const element = group.querySelector(selector)
            if (!element) throw new Error(selector)
            return element.getBoundingClientRect()
          }
          return {
            start: box('.agent-group-id').left,
            beforeAgents: box('.agent-list').top - box('.mcp-usage-note').bottom,
            beforeTotals: box('.session-usage').top - box('.agent-group-head').bottom,
            bottom: box('.agent-list').bottom,
            top: box('.agent-group-head').top,
          }
        }),
      )
      expect(Math.abs(positions[0].start - positions[1].start)).toBeLessThan(1)
      const between = positions[1].top - positions[0].bottom
      for (const group of positions) {
        expect(group.beforeAgents).toBeGreaterThanOrEqual(8)
        expect(group.beforeTotals).toBeGreaterThanOrEqual(8)
        expect(between).toBeGreaterThan(group.beforeAgents)
      }
      const named = groups.first().locator('.agent').first()
      await expect(
        named.getByText(ru ? 'Тип: general-purpose' : 'Type: general-purpose', { exact: true }),
      ).toBeVisible()
      const moments = named.locator('.agent-times time')
      await expect(moments.first()).toHaveText(/13.*\d:\d{2}/u)
      await expect(moments.nth(1)).toHaveText(/^\d{1,2}:\d{2}(?:\s?[AP]M)?$/u)
      await expect(named.locator('.agent-times')).toContainText(
        ru
          ? 'С запуска прошло 8 ч 40 мин с учётом пауз'
          : '8 h 40 min from the start, including pauses',
      )
      await expect(named.locator('[data-fact="time"]')).toContainText(
        ru ? '8 ч 20 мин' : '8 h 20 min',
      )
      await expect(
        groups.first().getByText(label, { exact: true }).filter({ visible: true }).first(),
      ).toBeVisible()
      await expectNoSilentClipping(page, 'groups with a measured run and activity links')
      const first = groups.first()
      await first.evaluate((group) => group.scrollIntoView({ block: 'center' }))
      const trigger = first.locator('.agent-group-id')
      await trigger.hover()
      await expect(hint(page)).toContainText(sessions[0].session_id)
      const cover = await hint(page).boundingBox()
      const totals = await first.locator('.session-usage').boundingBox()
      assert.ok(cover && totals, 'Expected the hint and session figures')
      expect
        .soft(
          cover.y + cover.height <= totals.y ||
            cover.x + cover.width <= totals.x ||
            cover.x >= totals.x + totals.width,
          'the session action leaves the figures readable',
        )
        .toBe(true)
      await page.screenshot(shot(info, `agent-hint-${locale}-${width}.png`))
      await page.mouse.move(0, 0)
      await expect(hint(page)).toBeHidden()
      const spacing = await first.locator('.session-usage-row').evaluateAll((rows) => {
        const [whole, background] = rows
        const label = whole?.querySelector('.session-usage-label')
        const value = whole?.querySelector('[data-fact]')
        if (!whole || !background || !label || !value) throw new Error('Missing usage rows')
        return {
          between: background.getBoundingClientRect().top - whole.getBoundingClientRect().bottom,
          inside: value.getBoundingClientRect().top - label.getBoundingClientRect().bottom,
        }
      })
      expect.soft(spacing.between).toBeGreaterThanOrEqual(width <= 390 ? 12 : 8)
      expect.soft(width > 390 || spacing.inside >= 4).toBe(true)
      expect.soft(spacing.inside).toBeLessThan(spacing.between)
      await page.screenshot(shot(info, `agent-links-${locale}-${width}.png`))
      for (const [index, session] of sessions.entries()) {
        await read(
          page,
          groups.nth(index).locator('button.agent-group-id'),
          session.session_id,
          null,
        )
      }
      await read(
        page,
        named.locator('.agent-name button'),
        sessions[0].session_id,
        'agent00000000000',
      )
    })
  }
}
