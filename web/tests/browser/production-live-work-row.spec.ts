/**
 * The one template of the live list's rows, measured on the built app: every text of the rail
 * starts at one x, whatever a row is of; the line under a title never wraps and loses its parts
 * whole, the state last; the row's actions come up over that line without moving a word, and
 * stand beside it where nothing can hover; and at 1440×900 the queue and the folded spaces are
 * read together.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { NAV_WIDTH_STORAGE_KEY } from '@/shared/lib/shellLayout.ts'

import { liveRow as frameRow, liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { settled } from './documentBeside.ts'
import { installLiveStreams, liveRow } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const NOW = '2026-02-01T10:42:00Z'
const id = (tail: number) => `00000000-0000-4000-8000-00000000${String(tail).padStart(4, '0')}`
const since = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString()

/** The words of each state that asks the most room, and the other project's folder. */
const WORDS = {
  'ru-RU': {
    idle: 'нет признаков работы',
    quota: 'ждёт продолжения после лимита',
    unknown: 'ждёт вас · причина неизвестна',
  },
  'en-US': {
    idle: 'no activity seen',
    quota: 'awaiting quota confirmation',
    unknown: 'needs input · reason unknown',
  },
} as const

/** How many of the two longest states the rail's first width cuts. */
const LONG_AT_FIRST = { 'ru-RU': 2, 'en-US': 1 } as const

/** Seven rows as a working day leaves them, items and sessions, in a space of two projects. */
function dayFrame() {
  const session = (tail: number, title: string, minutes: number, folder = 'orchard-app') =>
    liveSession(id(tail), { title, folder, since: since(minutes) })
  const main = liveSpace(
    'ORCH',
    [
      frameRow('ORCH-4199', {
        title: 'Каталог · Обзор карточек товара и путей покупателя',
        state: 'working',
        since: since(4),
        agents: 2,
        executor: liveSession(id(1)).executor,
      }),
      frameRow('ORCH-17', {
        title: 'Сверить остатки',
        state: 'waiting',
        since: since(42),
        executor: liveSession(id(2)).executor,
      }),
      frameRow('ORCH-4200', {
        title: 'Лимит',
        state: 'waiting',
        asks: true,
        wait_reason: 'quota',
        since: since(12),
      }),
    ],
    {
      name: 'Orchard',
      projects: [
        { project_id: 'orchard-app', display_name: 'Orchard App' },
        { project_id: 'orchard-labels', display_name: 'Orchard Labels' },
      ],
      default_project: 'orchard-app',
      sessions: [
        session(11, 'Разбор заявок', 32),
        session(12, 'Подготовить печать этикеток', 43, 'orchard-labels'),
        session(13, 'Проверка импорта / doctor', 54),
        { ...session(14, 'Права', 8), asks: true, wait_reason: 'unknown' },
      ],
    },
  )
  // Six more with nothing in them, and the backend's own space, make eight.
  const idle = Array.from({ length: 6 }, (_, index) =>
    liveSpace(`IDLE${index + 1}`, [], { name: `Garden ${index + 1}` }),
  )
  return liveFrame([main, ...idle])
}

async function open(page: Page, width: number, viewport = { width: 1440, height: 900 }) {
  await page.clock.setFixedTime(new Date(NOW))
  await page.setViewportSize(viewport)
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [NAV_WIDTH_STORAGE_KEY, String(width)],
  )
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(dayFrame())
  // On a phone the queue stands in a panel of its own, behind its button.
  const phone = page.locator('.nav-work-rail')
  if (await phone.isVisible()) {
    await phone.click()
    await settled(page.getByRole('dialog'))
  }
  const within = viewport.width > 760 ? '.nav-work-list' : '.side-panel-body'
  await expect(page.locator(`${within} .nav-row`)).toHaveCount(7)
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(viewport.width - 1, viewport.height - 1)
  return within
}

/** Where the words of each element start, as drawn and not as boxed. */
const wordsAt = (parts: Locator) =>
  parts.evaluateAll((nodes) =>
    nodes
      .filter((node) => node.checkVisibility())
      .map((node) => {
        const range = document.createRange()
        range.selectNodeContents(node)
        return range.getBoundingClientRect().left
      }),
  )

/** Every line under a title: its height in lines, and each part's sight, whole, cut or none. */
const linesOf = (page: Page) =>
  page.locator('.nav-work-list .nav-row-detail').evaluateAll((lines) =>
    lines.map((line) => {
      const frame = line.getBoundingClientRect()
      const sight = (selector: string) => {
        const part = line.querySelector(selector)
        if (!part) return 'absent'
        const box = part.getBoundingClientRect()
        if (box.top >= frame.bottom - 1 || box.bottom <= frame.top + 1) return 'none'
        return box.right > frame.right + 0.5 || part.scrollWidth > part.clientWidth
          ? 'cut'
          : 'whole'
      }
      return {
        lines: frame.height / Number.parseFloat(getComputedStyle(line).lineHeight),
        number: sight('.nav-row-number'),
        state: sight('.nav-row-state'),
        span: sight('.nav-row-span'),
        words: line.querySelector('.nav-row-state')?.textContent ?? '',
      }
    }),
  )

for (const locale of ['ru-RU', 'en-US'] as const)
  test.describe(`a row of the queue, ${locale}`, () => {
    test.use({ locale })

    for (const width of [200, 260, 480])
      test(`starts every text at one x and keeps the state on one line, at ${width}`, async ({
        page,
      }, info) => {
        await open(page, width)
        const rail = page.locator('.app-nav-shell')
        const edges = {
          titles: await wordsAt(rail.locator('.nav-row-title')),
          lines: await wordsAt(rail.locator('.nav-row-detail')),
          spaces: await wordsAt(
            rail.locator('.nav-tree-space-name, [data-nav-space] header a span:first-child'),
          ),
          headings: await wordsAt(
            rail.locator('.nav-entry-fold .one-line, .spaces-toggle .one-line'),
          ),
          entries: await wordsAt(rail.locator('.action-label, .nav-item-label')),
        }
        info.annotations.push({ type: 'measured', description: JSON.stringify(edges) })
        expect(edges.titles).toHaveLength(7)
        expect(edges.lines).toHaveLength(7)
        expect(edges.spaces).toHaveLength(9)
        expect(edges.headings).toHaveLength(2)
        expect(edges.entries.length).toBeGreaterThan(5)
        const all = Object.values(edges).flat()
        expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(1)

        const lines = await linesOf(page)
        info.annotations.push({ type: 'measured', description: JSON.stringify(lines) })
        expect(lines).toHaveLength(7)
        const words = WORDS[locale]
        expect(lines.map((line) => line.words)).toEqual(
          expect.arrayContaining([words.idle, words.quota, words.unknown]),
        )
        for (const line of lines) {
          expect(line.lines).toBeCloseTo(1, 1)
          // The time and the number are read whole or not at all, and never before the state.
          expect(['whole', 'none', 'absent'], line.words).toContain(line.span)
          expect(['whole', 'none', 'absent'], line.words).toContain(line.number)
          expect(line.state, line.words).not.toBe('none')
          expect(line.state === 'cut' && line.span === 'whole', line.words).toBe(false)
        }
        await rail.screenshot(shot(info, `queue-${locale}-${width}.png`))
      })

    test('cuts no state but the longest at 260, two in Russian, and only the two longest at 200', async ({
      page,
    }) => {
      await open(page, 260)
      const cut = async () => {
        const lines = await linesOf(page)
        return lines.filter((line) => line.state === 'cut').map((line) => line.words)
      }
      await expect(page.locator('.nav-work-list .nav-row-detail')).toHaveCount(7)
      const { quota, unknown } = WORDS[locale]
      // Russian says the second longest in 29 letters, and the rail's first width holds 28.
      const long = [quota, unknown].slice(0, LONG_AT_FIRST[locale])
      expect(new Set([...(await cut()), ...long])).toEqual(new Set(long))
      await page.getByRole('separator', { name: /^(Navigation width|Ширина)/u }).press('Home')
      await expect(page.locator('.app-nav-shell')).toHaveCSS('width', '200px')
      expect(new Set([...(await cut()), quota, unknown])).toEqual(new Set([quota, unknown]))
    })
  })

test('a session names its folder only outside the main project of its space', async ({ page }) => {
  await open(page, 480)
  const detail = (title: string) =>
    page.locator('.nav-work-list .nav-row', { hasText: title }).locator('.nav-row-detail')
  await expect(detail('Подготовить печать этикеток')).toContainText('orchard-labels')
  await expect(detail('Разбор заявок')).toHaveText(/^no activity seen\s·\s32\smin$/u)
})

async function box(part: Locator) {
  const drawn = await part.boundingBox()
  if (!drawn) throw new Error('a row without one of its parts')
  return drawn
}

/** Where the row's words stand, and the row after it. */
const still = async (row: Locator) => ({
  row: await box(row),
  title: await box(row.locator('.nav-row-title')),
  state: await box(row.locator('.nav-row-state')),
  next: await box(row.locator('xpath=ancestor::li[1]/following-sibling::li[1]')),
})

const actions = (row: Locator) => row.locator('.nav-row-actions')
const sight = (part: Locator) => part.evaluate((node) => Number(getComputedStyle(node).opacity))

for (const width of [200, 260])
  test(`the actions come up over the second line and move no word, at ${width}`, async ({
    page,
  }) => {
    await open(page, width)
    const row = liveRow(page, 'ORCH-4199')
    const read = row.getByRole('button', { name: /^Read the conversation/u })
    await row.scrollIntoViewIfNeeded()
    const rest = await still(row)
    expect(await sight(read)).toBe(0)
    await row.locator('.nav-row-title').hover()
    await expect.poll(() => sight(read)).toBe(1)
    expect(await still(row)).toEqual(rest)
    const over = await box(actions(row))
    // They reach into the title's line only by the target's own slack, never over its letters.
    const icon = await box(read.locator('svg'))
    expect(icon.y).toBeGreaterThanOrEqual(rest.title.y + rest.title.height - 1)
    expect(over.x + over.width).toBeLessThanOrEqual(rest.row.x + rest.row.width)

    await page.mouse.move(1439, 899)
    await expect.poll(() => sight(read)).toBe(0)
    await row.locator('.nav-row-link').focus()
    await page.keyboard.press('Tab')
    await expect(read).toBeFocused()
    await expect.poll(() => sight(read)).toBe(1)
    expect(await still(row)).toEqual(rest)
  })

test.describe('where nothing can hover', () => {
  test.use({ hasTouch: true, isMobile: true })

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ])
    test(`the actions stand beside the second line, at ${viewport.width}`, async ({
      page,
    }, info) => {
      const within = await open(page, 260, viewport)
      const row = liveRow(page, 'ORCH-4199', within)
      await expect(row).toBeVisible()
      const read = row.getByRole('button', { name: /^Read the conversation/u })
      expect(await sight(read)).toBe(1)
      const title = await box(row.locator('.nav-row-title'))
      const line = await box(row.locator('.nav-row-detail'))
      const over = await box(actions(row))
      expect(line.x + line.width).toBeLessThanOrEqual(over.x + 0.5)
      expect(title.x + title.width).toBeGreaterThan(over.x + over.width - 1)
      expect(line.y + line.height / 2).toBeCloseTo(over.y + over.height / 2, 0)
      await page.screenshot(shot(info, `queue-touch-${viewport.width}.png`))
    })
})

/** The parts of a list that stand whole inside its own scroller. */
const whole = (list: Locator, part: string) =>
  list.evaluate((node, selector) => {
    const frame = node.getBoundingClientRect()
    return [...node.querySelectorAll(selector)].filter((each) => {
      const { bottom, height, top } = each.getBoundingClientRect()
      return height > 0 && top >= frame.top - 0.5 && bottom <= frame.bottom + 0.5
    }).length
  }, part)

test('at 1440×900 all eight spaces and at least four rows of the queue are in sight', async ({
  page,
}, info) => {
  await open(page, 260)
  const queue = page.locator('[data-nav-activity]')
  const spaces = page.locator('[data-nav-spaces]')
  await expect(spaces.locator('[data-nav-space]')).toHaveCount(8)
  const seen = {
    rows: await whole(queue, '.nav-row'),
    spaces: await whole(spaces, 'header'),
    seven: await queue.evaluate((node) => {
      const rows = [...node.querySelectorAll('.nav-row')].map((row) => row.getBoundingClientRect())
      return (rows.at(-1)?.bottom ?? Number.NaN) - rows[0].top
    }),
    tallest: await queue
      .locator('.nav-row')
      .evaluateAll((rows) => Math.max(...rows.map((row) => row.getBoundingClientRect().height))),
    room: await queue.evaluate((node) => {
      const first = node.querySelector('.nav-row')?.getBoundingClientRect().top ?? Number.NaN
      return node.getBoundingClientRect().bottom - first
    }),
  }
  info.annotations.push({ type: 'measured', description: JSON.stringify(seen) })
  await page.screenshot(shot(info, 'rail-1440.png'))
  expect(seen.spaces).toBe(8)
  expect(seen.rows).toBeGreaterThanOrEqual(4)
  expect(seen.seven).toBeLessThanOrEqual(420)
  // Four rows of the tallest kind, a title of two lines, have room too, whatever the day's titles.
  expect(seen.tallest).toBe(56)
  expect(seen.room).toBeGreaterThanOrEqual(4 * seen.tallest)
})
