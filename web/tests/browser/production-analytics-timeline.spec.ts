/**
 * The timeline of a conversation with more tracks than the window holds, on the Analytics page.
 * What a reader is promised as it scrolls: no row shows above the head it passes under, and every
 * row that comes into sight has its lane drawn, the ones far below only once they come near. The
 * page's own box is laid out once, so a change that leaves the page's size alone does not send
 * what fills it through another layout (`ModuleFrame`).
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { value } from '../fixtures/analytics.ts'
import { NOW, openPanel, pageAt, serve } from './analyticsPage.ts'
import { serveManyTracks, SESSION, TRACKS } from './served/analyticsTracks.ts'
import { test } from './test.ts'

test.use({ timezoneId: 'UTC' })

const lanes = (page: Page) => page.locator('tr[data-id] svg[data-kind="states"]')
const marks = (page: Page, at: number) => lanes(page).nth(at).locator('[data-mark], .lane-mark')

async function openTracks(page: Page, size: { height: number; width: number }) {
  await serve(page, [
    {
      at: new Date(NOW.getTime() - 3_600_000),
      group: { executor: { ...value(SESSION), title: 'Light the pier' } },
      spend: { seconds: 1800 },
    },
  ])
  await serveManyTracks(page)
  await page.setViewportSize(size)
  await openPanel(page, pageAt({ by: 'timeline', period: 'today', open: 'section' }))
  await expect(lanes(page)).toHaveCount(TRACKS)
  await expect(marks(page, 0)).not.toHaveCount(0)
}

/** What stands on the page from the panel's top edge to the head's end, by where it was read. */
const rowsAboveHeadsEnd = (page: Page) =>
  page.locator('[data-region="head"]').evaluate((head) => {
    const panel = head.closest('.analytics-panel')
    if (!panel) throw new Error('No panel')
    const { bottom, left, width } = head.getBoundingClientRect()
    const top = panel.getBoundingClientRect().top
    const seen: string[] = []
    let read = 0
    for (let y = top + 1; y < bottom; y += 2)
      for (const share of [0.05, 0.2, 0.5, 0.9]) {
        read += 1
        const row = document.elementFromPoint(left + width * share, y)?.closest('tr[data-id]')
        if (row) seen.push(`${(row as HTMLElement).dataset.id} at ${Math.round(y - top)}`)
      }
    return { read, seen }
  })

for (const size of [
  { height: 720, width: 1440 },
  { height: 844, width: 390 },
]) {
  test(`at ${size.width} px no row shows above the head it passes under`, async ({ page }) => {
    await openTracks(page, size)
    const panel = page.locator('.analytics-panel')
    for (const depth of [300, 307, 611]) {
      await panel.evaluate((box, to) => box.scrollTo(0, to), depth)
      const { read, seen } = await rowsAboveHeadsEnd(page)
      expect(read).toBeGreaterThan(40)
      expect(seen).toEqual([])
    }
  })
}

test('a lane is drawn as its row comes near, by the wheel and by the keyboard', async ({
  page,
}) => {
  await openTracks(page, { height: 720, width: 1440 })
  await expect(marks(page, TRACKS - 1)).toHaveCount(0)

  await page.locator('.analytics-panel').hover()
  await page.mouse.wheel(0, 700)
  // Every row in sight has its lane, wherever the wheel stops.
  await expect
    .poll(() =>
      page.locator('.analytics-panel').evaluate((panel) => {
        const { bottom, top } = panel.getBoundingClientRect()
        const inSight = [...panel.querySelectorAll('tr[data-id]')].filter((row) => {
          const at = row.getBoundingClientRect()
          return at.bottom > top && at.top < bottom
        })
        const empty = inSight.filter((row) => !row.querySelector('.lane-mark, [data-mark]'))
        return { empty: empty.length, many: inSight.length > 10 }
      }),
    )
    .toEqual({ empty: 0, many: true })

  await page.locator('tr[data-id]').nth(20).focus()
  await page.keyboard.press('End')
  await expect(page.locator('tr[data-id]').last()).toBeFocused()
  await expect(marks(page, TRACKS - 1)).not.toHaveCount(0)
})

test('a change that leaves the page’s size alone lays out only itself', async ({ page }) => {
  await openTracks(page, { height: 720, width: 1440 })
  /** What forty layouts cost, each after the part's own length has changed. */
  const cost = (selector: string, property: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((part: HTMLElement, name) => {
        const from = performance.now()
        for (let step = 0; step < 40; step += 1) {
          part.style.setProperty(name, `${1 + (step % 2) * 2}px`)
          part.getBoundingClientRect()
        }
        const took = performance.now() - from
        part.style.removeProperty(name)
        return took
      }, property)
  const whole = await cost('.workspace-panel', 'padding-inline-end')
  const small = await cost('.analytics-refresh', 'padding-block-end')
  // Both are read on one page one after the other, so a busy machine slows them alike.
  expect(whole).toBeGreaterThan(0)
  expect(small).toBeLessThan(whole / 4)
})
