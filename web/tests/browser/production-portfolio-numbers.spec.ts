/**
 * The board counts of each space's card at «All spaces» in the real app, from 320 to
 * 1920px, in English and in Russian. The oracle is the
 * portfolio's contract in DESIGN.md («Work», the context bar's «All spaces») and the
 * directory's in the connection contract («A space's card in the portfolio»): each card shows
 * the cards in triage, the tasks ready and in progress, under the rows that ask for the owner,
 * which a card shows only while they are not zero;
 * a space without numbers marks missing states «—» and says why; no word of a number is cut and nothing
 * runs past the page's width. The rows the cards stand in at 1440 and 1024px are the ones they
 * stood in before the cards were held to a phone's frame. Each run prints what it measured and
 * keeps a picture.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { record, shortfalls } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import {
  dataScopeId,
  globalScope,
  planningReadyFor,
  projectId,
  shellSpaceFor,
  spaceRef,
} from './planningFixtures.ts'
import { test } from './test.ts'

const SIZES = [
  { lang: 'en', width: 1920, height: 1080, rows: 1 },
  { lang: 'en', width: 768, height: 1024, rows: 3 },
  { lang: 'en', width: 1440, height: 900, rows: 1 },
  { lang: 'en', width: 1280, height: 800, rows: 1 },
  { lang: 'en', width: 1024, height: 768, rows: 2 },
  { lang: 'en', width: 390, height: 844, rows: 3 },
  { lang: 'en', width: 320, height: 640, rows: 3 },
  { lang: 'ru', width: 1440, height: 900, rows: 1 },
  { lang: 'ru', width: 1920, height: 1080, rows: 1 },
  { lang: 'ru', width: 768, height: 1024, rows: 3 },
  { lang: 'ru', width: 1280, height: 800, rows: 1 },
  { lang: 'ru', width: 1024, height: 768, rows: 2 },
  { lang: 'ru', width: 390, height: 844, rows: 3 },
  { lang: 'ru', width: 320, height: 640, rows: 3 },
] as const

const WORDS = {
  en: {
    labels: ['Triage', 'Ready', 'In progress'],
    asking: ['Awaiting answer', 'Review', 'Blocked'],
    changed: /^Changed /u,
    own: 'Own cards: 412',
    board: 'Work by state',
    guide: 'Space contents',
    detail: 'Triage includes tasks, goals and stages; the other states count tasks only.',
    oldStore: 'No data: an earlier build wrote this space’s store.',
    unreadable: 'The space could not be read.',
  },
  ru: {
    labels: ['Не разобрано', 'Готово к работе', 'В работе'],
    asking: ['Ждут ответа', 'Проверка', 'Заблокировано'],
    changed: /^Изменено /u,
    own: 'Своих карточек: 412',
    board: 'Работа по состояниям',
    guide: 'Состав пространства',
    detail: 'В «Не разобрано» входят задачи, цели и этапы, в остальных состояниях — только задачи.',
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
  changed_at: numbers ? '2026-01-05T12:00:00Z' : null,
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
  space(
    'MAIN',
    `${PREFIX}Восток`,
    { triage: 283, ready: 293, active: 4, review: 3, blocked: 30, waiting_owner: 12 },
    null,
  ),
  space('OLD', `${PREFIX}Запад`, null, 'old_store'),
  space('FAR', 'FAR', null, 'unreadable'),
]

for (const size of SIZES) {
  const words = WORDS[size.lang]
  const tag = `${size.lang} ${size.width}`

  test.describe(`«All spaces», ${size.lang} at ${size.width}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('each space separates its own total from board state counts', async ({ page }, info) => {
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
      const first = cards.first()
      const filters = first.getByRole('group', { name: words.board })
      await expect(filters).toBeVisible()
      const guide = first.getByRole('button', { name: words.guide })
      await expect(first.getByText(words.own, { exact: true })).toBeHidden()
      await guide.press('Enter')
      await expect(first.getByText(words.detail)).toBeVisible()
      await expect(first.getByText(words.own, { exact: true })).toBeVisible()
      await guide.press('Space')
      await expect(first.getByText(words.detail)).toBeHidden()
      await expect(guide).toBeFocused()

      await page.evaluate(() => document.fonts.ready)
      const titleBox = await first
        .getByText(SPACES[0]?.title ?? 'Missing title', { exact: true })
        .boundingBox()
      const label = filters.getByText(words.labels[0] ?? 'Missing state', { exact: true })
      const start = await label.boundingBox()
      await label.hover()
      expect(start?.x).toBe(titleBox?.x)
      const hovered = await label.boundingBox()
      expect(hovered?.x).toBe(start?.x)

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
        [...words.asking, ...words.labels].map((label, index) => [
          label,
          ['12', '3', '30', '283', '293', '4'][index],
        ]),
      )
      expect(await read(1)).toEqual(words.labels.map((label) => [label, '—']))
      expect(await read(2)).toEqual(words.labels.map((label) => [label, '—']))
      const geometry = await cards.evaluateAll((all) =>
        all.map((card) => {
          const box = card.getBoundingClientRect()
          return {
            top: Math.round(box.top),
            height: Math.round(box.height),
            // The three rows every card has, level whatever stands over them.
            offsets: Array.from(card.querySelectorAll('[data-part="figure"]'), (figure) =>
              Math.round(figure.getBoundingClientRect().top - box.top),
            ).slice(-3),
          }
        }),
      )
      expect(geometry).toHaveLength(3)
      expect(geometry[0]?.offsets).toHaveLength(3)
      // Cards side by side are one shape. A row where nothing asks holds no room for what the
      // first one's card asks: the height of the fullest of all left empty lines in every card.
      for (const card of geometry.slice(1)) {
        const leader = geometry.find(({ top }) => top === card.top)
        expect(card).toEqual(leader)
      }
      const quiet = geometry.filter(({ top }) => top !== geometry[0]?.top)
      expect(quiet).toHaveLength(size.rows - 1)
      for (const card of quiet) expect(card.height).toBeLessThan(geometry[0]?.height ?? 0)
      await expect(cards.nth(0).locator('[data-part="absent"]')).toHaveCount(0)
      await expect(first.locator('[data-part="changed"]')).toHaveText(words.changed)
      await expect(cards.locator('[data-part="changed"]')).toHaveCount(1)
      await expect(cards.nth(1).locator('[data-part="absent"]')).toHaveText(words.oldStore)
      await expect(cards.nth(2).locator('[data-part="absent"]')).toHaveText(words.unreadable)

      // No word of a number is cut, and nothing runs past the page's width.
      const parts = await shortfalls(
        page,
        '[data-scroll-owner="planning-portfolio"] article [data-number] [data-part]',
      )
      expect(parts).toHaveLength(24)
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

for (const count of [6, 15, 19]) {
  test(`all ${count} projects remain reachable without moving the next space`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await installBackend(page)
    const projects = Array.from({ length: count }, (_, index) => ({
      project_id: `example-${index}`,
      display_name: `Example project with a long descriptive name ${index + 1}`,
    }))
    const full = {
      ...space(
        'MAIN',
        'Main',
        { triage: 0, ready: 0, active: 0, review: 0, blocked: 0, waiting_owner: 0 },
        null,
      ),
      projects,
    }
    await page.route('**/api/platform/planning?*', (route) =>
      route.fulfill({
        json: {
          interface_version: 'valkama-planning',
          scope: globalScope,
          state: {
            interface_version: 'valkama-ui-state',
            status: 'ready',
            payload: { spaces: [full, SPACES[1]], planning_spaces: [] },
          },
        },
      }),
    )
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
    const name = `Projects in MAIN (${count})`
    const trigger = page.getByRole('button', { name })
    const next = page.getByRole('button', { name: 'Open space OLD' })
    await expect(next).toBeVisible()
    await trigger.focus()
    const before = await next.boundingBox()
    await trigger.press('Enter')
    const dialog = page.getByRole('dialog', { name })
    await expect(dialog.getByRole('listitem')).toHaveCount(count)
    const last = dialog.getByText(`Example project with a long descriptive name ${count}`, {
      exact: true,
    })
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    expect(await next.boundingBox()).toEqual(before)
    await trigger.click()
    await dialog.getByRole('button', { name: 'Close project list' }).click()
    await expect(dialog).toHaveCount(0)
  })
}

test('select a project from a long list and return to the overview', async ({ page }) => {
  const local = shellSpaceFor(spaceRef)
  const projects = [
    ...Array.from({ length: 5 }, (_, i) => ({
      project_id: `item-${i}`,
      display_name: `Sample ${i}`,
    })),
    ...local.projects,
  ]
  await installBackend(page, { contextSpaces: [{ ...local, projects }] })
  await page.route('**/api/platform/planning?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('directory_only') !== 'true')
      return route.fallback()
    const directory = planningReadyFor()
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: {
            spaces: directory.spaces.map((space) => ({ ...space, projects })),
            planning_spaces: [],
          },
        },
      },
    })
  })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  const list = page.getByRole('button', { name: 'Projects in MAIN (6)' })
  await list.press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Example Project' }).press('Enter')
  // The board says the project it is narrowed to, and one press gives the whole space back.
  const chip = page.getByRole('button', {
    name: 'Show the whole space, not only the project Example Project',
  })
  await expect(chip).toHaveText('Project: Example Project')
  await expect(page).toHaveURL(
    serializePlatformRoute({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: spaceRef, project_ref: { project_id: projectId } },
    }),
  )
  await page.goBack()
  await expect(list).toBeVisible()
})
