/**
 * The four numbers of each space's card at «All spaces» in the real app, at 1440, 1280 and
 * 1024px and at a phone's 390 and 320px, in English and in Russian. The oracle is the
 * portfolio's contract in DESIGN.md («Work», the context bar's «All spaces») and the
 * directory's in the connection contract («A space's card in the portfolio»): each card shows
 * the cards in triage, the tasks ready and in progress and the questions waiting for the owner;
 * a space without numbers marks missing states «—» and says why; no word of a number is cut and nothing
 * runs past the page's width. The rows the cards stand in at 1440 and 1024px are the ones they
 * stood in before the cards were held to a phone's frame. Each run prints what it measured and
 * keeps a picture.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { record, shortfalls } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { dataScopeId, globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

const SIZES = [
  { lang: 'en', width: 1440, height: 900, rows: 1 },
  { lang: 'en', width: 1280, height: 800, rows: 1 },
  { lang: 'en', width: 1024, height: 768, rows: 2 },
  { lang: 'en', width: 390, height: 844, rows: 3 },
  { lang: 'en', width: 320, height: 640, rows: 3 },
  { lang: 'ru', width: 1440, height: 900, rows: 1 },
  { lang: 'ru', width: 1280, height: 800, rows: 1 },
  { lang: 'ru', width: 1024, height: 768, rows: 2 },
  { lang: 'ru', width: 390, height: 844, rows: 3 },
  { lang: 'ru', width: 320, height: 640, rows: 3 },
] as const

const WORDS = {
  en: {
    labels: ['Triage', 'Ready', 'In progress'],
    waiting: 'Waiting for your answer: 12',
    oldStore: 'No data: an earlier build wrote this space’s store.',
    unreadable: 'The space could not be read.',
  },
  ru: {
    labels: ['Не разобрано', 'Готово к работе', 'В работе'],
    waiting: 'Ждут вашего ответа: 12',
    oldStore: 'Нет данных: хранилище пространства записано прежней сборкой.',
    unreadable: 'Пространство не прочитано.',
  },
} as const

/** A space of the directory, as the server lists it. */
const space = (
  key: string,
  title: string,
  numbers: Record<string, number> | null,
  absent: string | null,
) => ({
  space_ref: { data_scope_id: dataScopeId, space_key: key },
  title,
  work_item_count: absent === 'unreadable' ? null : 412,
  numbers,
  numbers_absent: absent,
  default_project: null,
  projects: [
    {
      project_id: 'alpha',
      display_name: 'VeryLongProjectNameWithoutSpacesForCheckingTheRightEdgeOfEachCard',
    },
  ],
})

const PREFIX = 'ПроектированиеРаспределённыхИнформационныхСистемДляУправленияДокументами'
const SPACES = [
  space('MAIN', `${PREFIX}Восток`, { triage: 41, ready: 20, active: 5, waiting_owner: 12 }, null),
  space('OLD', `${PREFIX}Запад`, null, 'old_store'),
  space('FAR', 'FAR', null, 'unreadable'),
]

for (const size of SIZES) {
  const words = WORDS[size.lang]
  const tag = `${size.lang} ${size.width}`

  test.describe(`«All spaces», ${size.lang} at ${size.width}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('each space separates pending questions from its state counts', async ({ page }, info) => {
      await installBackend(page)
      // Routed after the backend's own, so this answers the directory.
      await page.route('**/api/platform/planning?*', (route) => {
        const query = new URL(route.request().url()).searchParams
        if (query.get('directory_only') !== 'true') return route.fallback()
        return route.fulfill({
          json: {
            interface_version: 'valkama-planning',
            scope: globalScope,
            state: {
              interface_version: 'valkama-ui-state',
              status: 'ready',
              payload: { spaces: SPACES, planning_spaces: [] },
            },
          },
        })
      })
      await page.setViewportSize({ width: size.width, height: size.height })
      await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
      const cards = page.locator('[data-scroll-owner="planning-portfolio"]').getByRole('article')
      await expect(cards).toHaveCount(3)

      await page.evaluate(() => document.fonts.ready)
      for (const { title } of SPACES.slice(0, 2)) {
        const card = page.getByRole('article').filter({ hasText: title })
        const name = card.getByText(title, { exact: true })
        await expect(name).toBeVisible()
        const bounds = await card.evaluate((element) => element.getBoundingClientRect().right)
        const fits = await name.evaluate((element, right) => {
          const range = document.createRange()
          range.selectNodeContents(element)
          const letters = range.getBoundingClientRect()
          const box = element.getBoundingClientRect()
          return (
            letters.right <= box.right + 1 &&
            letters.bottom <= box.bottom + 1 &&
            letters.right <= right
          )
        }, bounds)
        expect(fits, title).toBe(true)
      }
      const read = (index: number) =>
        cards
          .nth(index)
          .locator('[data-number]')
          .evaluateAll((numbers) =>
            numbers.map((one) => [
              one.querySelector<HTMLElement>('[data-part="label"]')?.textContent.trim(),
              one.querySelector<HTMLElement>('[data-part="figure"]')?.textContent.trim(),
            ]),
          )
      expect(await read(0)).toEqual(
        words.labels.map((label, index) => [label, ['41', '20', '5'][index]]),
      )
      expect(await read(1)).toEqual(words.labels.map((label) => [label, '—']))
      expect(await read(2)).toEqual(words.labels.map((label) => [label, '—']))
      const tops = await cards
        .first()
        .locator('[data-part="figure"]')
        .evaluateAll((figures) => figures.map((figure) => figure.getBoundingClientRect().top))
      expect(tops).toHaveLength(3)
      expect(tops[0]).toBe(tops[1])
      expect(tops[1]).toBe(tops[2])
      await expect(cards.nth(0).locator('[data-part="waiting"]')).toHaveText(words.waiting)
      await expect(cards.nth(1).locator('[data-part="waiting"]')).toHaveCount(0)
      await expect(cards.nth(0).locator('[data-part="absent"]')).toHaveCount(0)
      await expect(cards.nth(1).locator('[data-part="absent"]')).toHaveText(words.oldStore)
      await expect(cards.nth(2).locator('[data-part="absent"]')).toHaveText(words.unreadable)

      // No word of a number is cut, and nothing runs past the page's width.
      const parts = await shortfalls(
        page,
        '[data-scroll-owner="planning-portfolio"] article [data-number] [data-part]',
      )
      expect(parts).toHaveLength(18)
      expect(parts.filter((part) => part.short > 0.5)).toEqual([])
      const sideways = await page.evaluate(() => {
        const frame = document.querySelector('[data-scroll-owner="planning-portfolio"]')
        return {
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          frame: frame ? frame.scrollWidth - frame.clientWidth : Number.NaN,
        }
      })
      expect(sideways.page, JSON.stringify(sideways)).toBeLessThanOrEqual(0)
      expect(sideways.frame, JSON.stringify(sideways)).toBeLessThanOrEqual(0)

      // Each card's «Open space» stands on its foot, so the cards of one row, whose words
      // differ in length, hold theirs on one line: after their own words they stood 78px apart.
      const feet = await cards.evaluateAll((all) =>
        all.map((card) => {
          const box = card.getBoundingClientRect()
          const button = card.querySelector('[data-part="open-space"]')?.getBoundingClientRect()
          return {
            left: box.left,
            width: box.width,
            row: Math.round(box.top),
            top: button?.top ?? Number.NaN,
            below: button ? box.bottom - button.bottom : Number.NaN,
          }
        }),
      )
      const rows = new Map<number, typeof feet>()
      for (const foot of feet) rows.set(foot.row, [...(rows.get(foot.row) ?? []), foot])
      for (const row of rows.values()) {
        const tops = row.map((foot) => foot.top)
        expect(Math.max(...tops) - Math.min(...tops), JSON.stringify(feet)).toBeLessThanOrEqual(0.5)
      }
      const below = feet.map((foot) => foot.below)
      expect(Math.max(...below) - Math.min(...below), JSON.stringify(feet)).toBeLessThanOrEqual(0.5)
      // Three cards stand in one row at 1440 and 1280px, two over one at 1024px, one to a row on
      // a phone: at 320px a card never narrower than 280px stood in a frame of 256 and scrolled
      // it 44px sideways.
      expect(rows.size, JSON.stringify(feet)).toBe(size.rows)
      await page.screenshot({
        path: info.outputPath(`portfolio-${tag}.png`),
        animations: 'disabled',
        fullPage: true,
      })
      await record(info, `portfolio ${tag}`, { parts, sideways, feet })
    })
  })
}
