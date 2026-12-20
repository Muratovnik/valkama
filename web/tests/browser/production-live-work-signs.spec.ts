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

import { busyFrame, liveRow, liveSession } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { settled } from './documentBeside.ts'
import { installLiveStreams, openFolds } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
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
    title: 'Turn already ended',
  })
  frame.spaces[0].sessions.push(completed)
  await streams.live({
    ...frame,
    turns: { [completed.session]: { since: completed.since, state: 'waiting' } },
  })
}

/** Keep each sign level with its item's number or the first line of its session title. */
async function signBoxes(page: Page, within: string) {
  await openFolds(page, within)
  return page.locator(within).evaluate((root) =>
    [...root.querySelectorAll<SVGElement>('.nav-row-lead .session-sign')].map((sign) => {
      for (const animation of sign.getAnimations()) {
        animation.pause()
        animation.currentTime = 0
      }
      const lead = sign.closest('.nav-row-lead')?.getBoundingClientRect()
      const row = sign.closest('.nav-row')
      const label = row?.querySelector('.nav-row-number, .nav-row-title')
      if (!row || !label) throw new Error('A sign needs a label in its row')
      const text = label.getBoundingClientRect()
      const leading = Number.parseFloat(getComputedStyle(label).lineHeight)
      const box = sign.getBoundingClientRect()
      const middle = box.top + box.height / 2
      return {
        sign: sign.classList.contains('session-sign-idle')
          ? 'session-sign-idle'
          : [...sign.classList].find((name) => name.startsWith('session-sign-')),
        clock: sign.classList.contains('lucide-clock'),
        check: sign.classList.contains('lucide-circle-check'),
        width: box.width,
        height: box.height,
        x: box.left + box.width / 2 - (lead?.left ?? Number.NaN),
        y: middle - (lead?.top ?? Number.NaN),
        fromRow: middle - row.getBoundingClientRect().top,
        fromText: middle - (text.top + Math.min(text.height, leading) / 2),
      }
    }),
  )
}

function expectOneBox(boxes: Awaited<ReturnType<typeof signBoxes>>) {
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
    expect(Math.abs(box.y - boxes[0].y), box.sign).toBeLessThanOrEqual(0.5)
    expect(Math.abs(box.fromRow - boxes[0].fromRow), box.sign).toBeLessThanOrEqual(0.5)
    expect(Math.abs(box.fromText), box.sign).toBeLessThanOrEqual(0.5)
  }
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
})

test('every sign has one box and one middle in the phone’s leads, at 390', async ({ page }) => {
  await open(page, 390)
  await page.locator('.nav-work-rail').click()
  await settled(page.getByRole('dialog', { name: 'Live queue' }))
  const boxes = await signBoxes(page, '.side-panel-body')
  expect(boxes.length).toBeGreaterThanOrEqual(6)
  expectOneBox(boxes)
})
