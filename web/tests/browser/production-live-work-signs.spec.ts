/**
 * Every sign of the list of work going on now is one box: the same width and height and the
 * same middle in the lead, so the signs stand in one column whatever the state, on the rail
 * at 1280 and in the phone's panel at 390. A turning sign is measured at rest, since a
 * square's bounds grow while it turns.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { NAV_WIDTH_STORAGE_KEY } from '@/shared/lib/shellLayout.ts'

import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { settled } from './documentBeside.ts'
import { installLiveStreams, openFolds } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import { expectOnTheMiddle, signOffsets } from './signMeasures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })

/** The busy frame, which has every live state, and a wait that asks a person. */
async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await page.addInitScript((key) => localStorage.setItem(key, '288'), NAV_WIDTH_STORAGE_KEY)
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  const frame = busyFrame()
  frame.spaces[0].rows.push(
    liveRow('MAIN-32', { title: 'Asks a person', state: 'waiting', asks: true }),
  )
  const completed = liveSession('00000000-0000-4000-8000-000000000176', {
    title: 'Compare these two reports and follow up on their differences before publishing',
  })
  frame.spaces[0].sessions.push({
    ...completed,
    executor: { ...completed.executor, family: 'codex' },
  })
  await streams.live({
    ...frame,
    turns: { [completed.session]: { since: completed.since, state: 'waiting' } },
  })
}

/** Keep each sign level with the first line of its row's title. */
async function signBoxes(page: Page, within: string) {
  await openFolds(page, within)
  return page.locator(within).evaluate((root) => {
    // This body is serialized and evaluated in the page, so an outer helper is not in scope.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
    const middleOf = (node: Element) => {
      const { height, top } = node.getBoundingClientRect()
      return top + height / 2
    }
    return [...root.querySelectorAll<SVGElement>('.nav-row-lead .session-sign')].map((sign) => {
      for (const animation of sign.getAnimations()) {
        animation.pause()
        animation.currentTime = 0
      }
      const lead = sign.closest('.nav-row-lead')?.getBoundingClientRect()
      const row = sign.closest('.nav-row')
      const label = row?.querySelector('.nav-row-title')
      if (!row || !label) throw new Error('A sign needs a label in its row')
      const text = label.getBoundingClientRect()
      const leading = Number.parseFloat(getComputedStyle(label).lineHeight)
      const box = sign.getBoundingClientRect()
      const client = row.querySelector('.nav-row-glyph')
      const detail = row.querySelector('.nav-row-detail')
      const middle = middleOf(sign)
      return {
        paired:
          client && detail
            ? {
                offset: middleOf(client) - middleOf(detail),
                inset: detail.getBoundingClientRect().left - text.left,
                lines: Math.round(text.height / leading),
              }
            : null,
        sign: sign.classList.contains('session-sign-idle')
          ? 'session-sign-idle'
          : [...sign.classList].find((name) => name.startsWith('session-sign-')),
        clock: sign.classList.contains('lucide-clock'),
        check: sign.classList.contains('lucide-circle-check'),
        compact: row.classList.contains('nav-row-compact'),
        width: box.width,
        height: box.height,
        x: box.left + box.width / 2 - (lead?.left ?? Number.NaN),
        y: middle - (lead?.top ?? Number.NaN),
        fromRow: middle - row.getBoundingClientRect().top,
      }
    })
  })
}

function expectOneBox(boxes: Awaited<ReturnType<typeof signBoxes>>) {
  const completed = boxes.find((box) => box.check && box.paired?.lines === 2)
  expect(completed?.paired).toBeTruthy()
  // The status starts under the title, and the client's glyph stands on the status line.
  expect(completed?.paired?.inset).toBe(0)
  expect(Math.abs(completed?.paired?.offset ?? Number.NaN)).toBeLessThanOrEqual(0.5)
  expect(new Set(boxes.map((box) => box.sign))).toEqual(
    new Set(
      ['working', 'asks', 'waiting', 'idle', 'held', 'quiet'].map((sign) => `session-sign-${sign}`),
    ),
  )
  for (const box of boxes) {
    expect([box.width, box.height], box.sign).toEqual([14, 14])
    expect(box.clock, box.sign).toBe(box.sign === 'session-sign-idle')
    expect(box.check, box.sign).toBe(box.sign === 'session-sign-waiting')
    expect(Math.abs(box.x - boxes[0].x), box.sign).toBeLessThanOrEqual(0.5)
    // The phone's one-line rows are of another height than those with a line under the title.
    const peer = boxes.find((other) => other.compact === box.compact) ?? box
    expect(Math.abs(box.y - peer.y), box.sign).toBeLessThanOrEqual(0.5)
    expect(Math.abs(box.fromRow - peer.fromRow), box.sign).toBeLessThanOrEqual(0.5)
  }
}

/** Each sign on the middle of the capitals of its title's first line. */
async function onTheTitles(page: Page, within: string, count: number) {
  const rows = page.locator(`${within} .nav-row`)
  expectOnTheMiddle(await signOffsets(rows, [['.nav-row-sign > *', '.nav-row-title']]), count)
}

test('every sign has one box and one middle in the 288 px rail’s leads', async ({ page }) => {
  await open(page, 1280)
  await expect(page.locator('.app-nav-shell [role="separator"]')).toHaveAttribute(
    'aria-valuenow',
    '288',
  )
  const boxes = await signBoxes(page, '.nav-work-list')
  expect(boxes.length).toBeGreaterThanOrEqual(6)
  expectOneBox(boxes)
  await onTheTitles(page, '.nav-work-list', boxes.length)
})

test('every sign has one box and one middle in the phone’s leads, at 390', async ({ page }) => {
  await open(page, 390)
  await page.locator('.nav-work-rail').click()
  await settled(page.getByRole('dialog', { name: 'Live queue' }))
  const boxes = await signBoxes(page, '.side-panel-body')
  expect(boxes.length).toBeGreaterThanOrEqual(6)
  expectOneBox(boxes)
  await onTheTitles(page, '.side-panel-body', boxes.length)
})

async function waitingList(page: Page, width: number) {
  await page.clock.setFixedTime(new Date('2026-02-01T10:00:00Z'))
  await page.setViewportSize({ width: width === 390 ? 390 : 1280, height: 750 })
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [NAV_WIDTH_STORAGE_KEY, String(width)],
  )
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  const sessions = ['Review notes', 'Archive logs', 'Inspect report', 'Check totals'].map(
    (title, index) =>
      liveSession(`00000000-0000-4000-8000-00000000010${index}`, {
        title,
        since: '2026-02-01T09:00:00Z',
      }),
  )
  const rows = sessions.slice(2).map(({ executor }, index) =>
    liveRow(`MAIN-${index + 41}`, {
      title: ['Inspect report', 'Check totals'][index],
      parent: 'MAIN-40',
      executor,
      state: 'waiting',
      long: true,
      since: '2026-02-01T05:00:00Z',
    }),
  )
  const goal = liveRow('MAIN-40', { kind: 'goal', title: 'Review' })
  await streams.live(
    liveFrame([liveSpace('MAIN', [goal, ...rows], { sessions: sessions.slice(0, 2) })]),
  )
  if (width === 390) {
    await page.locator('.nav-work-rail').click()
    await settled(page.getByRole('dialog', { name: 'Live queue' }))
  } else {
    await expect(page.getByRole('separator', { name: 'Navigation width' })).toHaveAttribute(
      'aria-valuenow',
      String(width),
    )
    await expect(page.locator('[data-nav-space="MAIN"] [data-nav-session]')).toHaveCount(4)
    const info = page.getByRole('button', { name: 'Which conversations appear here?' })
    await info.press('Enter')
    await expect(
      page.getByRole('tooltip').filter({ hasText: 'sessions in folded groups' }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(info).toBeFocused()
  }
  const space = page.locator('[data-nav-node="space:MAIN"]:visible')
  await expect(space.getByLabel('Live queue: 2')).toBeVisible()
  await space.locator('[data-nav-node="long:MAIN"]').getByRole('button').first().click()
  return space
}

// At 200 the number and the goal may give way, and on a phone, where the actions stand in the
// line, the goal; the title, the status and the time do not.
const KEPT = ['.nav-row-title', '.nav-row-state', '.nav-row-span']
const WHOLE = [...KEPT, '.nav-row-number', '.detail-place']
for (const [width, parts] of [
  [200, KEPT],
  [480, WHOLE],
  [390, [...KEPT, '.nav-row-number']],
] as const) {
  test(`long waits show the task, status and elapsed time at ${width}`, async ({ page }) => {
    const space = await waitingList(page, width)
    for (const title of ['Inspect report', 'Check totals']) {
      const link = space.getByRole('link', { name: new RegExp(title, 'u') })
      await expect(link.getByText(title, { exact: true })).toBeVisible()
      await expect(link.locator('.nav-row-detail')).toHaveText(
        /^4[12]\s·\sno activity seen\s·\s5\sh\s·\sReview$/u,
      )
      const shown = await link.evaluate((node, selectors) => {
        const line = node.querySelector('.nav-row-detail')?.getBoundingClientRect()
        return selectors.filter((selector) => {
          const part = node.querySelector(selector)
          const top = part?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY
          const fits = part !== null && part.scrollWidth <= part.clientWidth
          return fits && top < (line?.bottom ?? 0) - 1
        })
      }, parts)
      expect(shown).toEqual(parts)
    }
  })
}
