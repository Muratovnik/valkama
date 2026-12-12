/** Long names in the page header and accessible scope must leave section controls and data in place. */
import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { PAUSES, pausesAnswer } from '../fixtures/pauses.ts'
import { openPanel, record, serve } from './analyticsPage.ts'
import { projectId, shellSpaceFor, spaceRef, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/** How far two edges may stand apart and still be one place: the layout's rounding. */
const NEAR = 0.5

const SHORT = 'Main'
/** 85 characters, as long as the name that moved the pauses' choice. */
const LONG = 'Rover telemetry, mission planning and ground station integration for an example fleet'

const SPACE_WORD = { en: 'space', ru: 'пространство' }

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

/** The sections the scope's words stand in, by the address part that opens each. */
const SECTIONS: Record<string, { choice: boolean; by?: string }> = {
  overview: { choice: false },
  tokens: { by: 'token_kind', choice: false },
  pauses: { by: 'pauses', choice: true },
  ...Object.fromEntries(
    [
      'seat',
      'account',
      'project',
      'work_item',
      'executor',
      'role',
      'launch_class',
      'model',
      'effort',
      'environment',
    ].map((by) => [by, { by, choice: true }]),
  ),
}

/** The context bar's spaces, the one the page reads named `name` at the time of each read. */
async function serveSpace(page: Page, locale: 'en' | 'ru') {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  const named = { ...shellSpaceFor(spaceRef), name: SHORT }
  await serve(page, WORLD, false, { contextSpaces: [named] })
  await page.route('**/api/analytics/pauses?*', (route) =>
    route.fulfill({ json: pausesAnswer(PAUSES) }),
  )
  return named
}

/** The section's heading row and what stands under it, from the section's top edge. */
async function measured(page: Page, section: string) {
  const level = page.locator('.analytics-panel [data-level="section"]').first()
  const head = level.locator(':scope > [data-level-head]')
  await expect(head.locator('[data-part="scope"]')).toBeVisible()
  await expect(level.locator(':scope > [data-level-body]')).toBeVisible()
  if (section === 'pauses') await expect(level.locator('[data-environment]').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return level.evaluate((root) => {
    const top = root.getBoundingClientRect().top
    const left = root.getBoundingClientRect().left
    const at = (element: Element | Range | null | undefined) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        top: box.top - top,
        left: box.left - left,
        right: box.right - left,
        bottom: box.bottom - top,
      }
    }
    const row = root.querySelector(':scope > [data-level-head]')
    const scope = row?.querySelector<HTMLElement>('[data-part="scope"]')
    const actions = row?.querySelector(':scope > [data-level-actions]')
    return {
      text: scope?.textContent.trim() ?? null,
      clipped: scope && getComputedStyle(scope).clipPath === 'inset(50%)',
      words: at(scope),
      row: at(row),
      choice: at(actions),
      body: at(root.querySelector(':scope > [data-level-body]')),
      first: at(root.querySelector('[data-environment]')),
      sideways: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
}

type Measured = Awaited<ReturnType<typeof measured>>

/** The sections a run keeps a picture of with the long name: the reported one and a dimension's. */
const PICTURED = new Set(['pauses', 'model'])

/** A picture of the page for the run's report, of the sections pictured. */
async function picture(page: Page, info: TestInfo, section: string, name: string) {
  if (PICTURED.has(section))
    await page.screenshot({ path: info.outputPath(`${section}-${name}.png`) })
}

async function open(page: Page, named: { name: string }, name: string, section: string) {
  named.name = name
  const by = SECTIONS[section]?.by
  await openPanel(
    page,
    serializePlatformRoute({ module_id: 'analytics', scope: spaceScope, state: by ? { by } : {} }),
  )
  return measured(page, section)
}

function holdsTogether(name: string, long: Measured) {
  expect.soft(long.clipped, name).toBe(true)
  expect.soft(long.words?.right, name).toBeLessThanOrEqual((long.words?.left ?? 0) + 1)
  expect.soft(long.sideways, name).toBe(false)
}

/** The choice, what the section holds and the pauses' first environment, where the short name leaves them. */
function standStill(name: string, short: Measured, long: Measured) {
  for (const part of ['row', 'choice', 'body', 'first'] as const) {
    const before = short[part]
    const after = long[part]
    expect.soft(after === null, `${name}: the ${part} with either name`).toBe(before === null)
    if (!before || !after) continue
    expect.soft(Math.abs(after.top - before.top), `${name}: the ${part} as high`).toBeLessThan(NEAR)
    expect
      .soft(Math.abs(after.left - before.left), `${name}: the ${part} as far along`)
      .toBeLessThan(NEAR)
  }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`in ${locale} at ${width}px, a long scope name moves nothing under it`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const named = await serveSpace(page, locale)
      // Each of the 13 sections has two independent page loads. Give the sequence
      // room to finish under load while retaining each locator's own short timeout.
      test.setTimeout(90_000)
      const seen: Record<string, { long: Measured; short: Measured }> = {}
      for (const [section, { choice }] of Object.entries(SECTIONS)) {
        const short = await open(page, named, SHORT, section)
        const long = await open(page, named, LONG, section)
        await picture(page, info, section, 'long')
        seen[section] = { short, long }
        expect
          .soft(short.text, `${section}: the short words`)
          .toBe(`${SPACE_WORD[locale]} ${SHORT}`)
        expect.soft(long.text, `${section}: the long words`).toBe(`${SPACE_WORD[locale]} ${LONG}`)
        holdsTogether(section, short)
        expect.soft(Boolean(short.choice), `${section}: a choice in its heading row`).toBe(choice)
        standStill(section, short, long)
        holdsTogether(section, long)
      }
      expect(Object.keys(seen)).toHaveLength(Object.keys(SECTIONS).length)
      await record(info, `scope room ${locale} ${width}`, seen)
    })

for (const locale of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test(`in ${locale} at ${width}px, a long scope name breaks nothing`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const named = await serveSpace(page, locale)
      const seen: Record<string, Measured> = {}
      for (const section of ['pauses', 'model', 'launch_class']) {
        const long = await open(page, named, LONG, section)
        await picture(page, info, section, 'long')
        seen[section] = long
        expect.soft(long.text, `${section}: the long words`).toBe(`${SPACE_WORD[locale]} ${LONG}`)
        holdsTogether(section, long)
      }
      await record(info, `scope room ${locale} ${width}`, seen)
    })
