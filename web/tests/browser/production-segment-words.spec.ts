/**
 * A segment's words against its room (DESIGN.md, Segmented choice and One-line labels), on
 * Settings → Participation, the page with the most rows of segments: the sets over the section
 * and a choice in every row, in each language. A wrapped row's column on a phone can be narrower
 * than its longest words, and kept on one line and uncut they ran past their segment's edge.
 * Every segment keeps its words inside its room at every width; where its column cuts them they
 * end in an ellipsis and are whole in its hint.
 *
 * The spec draws the scrollbars, as a desktop's screen does: a scrollbar the panel draws takes
 * room the window would give the words.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { participationDouble } from '../support/participationDouble.ts'
import { installBackend } from './backend.ts'
import { dataScopeId, shellSpaceFor } from './planningFixtures.ts'
import { test } from './test.ts'

// Playwright hides scrollbars; the settings panel's own takes room a desktop's screen gives it.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

const KEY = 'MAIN'
const WIDTHS = [1440, 1024, 620, 390, 320, 256] as const

/** Settings → Participation in a space, listed by the shell's context. */
async function open(page: Page, locale: 'en' | 'ru') {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  const space = { data_scope_id: dataScopeId, space_key: KEY }
  await installBackend(page, { contextSpaces: [shellSpaceFor(space)] })
  const double = participationDouble()
  await page.route(
    (url) => url.pathname === '/api/planning/participation',
    (route) => route.fulfill({ json: double.read(KEY) }),
  )
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: { kind: 'space', space_ref: space },
      state: { section: 'participation' },
    }),
  )
  await expect(page.locator('[data-participation-row="set"]')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

/** Each segment of the page: whether its words stand inside its room, are cut, and how. */
const segmentWords = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"]')].map((segment) => {
      // A custom option can put the ellipsis and the hint on its label inside the tab.
      const anchor = segment.querySelector<HTMLElement>('[data-tooltip-kind="clipped"]') ?? segment
      const box = segment.getBoundingClientRect()
      const style = getComputedStyle(segment)
      const start = box.left + Number.parseFloat(style.paddingLeft)
      const end = box.right - Number.parseFloat(style.paddingRight)
      let [left, right, laid] = [Infinity, -Infinity, 0]
      let ellipsis = true
      // The tab can also contain a separate, visually hidden accessible name.
      const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const drawn = range.getBoundingClientRect()
        let [from, to] = [drawn.left, drawn.right]
        let clip: Element | null = null
        // What the boxes that hide their overflow, up to the segment, show of the words.
        for (let at = node.parentElement; at && segment.contains(at); at = at.parentElement) {
          const overflow = getComputedStyle(at).overflowX
          if (overflow !== 'hidden' && overflow !== 'clip') continue
          const shown = at.getBoundingClientRect()
          from = Math.max(from, shown.left)
          to = Math.min(to, shown.right)
          clip ??= at
        }
        left = Math.min(left, from)
        right = Math.max(right, to)
        laid += drawn.width
        if (to - from < drawn.width - 0.5)
          ellipsis &&= clip !== null && getComputedStyle(clip).textOverflow === 'ellipsis'
      }
      return {
        text: anchor.textContent?.trim() ?? '',
        inside: left >= start - 0.5 && right <= end + 0.5,
        cut: right - left < laid - 0.5,
        ellipsis,
        hint: anchor.dataset.tooltip ?? null,
        hintKind: anchor.dataset.tooltipKind ?? null,
      }
    }),
  )

/** Every segment whose words run past its room, or are cut but by an ellipsis whole in its hint. */
async function wordMisses(page: Page) {
  const segments = await segmentWords(page)
  return segments.length === 0
    ? ['no segment drawn']
    : segments
        .filter(
          (one) =>
            !one.inside ||
            (one.cut && !(one.ellipsis && one.hint === one.text && one.hintKind === 'clipped')),
        )
        .map((one) => JSON.stringify(one))
}

/**
 * Two frames drawn: a row that wraps works its columns out as the resize is drawn
 * (`useSegmentColumns`), so a read before that frame sees the room the last width gave.
 */
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()))
      }),
  )

for (const locale of ['en', 'ru'] as const)
  test(`every segment keeps its words inside its room at every width in ${locale}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await open(page, locale)
    // The sets are the longest words here: found first, so that no width is checked without them.
    const sets = page.locator('[data-participation-row="set"]').getByRole('radio')
    await expect(sets).toHaveCount(4)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1000 })
      await drawn(page)
      await expect(sets).toHaveCount(4)
      await expect
        .poll(() => wordMisses(page), { message: `${width}px`, timeout: 10_000 })
        .toEqual([])
    }
  })
