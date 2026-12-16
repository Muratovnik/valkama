/** The page header owns the visible scope. A section adds no duplicate stop, even for long names. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { openPanel, record, serve } from './analyticsPage.ts'
import { projectId, shellSpaceFor, spaceRef, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

const SHORT = 'Main'
const LONG =
  'Warehouse Movement Monitoring, Mission Planning, Ground Station Work, Flight Software Review, Payload Scheduling, Launch Window Analysis, Orbit Determination and Spare Parts Logistics for Fleets'

const ABOUT = { en: 'About this section', ru: 'Об этом разделе' }
const SPACE_WORD = { en: 'space', ru: 'пространство' }

/** An hour of one task on Wednesday under one model, in the project the double holds. */
const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 11, 9),
    group: {
      work_item: task(2, 'Two'),
      model: value('model-b'),
      project: { id: projectId, unknown: false },
    },
    spend: { seconds: 3600, tokens: 2000, cost: 2 },
  },
]

/** The models' section, whose heading row ends in a choice after the scope's words. */
async function openModels(page: Page, locale: 'en' | 'ru', name: string) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await serve(page, WORLD, false, { contextSpaces: [{ ...shellSpaceFor(spaceRef), name }] })
  await openPanel(
    page,
    serializePlatformRoute({ module_id: 'analytics', scope: spaceScope, state: { by: 'model' } }),
  )
  const head = page.locator('.analytics-panel [data-level="section"] > [data-level-head]').first()
  const parts = {
    head,
    words: head.locator('[data-part="scope"]'),
    about: head.getByRole('button', { name: ABOUT[locale], exact: true }),
    choice: head.locator('[data-level-actions]'),
  }
  await check(parts.words).toHaveText(`${SPACE_WORD[locale]} ${name}`)
  await check(parts.choice).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return parts
}

/** Whether focus stands inside `locator`'s element. */
const focusIn = (locator: Locator) =>
  locator.evaluate((element) => element.contains(document.activeElement))

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024, 390, 320])
    test(`in ${locale} at ${width}px, Tab reaches the choice directly from section help`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const seen = []
      for (const name of [SHORT, LONG]) {
        const { head, about, choice, words } = await openModels(page, locale, name)
        const heard = await head.ariaSnapshot()
        expect(heard).toContain(name)
        await about.focus()
        await page.keyboard.press('Tab')
        await check.poll(() => focusIn(choice)).toBe(true)
        await page.keyboard.press('Shift+Tab')
        await check(about).toBeFocused()
        expect(await words.getAttribute('tabindex')).toBeNull()
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
        ).toBe(false)
        seen.push(heard)
      }
      await record(info, `scope reach ${locale} ${width}`, seen)
    })
