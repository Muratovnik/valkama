/**
 * The triage reminder in «Needs my answer», at the widths its layout changes at and at
 * a phone's in both languages: one per space the read says is due, under «Findings»,
 * each whole inside the section and starting at the left edge of the questions' list, with how many of the
 * stack's cards wait unmarked and how long the oldest has waited. The whole line is one link, which
 * over «All spaces» opens the board of the line's own space filtered by «Awaiting triage»: the cards the line counts, and no other.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestList } from '../support/inputRequests.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { boardSpace } from './boardFixtures.ts'
import { addressState, expectFilters, openPanel, serveSpace, shownTiles } from './filterPage.ts'
import { firstOnShow, inboxTab, requestsRow, requestsSection } from './inboxPage.ts'
import { globalScope, spaceRef, spaceScope } from './planningFixtures.ts'
import { installQuestions } from './questionBackend.ts'
import { WORDS as ANSWERS } from './questionGroupsPage.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

const NOW = Date.parse('2026-11-19T12:00:00Z')
const NBSP = '\u{A0}'
const ALPHA_REF = { data_scope_id: '123e4567-e89b-42d3-a456-426614174001', space_key: 'ALPHA' }
const DUE = [
  {
    space_ref: spaceRef,
    space: { key: 'MAIN', name: 'Main' },
    count: 120,
    oldest_at: '2026-11-16T08:00:00Z',
  },
  {
    space_ref: ALPHA_REF,
    space: { key: 'ALPHA', name: 'Alpha' },
    count: 1,
    oldest_at: '2026-11-19T09:55:00Z',
  },
]
const WORDS = {
  en: [
    `120 awaiting triage, the oldest for 3${NBSP}d${NBSP}4${NBSP}h`,
    `1 awaiting triage for 2${NBSP}h${NBSP}5${NBSP}min`,
  ],
  ru: [
    `Находок: 120, старшая ждёт 3${NBSP}дн.${NBSP}4${NBSP}ч`,
    `1 находка ждёт разбора 2${NBSP}ч${NBSP}5${NBSP}мин`,
  ],
} as const
/** What the condition the line opens the board with is called. */
const AWAITING = { en: 'Awaiting triage', ru: 'Ждёт разбора' } as const
const CASES = [
  { width: 1280, locale: 'en' },
  { width: 620, locale: 'en' },
  { width: 720, locale: 'ru' },
  { width: 390, locale: 'en' },
  { width: 390, locale: 'ru' },
] as const

/** Where an element stands on the screen; it must be there. */
async function box(locator: Locator) {
  const found = await locator.boundingBox()
  if (!found) throw new Error('Not on screen')
  return found
}

/** The read of everything waiting carries these lines; every other read is the backend's. */
async function serveLines(page: Page, entries: Parameters<typeof requestList>[0], due: typeof DUE) {
  await page.route('**/api/modules/planning/requests?**', (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('scope_kind') !== 'global' || url.searchParams.get('offset'))
      return route.fallback()
    return route.fulfill({
      json: {
        ...requestList(entries),
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
        triage_due: due,
      },
    })
  })
}

for (const { width, locale } of CASES) {
  test(`at ${width}px in ${locale} a due space's line stands in its own tab, whole in the section`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    const entries = [ofPurpose(null), ofPurpose('triage')]
    const { section } = await openKinds(page, entries, width, {
      prepare: async () => {
        await page.clock.setSystemTime(NOW)
        await serveLines(page, entries, DUE)
      },
    })
    const records = section.locator('[data-request-waiting]')
    await expect(records).toHaveCount(2)
    const questions = inboxTab(section, 'answer')
    const first = await box(records.first())
    const sheet = await box(section.locator('.request-index-sheet').first())
    // The first question stands right under the row of tabs.
    const bar = await box(section.getByRole('tablist'))
    expect(first.y - bar.y - bar.height).toBeGreaterThanOrEqual(8)
    expect(first.y - bar.y - bar.height).toBeLessThanOrEqual(20)
    const column = await box(section)
    const findings = inboxTab(section, 'findings')
    const tab = await box(findings)
    const panel = await box(
      section.getByRole('tabpanel').filter({ has: page.locator('[data-request-waiting]') }),
    )
    expect(tab.y + tab.height).toBeLessThanOrEqual(panel.y)
    const lines = section.locator('[data-triage-due]')
    await expect(lines.first()).toBeHidden()
    await findings.click()
    await expect(findings).toHaveAttribute('aria-selected', 'true')
    await expect(records.first()).toBeHidden()
    await expect(lines.locator('[data-triage-due-words]')).toHaveText([...WORDS[locale]])
    await expect(lines.locator('.request-due-space')).toHaveText(['Main', 'Alpha'])
    await expect(lines).toHaveCount(2)
    for (const line of await lines.all()) {
      const { x, y, width: wide, height } = await box(line)
      expect(Math.abs(x - sheet.x), 'the line starts at the list’s edge').toBeLessThanOrEqual(1)
      expect(x).toBeGreaterThanOrEqual(column.x - 0.5)
      expect(x + wide).toBeLessThanOrEqual(column.x + column.width + 0.5)
      expect(y).toBeGreaterThanOrEqual(column.y)
      expect(y + height).toBeLessThanOrEqual(column.y + column.height + 0.5)
      expect(await line.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      )
      // A press anywhere along it goes there.
      const link = await box(line.getByRole('link'))
      expect(Math.abs(link.width - wide)).toBeLessThanOrEqual(1)
      expect(Math.abs(link.height - height)).toBeLessThanOrEqual(1)
      await expect(line.getByRole('button')).toHaveCount(0)
    }
    await section.screenshot({ path: testInfo.outputPath(`triage-due-${width}-${locale}.png`) })
    await questions.click()
    await expect(records.first()).toBeVisible()
    await firstOnShow(section)
    // When returning to the list, keyboard focus must expose
    // the whole action, including when a sticky question title has several lines.
    const { approve, later, drop } = ANSWERS[locale]
    for (const name of [approve(3), later, drop]) {
      const answer = section.getByRole('button', { name, exact: true })
      await answer.focus()
      await expect(answer).toBeFocused()
      await expect(answer).toBeInViewport({ ratio: 1 })
      await expect
        .poll(() =>
          answer.evaluate((button) => {
            const rect = button.getBoundingClientRect()
            return [rect.top + 2, rect.bottom - 2].every((y) =>
              button.contains(document.elementFromPoint(rect.x + rect.width / 2, y)),
            )
          }),
        )
        .toBe(true)
    }
    await section.screenshot({ path: testInfo.outputPath(`triage-actions-${width}-${locale}.png`) })
  })
}

/**
 * The board's space: of its work in triage, MAIN-402 and MAIN-403 wait in the stack with no
 * review's mark, MAIN-404 waits with one, and the goal MAIN-410 stands outside the stack.
 */
const stacked = () =>
  boardSpace().map((item) => {
    if (item.reference === 'MAIN-404')
      return { ...item, triage_stack: { seen_at: '2026-11-18T10:00:00Z', seen_by: 'worker-a' } }
    if (item.reference === 'MAIN-402' || item.reference === 'MAIN-403')
      return { ...item, triage_stack: { seen_at: null, seen_by: null } }
    return item
  })

test('a filtered report offers the whole stack and opens exactly those cards', async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await serveSpace(page, stacked())
  await page.route('**/api/planning/volumes?*', (route) =>
    route.fulfill({
      json: volumesAnswer({
        categories: { triage: 1 },
        waiting: 1,
        goals: [],
        filter: { kinds: ['bug'], labels: ['ui'] },
      }),
    }),
  )
  const entry = ofPurpose(null)
  await page.route('**/api/modules/planning/requests?*', (route) =>
    route.fulfill({
      json: {
        ...requestList([entry]),
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
        triage_due: [{ ...DUE[0], count: 2 }],
      },
    }),
  )
  await page.goto(
    serializePlatformRoute({
      module_id: 'volumes',
      scope: spaceScope,
      state: { kind: 'bug', label: 'ui' },
    }),
  )
  await page.locator('[data-number="waiting"]').click()
  const section = requestsSection(page)
  const chip = section.locator('[data-part="scope"]')
  await expect(chip).toHaveText('Main · Дефект · ui')
  await inboxTab(section, 'news').click()
  await expect(chip).toHaveText('Main · Дефект · ui')
  await expect(inboxTab(section, 'findings')).toHaveText('Разобрать 2')
  await inboxTab(section, 'findings').click()
  await expect(section).toContainText(
    'Находки всего пространства: фильтры по проекту, виду и меткам здесь не действуют.',
  )
  await section.screenshot({ path: info.outputPath('findings-from-filtered-volumes-390.png') })
  await section.getByRole('link', { name: /^Main\s*Находок: 2/u }).click()
  await expect.poll(() => addressState(page)).toEqual({ triage: true })
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
})

for (const { width, locale } of [
  { width: 1280, locale: 'en' },
  { width: 390, locale: 'en' },
  { width: 390, locale: 'ru' },
] as const) {
  test(`at ${width}px in ${locale} a press on the line over «All spaces» opens its space filtered by its cards`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await page.setViewportSize({ width, height: 900 })
    await page.clock.install()
    await installBackend(page)
    await serveSpace(page, stacked())
    const entries = [ofPurpose(null)]
    await installQuestions(page, entries)
    await page.clock.setSystemTime(NOW)
    // MAIN's line counts its two unmarked cards; it stands after ALPHA's, so the press is not
    // simply the first line's.
    const line = { ...DUE[0], count: 2 }
    await serveLines(page, entries, [DUE[1], line])
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
    await requestsRow(page).click()
    const section = requestsSection(page)
    await inboxTab(section, 'findings').click()
    const main = section.locator('[data-triage-due="MAIN"]')
    await expect(main.locator('.request-due-space')).toHaveText('Main')
    await section.screenshot({ path: testInfo.outputPath(`triage-show-${width}-${locale}.png`) })

    await main.getByRole('link').click()
    await expect(section).toHaveCount(0)
    await expect.poll(() => addressState(page)).toEqual({ triage: true })
    const url = new URL(page.url())
    expect(parsePlatformRoute(`${url.pathname}${url.search}`).scope).toEqual({
      kind: 'space',
      space_ref: spaceRef,
    })
    await expectFilters(page, 1)
    // The board shows the cards the line counts, as many as it says, and no other.
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
    expect(line.count).toBe(2)
    await page.screenshot({ path: testInfo.outputPath(`triage-board-${width}-${locale}.png`) })
    const panel = await openPanel(page)
    await expect(panel.getByRole('button', { pressed: true })).toHaveText([AWAITING[locale]])
  })
}
