/**
 * The triage reminder in «Needs my answer», at the widths its window changes at and at a
 * phone's in both languages: one per space the read says is due, under «Findings»,
 * each whole inside the window and starting at the questions' left edge, with how many of the
 * stack's cards wait unmarked and how long the oldest has waited. Its «Show findings», pressed
 * over «All spaces», closes the window and opens the board of the line's own space filtered by
 * «Awaiting triage»: the cards the line counts, and no other.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestList } from '../support/inputRequests.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { boardSpace } from './boardFixtures.ts'
import { addressState, chips, serveSpace, shownTiles } from './filterPage.ts'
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
    `Main · 120 awaiting triage, the oldest for 3${NBSP}d${NBSP}4${NBSP}h`,
    `Alpha · 1 awaiting triage for 2${NBSP}h${NBSP}5${NBSP}min`,
  ],
  ru: [
    `Main · ждут разбора 120, старшая${NBSP}— 3${NBSP}дн.${NBSP}4${NBSP}ч`,
    `Alpha · 1 карточка ждёт разбора 2${NBSP}ч${NBSP}5${NBSP}мин`,
  ],
} as const
/** What the line's action and the condition it opens the board with are called. */
const QUESTIONS = { en: 'Questions', ru: 'Вопросы' } as const
const KINDS = { en: 'Kinds of question', ru: 'Виды вопросов' } as const
const FINDINGS = { en: /^Findings \(/u, ru: /^Находки \(/u } as const
const SHOW = { en: 'Show findings', ru: 'Показать находки' } as const
const AWAITING = { en: 'Awaiting triage', ru: 'Ждёт разбора' } as const
/** Where the line's action stands: beside its words, or, at a phone's width, under them. */
const CASES = [
  { width: 1280, locale: 'en', under: false },
  { width: 620, locale: 'en', under: false },
  { width: 720, locale: 'ru', under: false },
  { width: 390, locale: 'en', under: true },
  { width: 390, locale: 'ru', under: true },
] as const

/** Where an element stands on the screen; it must be there. */
async function box(locator: Locator) {
  const found = await locator.boundingBox()
  if (!found) throw new Error('Not on screen')
  return found
}

/** Where an element's text stands: the box of its text alone, without the element's padding. */
function textEdge(locator: Locator) {
  return locator.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const { left, top, bottom } = range.getBoundingClientRect()
    return { left, top, bottom }
  })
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

for (const { width, locale, under } of CASES) {
  test(`at ${width}px in ${locale} a due space's line stands in its own tab, whole in the window`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    const entries = [ofPurpose(null), ofPurpose('triage')]
    const { dialog } = await openKinds(page, entries, width, {
      prepare: async () => {
        await page.clock.setSystemTime(NOW)
        await serveLines(page, entries, DUE)
      },
    })
    const records = dialog.locator('[data-request-waiting]')
    await expect(records).toHaveCount(2)
    await expect(dialog).toHaveCSS('transform', 'none')
    const questions = dialog.getByRole('tab', {
      name: QUESTIONS[locale],
      exact: true,
    })
    const first = await box(records.first())
    const toolbar = await box(dialog.locator('.request-toolbar'))
    const filters = await box(
      dialog.getByRole('tablist', {
        name: KINDS[locale],
      }),
    )
    const gaps = [filters.y - toolbar.y - toolbar.height, first.y - filters.y - filters.height]
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(8)
      expect(gap).toBeLessThanOrEqual(20)
    }
    expect(Math.max(...gaps) - Math.min(...gaps), `gaps: ${gaps.join(', ')}`).toBeLessThanOrEqual(4)
    const column = await box(dialog)
    const findings = dialog.getByRole('tab', { name: FINDINGS[locale] })
    const tab = await box(findings)
    const panel = await box(dialog.getByRole('tabpanel', { name: QUESTIONS[locale], exact: true }))
    expect(tab.y + tab.height).toBeLessThanOrEqual(panel.y)
    const lines = dialog.locator('[data-triage-due]')
    await expect(lines.first()).toBeHidden()
    await findings.click()
    await expect(findings).toHaveAttribute('aria-selected', 'true')
    await expect(records.first()).toBeHidden()
    await expect(lines.locator('[data-triage-due-words]')).toHaveText([...WORDS[locale]])
    await expect(lines.getByRole('button')).toHaveText([SHOW[locale], SHOW[locale]])
    await expect(lines).toHaveCount(2)
    for (const line of await lines.all()) {
      const { x, y, width: wide, height } = await box(line)
      expect(Math.abs(x - first.x), 'the line starts at the questions’ edge').toBeLessThanOrEqual(1)
      expect(x).toBeGreaterThanOrEqual(column.x - 0.5)
      expect(x + wide).toBeLessThanOrEqual(column.x + column.width + 0.5)
      expect(y).toBeGreaterThanOrEqual(column.y)
      expect(y + height).toBeLessThanOrEqual(column.y + column.height + 0.5)
      expect(await line.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      )
      // The action stands beside the words, or under them with its words starting on theirs.
      const [words, show] = await Promise.all([
        textEdge(line.locator('[data-triage-due-words]')),
        textEdge(line.getByRole('button')),
      ])
      expect(show.top >= words.bottom, 'the action stands under the words').toBe(under)
      expect(Math.abs(show.left - words.left) <= 1, 'the action starts on the words').toBe(under)
    }
    await dialog.screenshot({ path: testInfo.outputPath(`triage-due-${width}-${locale}.png`) })
    await questions.click()
    await expect(records.first()).toBeVisible()
    // When returning to the list, keyboard focus must expose
    // the whole action, including when a sticky question title has several lines.
    const { approve, later, drop } = ANSWERS[locale]
    for (const name of [approve(3), later, drop]) {
      const answer = dialog.getByRole('button', { name, exact: true })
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
    await dialog.screenshot({ path: testInfo.outputPath(`triage-actions-${width}-${locale}.png`) })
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
  const dialog = page.getByRole('dialog', { name: 'Ждут моего ответа', exact: true })
  const chip = dialog.locator('[data-part="scope"]')
  await expect(chip).toHaveText('Main · Дефект · ui')
  await dialog.getByRole('tab', { name: /^Итоги ходов/u }).click()
  await expect(chip).toHaveText('Main · Дефект · ui')
  await expect(dialog).toContainText('Итоги ходов из основного хранилища.')
  await dialog.getByRole('tab', { name: 'Находки (2)' }).click()
  await expect(chip).toHaveText('Main')
  await expect(dialog).toContainText('Находки во всём пространстве Main.')
  await expect(dialog).not.toContainText('только на задачах вида')
  await dialog.screenshot({ path: info.outputPath('findings-from-filtered-volumes-390.png') })
  await dialog.getByRole('button', { name: /Показать находки пространства Main/u }).click()
  await expect.poll(() => addressState(page)).toEqual({ triage: true })
  await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
})

for (const { width, locale } of [
  { width: 1280, locale: 'en' },
  { width: 390, locale: 'en' },
  { width: 390, locale: 'ru' },
] as const) {
  test(`at ${width}px in ${locale} «Show findings» over «All spaces» opens the line's space filtered by its cards`, async ({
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
    await page.getByRole('button', { name: /^(?:Needs my answer|Ждут моего ответа)/u }).click()
    const dialog = page.getByRole('dialog', { name: /^(?:Needs my answer|Ждут моего ответа)$/u })
    await dialog.getByRole('tab', { name: FINDINGS[locale] }).click()
    const main = dialog.locator('[data-triage-due="MAIN"]')
    await expect(main.getByRole('button')).toHaveText(SHOW[locale])
    await dialog.screenshot({ path: testInfo.outputPath(`triage-show-${width}-${locale}.png`) })

    await main.getByRole('button', { name: SHOW[locale] }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => addressState(page)).toEqual({ triage: true })
    const url = new URL(page.url())
    expect(parsePlatformRoute(`${url.pathname}${url.search}`).scope).toEqual({
      kind: 'space',
      space_ref: spaceRef,
    })
    await expect(chips(page)).toHaveText([AWAITING[locale]])
    // The board shows the cards the line counts, as many as it says, and no other.
    await expect.poll(() => shownTiles(page)).toEqual(['MAIN-402', 'MAIN-403'])
    expect(line.count).toBe(2)
    await page.screenshot({ path: testInfo.outputPath(`triage-board-${width}-${locale}.png`) })
  })
}
