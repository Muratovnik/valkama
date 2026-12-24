/**
 * Where the card or question queue cannot fit its tabs, the cut ends show a mouse action even
 * with the scrollbar hidden. Those actions sit beside the tabs and move only the strip. The way
 * back in the queue stands in the section's inset, where every row starts, and over no more than
 * half of the strip's faded start.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import {
  expectFadeOnCut,
  openCard,
  overrun,
  pressPoint,
  scrolled,
  SECTIONS,
  still,
  wordsUnderFade,
} from './cardTabsRow.ts'
import { inboxTab } from './inboxPage.ts'
import { requestedShot } from './keptShots.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

const NAMES = {
  en: { before: 'Show tabs to the left', after: 'Show tabs to the right' },
  ru: { before: 'Показать вкладки слева', after: 'Показать вкладки справа' },
} as const

// The actions must work without the scrollbar that a desktop pointer might otherwise use.
test.use({ launchOptions: { args: ['--hide-scrollbars'] } })

async function openQueue(page: Page, locale: keyof typeof NAMES) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { section } = await openKinds(page, [ofPurpose(null)], 320)
  // The numbers come with the reads and widen the tabs.
  await expect(inboxTab(section, 'news')).toHaveText(/ 0$/u)
  return {
    strip: section.locator('[data-choice-strip]'),
    frame: section.locator('[data-choice-strip-frame]'),
  }
}

type End = 'before' | 'after'

/** How far the strip's start fades (`--size-strip-fade`). */
const FADE = 32

const bounds = (locator: Locator) =>
  locator.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect)

/** The room the row takes along its line; how far down it stands is the section's to move. */
const roomOf = async (strip: Locator) => {
  const { left, right, height } = await bounds(strip)
  return { left, right, height }
}

async function scrollToEnd(
  button: Locator,
  strip: Locator,
  end: End,
  { count: tabCount, overFade = 0 }: { count: number; overFade?: number },
) {
  await expect(button).toBeInViewport({ ratio: 1 })
  await expect(button).toHaveAttribute('tabindex', '-1')
  const row = await roomOf(strip)
  const control = await bounds(button)
  expect(control.width).toBeGreaterThanOrEqual(24)
  expect(control.height).toBeGreaterThanOrEqual(24)
  expect(end === 'after' ? control.left : row.left).toBeGreaterThanOrEqual(
    end === 'after' ? row.right - 0.5 : control.right - overFade - 0.5,
  )

  for (let step = 0; step < tabCount && (await button.isVisible()); step += 1) {
    const position = await scrolled(strip)
    await button.click()
    await expect
      .poll(async () => ((await scrolled(strip)) - position) * (end === 'after' ? 1 : -1))
      .toBeGreaterThan(0)
    await still(strip)
  }
  await expect(button).toHaveCount(0)
  expect(await roomOf(strip), 'the row keeps the same room as its actions come and go').toEqual(row)
  await expectFadeOnCut(strip, end)
}

const surfaces = [
  {
    surface: 'card',
    wide: 1680,
    open: async (page: Page, locale: keyof typeof NAMES) => ({
      strip: await openCard(page, 390, locale),
      frame: page.locator('[data-choice-strip-frame]').filter({
        has: page.getByRole('tablist', {
          name: locale === 'ru' ? 'Разделы единицы работы' : 'Work item sections',
          exact: true,
        }),
      }),
    }),
    count: SECTIONS,
    overFade: 0,
  },
  { surface: 'queue', open: openQueue, count: 4, wide: 1280, overFade: FADE / 2 },
]

for (const locale of ['en', 'ru'] as const) {
  for (const { surface, open, count, wide, overFade } of surfaces) {
    test(`${surface} tabs in ${locale} show and scroll past a cut end with the scrollbar hidden`, async ({
      page,
    }) => {
      const { strip, frame } = await open(page, locale)
      const before = frame.getByRole('button', { name: NAMES[locale].before, exact: true })
      const after = frame.getByRole('button', { name: NAMES[locale].after, exact: true })
      const tabs = strip.getByRole('tab')
      await expect(frame).toHaveCount(1)
      await expect(tabs).toHaveCount(count)
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
      expect(await overrun(strip)).toBeGreaterThan(0)
      await expect(before).toHaveCount(0)
      await expect(after).toBeVisible()
      await requestedShot(page, `${surface}-${locale}-390-start`)

      await scrollToEnd(after, strip, 'after', { count })
      await expect(before).toBeVisible()
      await expect(tabs.first(), 'scrolling does not choose a tab').toHaveAttribute(
        'aria-selected',
        'true',
      )
      const { x, y } = await pressPoint(strip, count - 1)
      await page.mouse.click(x, y)
      await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
      expect(await wordsUnderFade(strip, tabs.last())).toEqual([])
      await requestedShot(page, `${surface}-${locale}-390-end`)

      await scrollToEnd(before, strip, 'before', { count, overFade })
      await expect(after).toBeVisible()
      await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')

      const width = wide
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => overrun(strip)).toBeLessThanOrEqual(0)
      await expect(before).toHaveCount(0)
      await expect(after).toHaveCount(0)
      await expect(strip).toHaveCSS('mask-image', 'none')
      expect(await wordsUnderFade(strip, tabs.last())).toEqual([])
      await requestedShot(page, `${surface}-${locale}-${width}`)
    })
  }
}
