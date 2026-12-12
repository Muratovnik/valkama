/** A section retains the scope for a reader arriving by heading, without a second visible label. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { openPanel, record, serve } from './analyticsPage.ts'
import { globalScope, projectId, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/** The page narrowed to the project the double holds, in its space. */
const projectScope = { ...spaceScope, project_ref: { project_id: projectId } }

/** An hour of one task on Tuesday under one model, in the project the double holds. */
const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 10, 10),
    group: {
      work_item: task(1, 'One'),
      model: value('model-a'),
      project: { id: projectId, unknown: false },
    },
    spend: { seconds: 3600, tokens: 1000, cost: 1 },
  },
]

const WORDS = {
  en: { project: 'project Example Project', space: 'space Main', all: 'all projects' },
  ru: { project: 'проект Example Project', space: 'пространство Main', all: 'все проекты' },
}

/** The sections the period's figures fill, by the address part that opens each. */
const SPENDING: Record<string, Record<string, string>> = {
  overview: {},
  tasks: { by: 'work_item' },
  models: { by: 'model' },
  tokens: { by: 'token_kind' },
}
const QUOTA = ['quota_five_hour', 'quota_week']

/** The scope's words in the section's heading row, where they stand and what they cover. */
async function measured(page: Page) {
  const head = page.locator('.analytics-panel .level-section > .level-head').first()
  await expect(head).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return head.evaluate((row) => {
    const scope = row.querySelector<HTMLElement>('[data-part="scope"]')
    const bar = document.querySelector('.analytics-bar')?.getBoundingClientRect()
    return {
      text: scope?.textContent?.trim() ?? null,
      clipped: scope && getComputedStyle(scope).clipPath === 'inset(50%)',
      inline: scope?.getBoundingClientRect().width,
      barHeight: Math.round(bar?.height ?? 0),
    }
  })
}

async function open(
  page: Page,
  scope: typeof globalScope | typeof spaceScope | typeof projectScope,
  state: Record<string, string>,
) {
  await openPanel(page, serializePlatformRoute({ module_id: 'analytics', scope, state }))
  return measured(page)
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`in ${locale} at ${width}px, each spending section retains its scope for a reader and the quota none`, async ({
      page,
    }, info) => {
      // This one scenario navigates through every section at three different scopes.
      test.setTimeout(90_000)
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await page.setViewportSize({ width, height: 900 })
      await serve(page, WORLD)
      const seen: Record<string, unknown> = {}
      const bars: number[] = []
      for (const [name, state] of Object.entries(SPENDING)) {
        const project = await open(page, projectScope, state)
        const space = await open(page, spaceScope, state)
        const all = await open(page, globalScope, state)
        seen[name] = { project, space, all }
        expect(project.text, `${name}: the project`).toBe(WORDS[locale].project)
        expect(space.text, `${name}: the space`).toBe(WORDS[locale].space)
        expect(all.text, `${name}: all projects`).toBe(WORDS[locale].all)
        for (const one of [project, space, all]) {
          expect(one.clipped).toBe(true)
          expect(one.inline).toBeLessThanOrEqual(1)
          expect(one.barHeight).toBeGreaterThan(0)
          bars.push(one.barHeight)
        }
      }
      for (const name of QUOTA) {
        const quota = await open(page, projectScope, { by: name })
        seen[name] = quota
        expect(quota.text, `${name}: no projects`).toBeNull()
        bars.push(quota.barHeight)
      }
      await record(info, `section scope ${locale} ${width}`, seen)
      expect(new Set(bars).size, 'the bar as high everywhere').toBe(1)
    })
