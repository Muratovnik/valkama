import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { SessionUsage } from '@/shared/api/planningUsageApi.ts'

import { usageAnswer } from '../fixtures/usage.ts'
import { deferred } from '../fixtures/workItem.ts'
import {
  CARD,
  LEFT_OUT,
  narrowUsageRows,
  openCardAnalytics,
  serve,
  usageWithExcluded,
} from './agentsUsagePage.ts'
import { record } from './analyticsPage.ts'
import { openCard } from './openSessionPage.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

// On a short section the head cannot scroll all the way out. Read the actual ink:
// a trimmed label can draw its letters past the edge of its own layout box.
async function headAtEdge(page: Page) {
  const body = page.locator('[data-overlay-scroller]:has([data-drawer-head])')
  return body.evaluate((node) => {
    const head = node.querySelector('[data-drawer-head]')
    if (!head) throw new Error('Missing card head')
    const y = node.getBoundingClientRect().top + node.clientTop
    const text = document.createTreeWalker(head, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    const cut: string[] = []
    let lines = 0
    for (let word = text.nextNode(); word; word = text.nextNode()) {
      const label = word.textContent?.trim()
      if (!label) continue
      range.selectNodeContents(word)
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue
        lines++
        if (rect.top < y && rect.bottom > y) cut.push(label)
      }
    }
    const tabs = node.querySelector('[data-drawer-tabs]')
    if (!tabs) throw new Error('Missing card tabs')
    return {
      lines,
      cut,
      room: node.getBoundingClientRect().bottom - tabs.getBoundingClientRect().bottom,
      height: node.clientHeight,
    }
  })
}

/** Scroll anchoring can keep a single name still by moving everything above it. Measure both. */
function layout(section: Locator) {
  return section
    .locator('.agent-group')
    .first()
    .evaluate(async (group) => {
      await document.fonts.ready
      const box = (selector: string) => {
        const row = group.querySelector(selector)
        if (!row) throw new Error(`Missing ${selector}`)
        return row.getBoundingClientRect()
      }
      const header = box('.agent-group-head').top
      const agent = box('.agent').top
      return { header, agent, distance: agent - header }
    })
}

/** The same session with every line of its work on an item. */
const boundWhole = (session: SessionUsage): SessionUsage => ({
  ...session,
  by_item: session.by_item.filter((line) => line.work_item_id !== null),
})

const asRead = (session: SessionUsage): SessionUsage => session

/** What the read answers of the session: each of its rows is there whether it holds any or none. */
const SESSIONS = [
  { name: 'with background', left: LEFT_OUT, read: asRead, widths: null },
  { name: 'without background', left: { ...LEFT_OUT, background: 0 }, read: asRead, widths: null },
  // The row says «none» in the place of its figures: one narrow form and one wide are enough.
  {
    name: 'without work on no item',
    left: LEFT_OUT,
    read: boundWhole,
    widths: new Set([390, 1280]),
  },
]

function animations(progress: Locator) {
  return progress.evaluate(
    (element) =>
      element
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getTiming().iterations === Infinity).length,
  )
}

function previewLayout(agent: Locator) {
  return agent.evaluate(async (row) => {
    await document.fonts.ready
    const box = (selector: string) => {
      const element = row.querySelector(selector)
      if (!element) throw new Error(`Missing ${selector}`)
      return element.getBoundingClientRect()
    }
    return {
      name: box('.agent-name').top,
      preview: box('.agent-progress').height,
      time: box('.agent-times').top,
    }
  })
}

for (const locale of ['en', 'ru'] as const) {
  for (const width of [320, 390, 682, 1280]) {
    test(`at ${width}px the first tool keeps the agent name and time in place (${locale})`, async ({
      page,
    }) => {
      await openCard(page, { locale, width })
      await page.setViewportSize({ width, height: 390 })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await transcriptFixture(page, true)
      const held = deferred<void>()
      await page.route(
        (url) => url.pathname === '/api/session-transcript' && url.searchParams.has('progress'),
        async (route) => {
          await held.promise
          await route.fallback()
        },
      )
      const section = await openCardAnalytics(page)
      const agent = section.getByRole('listitem').filter({ hasText: 'Agent number 1' })
      const progress = agent.locator('.agent-progress')
      let waiting
      try {
        await progress.evaluate((element) => element.scrollIntoView({ block: 'center' }))
        await expect(progress).toBeInViewport()
        await expect(progress).toHaveAttribute('aria-busy', 'true')
        await expect(progress).toHaveText(locale === 'ru' ? 'Загрузка' : 'Loading')
        await expect.poll(() => animations(progress)).toBeGreaterThan(0)
        waiting = await previewLayout(agent)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect.poll(() => animations(progress)).toBe(0)
        expect(await previewLayout(agent)).toEqual(waiting)
      } finally {
        held.resolve()
      }
      await expect(progress).toContainText('Inspect — Check the menu labels')
      await expect(progress).not.toHaveAttribute('aria-busy', 'true')
      expect(await previewLayout(agent)).toEqual(waiting)
    })
  }

  for (const width of [320, 390, 559, 560, 620, 760, 1024, 1280]) {
    for (const { name, left, read } of SESSIONS.filter(
      ({ widths }) => !widths || widths.has(width),
    )) {
      test(`at ${width}px the agents do not move when the session’s read answers, ${name} (${locale})`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height: 900 })
        await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const { item, session: whole } = usageWithExcluded(left)
        const session = read(whole)
        await serve(page, item, session)
        const held = deferred<void>()
        await page.route('**/api/planning/session/usage?*', async (route) => {
          await held.promise
          await route.fulfill({ json: usageAnswer(session) })
        })
        await page.goto(CARD)
        const section = await openCardAnalytics(page)
        const usage = section.locator('.session-usage')
        const progress = usage.locator('.session-progress')
        let waiting
        try {
          await expect(usage).toHaveClass(/is-waiting/u)
          await expect(usage).toHaveAttribute('aria-busy', 'true')
          await expect(progress).toBeVisible()
          await expect(progress).toContainText(locale === 'ru' ? 'Загрузка' : 'Loading')
          expect(await narrowUsageRows(section)).toEqual([])
          await expect.poll(() => animations(progress)).toBeGreaterThan(0)
          waiting = await layout(section)
          const head = await headAtEdge(page)
          expect(head.lines).toBeGreaterThan(0)
          expect(head.room).toBeGreaterThanOrEqual(head.height / 2)
          expect(head.cut).toEqual([])
          await page.emulateMedia({ reducedMotion: 'reduce' })
          await expect.poll(() => animations(progress)).toBe(0)
          expect(await layout(section)).toEqual(waiting)
        } finally {
          held.resolve()
        }
        await expect(usage.locator('.session-usage-row')).toHaveCount(3)
        await expect(usage.locator('[data-fact="loose"]')).toHaveCount(read === boundWhole ? 1 : 0)
        await expect(progress).toHaveCount(0)
        await expect(usage).not.toHaveAttribute('aria-busy', 'true')
        expect(await narrowUsageRows(section)).toEqual([])
        const answered = await layout(section)
        const head = await headAtEdge(page)
        expect(head.lines).toBeGreaterThan(0)
        expect(head.cut).toEqual([])
        await record(info, `agents shift ${locale} ${width} ${name}`, { waiting, answered })
        expect(answered).toEqual(waiting)
      })
    }
  }
}
