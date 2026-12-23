/**
 * The list of work going on now follows running work at a glance: in each space what a
 * session is working on or has waited at for a short while, items and sessions in one run,
 * the one changed last first, each with a title above the state, how long and
 * the goal; three folded rows for the rest, each opening in place; the pinned items in a
 * group of their own; and the sessions under no space after the spaces.
 *
 * Measured on the rail at 1280 and in the phone's panel at 390, in English and in Russian:
 * an active title may wrap once. Every title shares an edge with the line under it. Opening a fold moves nothing above it.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { settled } from './documentBeside.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const GOAL = 'Structured answers in one review form'

/** Running, waiting, held, quiet, pinned and closed work, a goal that is only a parent,
 * sessions on no item in a space, one of them waiting for hours, and one under no space. */
function seededFrame() {
  return liveFrame(
    [
      liveSpace(
        'MAIN',
        [
          liveRow('MAIN-4', { kind: 'goal', title: GOAL }),
          liveRow('MAIN-5', {
            title: 'Older work',
            state: 'working',
            updated_at: '2026-11-09T08:00:00Z',
          }),
          liveRow('MAIN-7', {
            title: 'Old migration',
            pinned: true,
            state_name: 'Done',
            is_terminal: true,
          }),
          liveRow('MAIN-12', {
            parent: 'MAIN-4',
            title: 'Answer a review in one form from the phone and the desktop app alike',
            state: 'working',
            agents: 2,
            updated_at: '2026-11-09T09:00:00Z',
          }),
          liveRow('MAIN-13', {
            parent: 'MAIN-4',
            title: 'Tell other work',
            state: 'held',
            updated_at: '2026-11-09T11:00:00Z',
          }),
          liveRow('MAIN-14', {
            title: 'Quiet claim',
            state: 'quiet',
            quiet_since: '2026-11-03T18:02:11Z',
            updated_at: '2026-11-03T18:00:00Z',
          }),
          liveRow('MAIN-20', { title: 'Notes for the owner', pinned: true, state_name: 'Backlog' }),
          liveRow('MAIN-31', {
            title: 'Waiting for a person',
            state: 'waiting',
            updated_at: '2026-11-09T10:00:00Z',
          }),
        ],
        {
          sessions: [
            liveSession('00000000-0000-4000-8000-000000000101'),
            liveSession('00000000-0000-4000-8000-000000000103', { long: true }),
          ],
        },
      ),
      liveSpace('NEXT', [liveRow('NEXT-5', { title: 'Second space work', state: 'working' })]),
    ],
    [liveSession('00000000-0000-4000-8000-000000000102')],
  )
}

/** What the list shows, top to bottom: an item by its reference, a session by its title,
 * else the words of a line. */
function shownLines(list: Locator) {
  return list.evaluate((root) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        '.nav-tree-space-name, .nav-row, .nav-fold-toggle, .nav-tree-note',
      ),
    ]
      .filter((node) => node.checkVisibility())
      .map((node) => {
        if (!node.classList.contains('nav-row')) return (node.textContent ?? '').trim()
        if (node.querySelector('.nav-row-glyph')) {
          return (node.querySelector('.nav-row-title')?.textContent ?? '').trim()
        }
        return node.querySelector('.nav-row-link')?.getAttribute('aria-label')?.split(' ')[0] ?? ''
      }),
  )
}

type Line = Awaited<ReturnType<typeof measure>>[number]

/** Every visible row and fold of the list, with its box and how many lines its words take. */
function measure(list: Locator) {
  return list.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('.nav-tree-head, .nav-row, .nav-fold-toggle')]
      .filter((node) => node.checkVisibility())
      .map((node) => {
        const box = node.getBoundingClientRect()
        const words = [
          ...node.querySelectorAll<HTMLElement>(
            '.nav-row-title, .nav-row-goal, .nav-row-detail, .nav-fold-words, .nav-tree-space-name',
          ),
        ]
        const left = (selector: string) =>
          node.querySelector(selector)?.getBoundingClientRect().left ?? Number.NaN
        const sign = node.querySelector('.nav-row-lead .session-sign')?.getBoundingClientRect()
        const label = node.querySelector('.nav-row-title')
        const title = label?.getBoundingClientRect()
        const leading = label ? Number.parseFloat(getComputedStyle(label).lineHeight) : 0
        return {
          key:
            node.querySelector('.nav-row-glyph') === null
              ? (node.querySelector('.nav-row-link')?.getAttribute('aria-label')?.split(' ')[0] ??
                (node.textContent ?? '').trim())
              : (node.querySelector('.nav-row-title')?.textContent ?? '').trim(),
          fold: node.classList.contains('nav-fold-toggle'),
          two: node.classList.contains('nav-row-two'),
          compact: node.classList.contains('nav-row-compact'),
          leadless: node.classList.contains('nav-row-leadless'),
          top: box.top,
          left: box.left,
          width: box.width,
          height: box.height,
          lines: words.map((word) => word.getClientRects().length),
          number: left('.nav-row-number'),
          title: left('.nav-row-title'),
          detail: left('.nav-row-detail'),
          center: sign ? sign.left + sign.width / 2 : Number.NaN,
          firstLine: title ? title.top + Math.min(title.height, leading) / 2 - box.top : Number.NaN,
        }
      }),
  )
}

const near = (one: number, other: number, label: string) =>
  expect(Math.abs(one - other), label).toBeLessThanOrEqual(0.5)

function heights(lines: Line[], rowHeight: number) {
  for (const line of lines) {
    expect(line.lines.length).toBeGreaterThan(0)
    expect(
      line.lines.every((count) => count === 1),
      `${line.key} wraps`,
    ).toBe(true)
    if (Number.isNaN(line.title) || line.compact) {
      if (line.compact) near(line.height, rowHeight, `${line.key} height`)
      else expect(line.height, line.key).toBeGreaterThanOrEqual(rowHeight)
      expect(Number.isNaN(line.detail), `${line.key} has no line under it`).toBe(true)
    } else {
      expect(line.height, line.key).toBeGreaterThan(rowHeight)
      expect(line.detail, `${line.key} has a line under its title`).not.toBeNaN()
    }
  }
}

/** Every row stands on one template; a compact one starts with its number on the titles' edge. */
function holdsTheGrid(lines: Line[], rowHeight: number) {
  const rows = lines.filter((line) => !Number.isNaN(line.title))
  const stacked = rows.filter((line) => !line.compact)
  expect(stacked.some((line) => line.two)).toBe(true)
  heights(lines, rowHeight)
  const signs = rows.filter((line) => !Number.isNaN(line.center))
  expect(signs.length).toBeGreaterThan(0)
  for (const line of signs) near(line.center, signs[0].center, `${line.key} sign`)
  const edge = stacked[0].title
  for (const line of stacked) {
    near(line.title, edge, `${line.key} title`)
    near(line.detail, edge, `${line.key} status below its title`)
    near(line.firstLine, stacked[0].firstLine, `${line.key} first line`)
  }
  for (const line of rows.filter((each) => each.compact && !each.leadless))
    near(line.number, edge, `${line.key} number`)
}

async function openRail(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(seededFrame())
  const list = page.locator('.nav-work-list')
  await expect(list.locator('.nav-row').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return list
}

async function openPanel(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(seededFrame())
  await page.locator('.nav-work-rail').click()
  const panel = page.getByRole('dialog')
  await expect(panel).toBeVisible()
  await settled(panel)
  await page.evaluate(() => document.fonts.ready)
  return panel.locator('.side-panel-body')
}

test('a live title uses two lines and is read whole from the keyboard without moving its neighbours', async ({
  page,
}) => {
  const list = await openRail(page)
  const row = list.locator('.nav-row', { has: page.locator('[aria-label^="MAIN-12 "]') })
  const link = row.locator('.nav-row-link')
  const title = row.locator('.nav-row-title')
  const text = 'Answer a review in one form from the phone and the desktop app alike'
  await expect(title).toHaveText(text)
  // Reach the preceding control first. The browser may scroll either control into view.
  await link.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(link).not.toBeFocused()
  await expect(title).toBeInViewport({ ratio: 1 })
  const layout = () =>
    row.evaluate((node) => {
      const name = node.querySelector('.nav-row-title')
      const status = node.querySelector('.nav-row-detail')
      if (!name || !status) throw new Error('missing active title or status')
      const box = name.getBoundingClientRect()
      return {
        top: box.top,
        lines: box.height / Number.parseFloat(getComputedStyle(name).lineHeight),
        cut: name.scrollHeight > name.clientHeight + 1,
        clear: status.getBoundingClientRect().top >= box.bottom,
        height: node.getBoundingClientRect().height,
      }
    })
  const rest = await layout()
  expect(rest.lines).toBeCloseTo(2, 1)
  expect(rest.cut).toBe(true)
  expect(rest.clear).toBe(true)
  const neighbour = list.locator('.nav-row', { has: page.locator('[aria-label^="MAIN-5 "]') })
  const position = () => neighbour.evaluate((node) => node.getBoundingClientRect().top)
  const top = await position()
  await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  await expect(page.locator('.whole-text, .tooltip-hint').filter({ hasText: text })).toBeVisible()
  expect(await layout()).toEqual(rest)
  expect(await position()).toBe(top)
})

/** Opening a fold moves nothing down to it and widens nothing; its rows hang under it on
 * one line each, and every fold opened keeps the grid. */
async function opensInPlace(list: Locator, rowHeight: number) {
  const held = list.locator('.nav-fold-toggle').first()
  // A fold can straddle the scroll edge. Separate bringing its button into view
  // from the press, which must keep every row above it still.
  await held.scrollIntoViewIfNeeded()
  await expect(held).toBeInViewport({ ratio: 1 })
  const before = await measure(list)
  await held.click()
  await expect(held).toHaveAttribute('aria-expanded', 'true')
  const after = await measure(list)
  const fold = before.findIndex((line) => line.fold)
  expect(fold).toBeGreaterThan(0)
  for (const line of before.slice(0, fold + 1)) {
    const same = after.find((each) => each.key === line.key)
    expect(same, line.key).toBeDefined()
    near(same?.top ?? 0, line.top, `${line.key} top`)
    near(same?.left ?? 0, line.left, `${line.key} left`)
    near(same?.width ?? 0, line.width, `${line.key} width`)
  }
  // The held row stands right under its fold, its goal before its title.
  const at = after.findIndex((line) => line.fold)
  expect(after[at + 1].key).toBe('MAIN-13')
  expect(Math.abs(after[at + 1].top - (after[at].top + after[at].height))).toBeLessThanOrEqual(2)
  await expect(
    list
      .locator('.nav-row', { has: list.page().locator('[aria-label^="MAIN-13 "]') })
      .locator(rowHeight === 44 ? '.nav-row-goal' : '.detail-place'),
  ).toContainText(GOAL)
  const folded = list.locator('.nav-fold-toggle[aria-expanded="false"]')
  while ((await folded.count()) > 0) await folded.first().click()
  await list.page().mouse.move(0, 0)
  holdsTheGrid(await measure(list), rowHeight)
}

/** The goal is said on its item's second line, not as a row of its own nor before the title. */
async function goalOnSecondLine(list: Locator) {
  const row = list.locator('.nav-row', { has: list.page().locator('[aria-label^="MAIN-12 "]') })
  await expect(row.locator('.nav-row-detail')).toContainText(GOAL)
  await expect(row.locator('.nav-row-goal')).toHaveCount(0)
  await expect(list.locator('[aria-label^="MAIN-4 "]')).toHaveCount(0)
}

for (const { locale, words } of [
  {
    locale: 'en-US',
    words: {
      held: 'Held, no work seen · 1',
      long: 'Waiting 4 h or more · 1',
      breakdown: '4 h+ · 1 without detected activity',
      quiet: 'No signal for over a day · 1',
      pinned: 'Pinned',
      elsewhere: 'Sessions outside any space',
    },
  },
  {
    locale: 'ru-RU',
    words: {
      held: 'Взяты, нет сигналов · 1',
      long: 'Ожидание от 4 ч · 1',
      breakdown: '4 ч+ · 1 без признаков работы',
      quiet: 'Нет сигналов за сутки · 1',
      pinned: 'Закреплённые',
      elsewhere: 'Сессии вне пространств',
    },
  },
]) {
  const shown = [
    'MAIN · MAIN space',
    'MAIN-31',
    'MAIN-12',
    'MAIN-5',
    'Session 0101',
    words.held,
    words.long,
    words.quiet,
    words.pinned,
    'MAIN-7',
    'MAIN-20',
    'NEXT · NEXT space',
    'NEXT-5',
    words.elsewhere,
    'Session 0102',
  ]

  test.describe(`the list of work going on now, ${locale}`, () => {
    test.use({ locale })

    test('shows the work at hand above its status, folds the rest and sets the pinned apart, at 1280', async ({
      page,
    }) => {
      const list = await openRail(page)
      expect(await shownLines(list)).toEqual(shown)
      await expect(list.getByRole('button', { name: words.long })).toHaveAccessibleDescription(
        words.breakdown,
      )
      await goalOnSecondLine(list)
      holdsTheGrid(await measure(list), 24)
      await opensInPlace(list, 24)
    })

    test('does the same in the phone’s panel, at 390', async ({ page }) => {
      const body = await openPanel(page)
      expect(await shownLines(body)).toEqual(
        shown.map((name) => (name === words.long ? words.breakdown : name)),
      )
      await goalOnSecondLine(body)
      holdsTheGrid(await measure(body), 44)
      await opensInPlace(body, 44)
    })

    test('keeps the status whole at each rail width, and the duration whole or out of sight', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date('2026-02-01T10:42:00Z'))
      await page.setViewportSize({ width: 1024, height: 420 })
      await installBackend(page)
      const streams = await installLiveStreams(page)
      await page.goto(SETTINGS)
      await expect.poll(() => streams.open()).toHaveLength(1)
      const { executor } = liveSession('00000000-0000-4000-8000-000000000221')
      const task = liveRow('MAIN-1221', {
        title: 'Проверить синхронизацию справочника адресов после обновления',
        state: 'waiting',
        executor,
        agents: 2,
        since: '2026-02-01T10:00:00Z',
      })
      await streams.live(liveFrame([liveSpace('MAIN', [task])]))
      const row = page.getByRole('link', { name: /^MAIN-1221 /u })
      const status = row.locator('.nav-row-detail')
      await expect(status).toHaveText(
        locale === 'ru-RU'
          ? /^1221\s·\sнет признаков работы\s·\s42\sмин/u
          : /^1221\s·\sno activity seen\s·\s42\smin/u,
      )
      const edge = page.locator('.app-nav-shell [role="separator"][aria-valuemin="200"]')
      /** How a part of the line reads: whole, cut, or gone with its unit. */
      const read = (part: string) =>
        status.evaluate((node, selector) => {
          const line = node.getBoundingClientRect()
          const text = node.querySelector(selector)
          if (!text) throw new Error(`no ${selector}`)
          const box = text.getBoundingClientRect()
          if (box.top >= line.bottom - 1) return 'gone'
          const cut = box.right > line.right + 0.5 || text.scrollWidth > text.clientWidth
          return cut ? 'cut' : 'whole'
        }, part)
      const spanAt = async (width: string) => {
        await expect(edge).toHaveAttribute('aria-valuenow', width)
        await row.focus()
        expect(await read('.nav-row-state'), `state at ${width}`).toBe('whole')
        return read('.nav-row-span')
      }
      // In Russian the longest state takes the whole line at the rail's first width.
      expect(await spanAt('260')).toBe(locale === 'ru-RU' ? 'gone' : 'whole')
      // The narrowest rail keeps the state; the duration stands whole or not at all.
      await edge.press('Home')
      expect(await spanAt('200')).not.toBe('cut')
      await edge.press('End')
      expect(await spanAt('480')).toBe('whole')
      expect(await read('.nav-row-number')).toBe('whole')
    })

    test('keeps every row inside the rail at its narrowest', async ({ page }) => {
      const list = await openRail(page)
      const edge = page.locator('.app-nav-shell [role="separator"][aria-valuemin="200"]')
      await edge.focus()
      for (let step = 0; step < 6; step += 1) await page.keyboard.press('ArrowLeft')
      await expect(edge).toHaveAttribute('aria-valuenow', '200')
      for (const each of await list.locator('.nav-fold-toggle').all()) await each.click()
      await page.mouse.move(0, 0)
      const lines = await measure(list)
      holdsTheGrid(lines, 24)
      const overflow = await list.evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('.nav-row, .nav-row-link')]
          .filter((node) => node.scrollWidth > node.clientWidth + 0.5)
          .map((node) => node.className),
      )
      expect(overflow).toEqual([])
      const right = await list.evaluate((root) => root.getBoundingClientRect().right)
      for (const line of lines) {
        expect(line.left + line.width, `${line.key} right`).toBeLessThanOrEqual(right + 0.5)
      }
    })
  })
}
