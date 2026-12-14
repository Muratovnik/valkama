import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { usageAnswer } from '../fixtures/usage.ts'
import { deferred } from '../fixtures/workItem.ts'
import {
  CARD,
  LEFT_OUT,
  narrowUsageRows,
  openAgents,
  serve,
  usageWithExcluded,
} from './agentsUsagePage.ts'
import { record } from './analyticsPage.ts'
import { openCard } from './openSessionPage.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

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
      return { header, height: box('.session-usage').height, agent, distance: agent - header }
    })
}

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
      const section = await openAgents(page)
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
    for (const [name, left] of [
      ['with background', LEFT_OUT],
      ['without background', { ...LEFT_OUT, background: 0 }],
    ] as const) {
      test(`at ${width}px the agents do not move when the session’s read answers, ${name} (${locale})`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height: 900 })
        await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const { item, session } = usageWithExcluded(left)
        await serve(page, item, session)
        const held = deferred<void>()
        await page.route('**/api/planning/session/usage?*', async (route) => {
          await held.promise
          await route.fulfill({ json: usageAnswer(session) })
        })
        await page.goto(CARD)
        const section = await openAgents(page)
        const usage = section.locator('.session-usage')
        const progress = usage.locator('.session-progress')
        let waiting
        try {
          await expect(usage).toHaveClass(/is-waiting/u)
          await expect(usage).toHaveAttribute('aria-busy', 'true')
          await expect(progress).toBeVisible()
          await expect(progress).toContainText(
            locale === 'ru' ? 'Загружаем расходы сессии' : 'Loading session usage',
          )
          expect(await narrowUsageRows(section)).toEqual([])
          await expect.poll(() => animations(progress)).toBeGreaterThan(0)
          waiting = await layout(section)
          await page.emulateMedia({ reducedMotion: 'reduce' })
          await expect.poll(() => animations(progress)).toBe(0)
          expect(await layout(section)).toEqual(waiting)
        } finally {
          held.resolve()
        }
        await expect(usage.locator('.session-usage-row')).toHaveCount(3)
        await expect(progress).toHaveCount(0)
        await expect(usage).not.toHaveAttribute('aria-busy', 'true')
        expect(await narrowUsageRows(section)).toEqual([])
        const answered = await layout(section)
        await record(info, `agents shift ${locale} ${width} ${name}`, { waiting, answered })
        expect(answered).toEqual(waiting)
      })
    }
  }
}
