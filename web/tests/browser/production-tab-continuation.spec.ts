/**
 * Where the card or question queue cannot fit its tabs, the cut ends show a mouse action even
 * with the scrollbar hidden. Those actions sit beside the tabs and move only the strip.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import {
  expectFadeOnCut,
  openCard,
  overrun,
  pressPoint,
  scrolled,
  still,
  wordsUnderFade,
} from './cardTabsRow.ts'
import { requestedShot } from './keptShots.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

const NAMES = {
  en: { before: 'Show tabs to the left', after: 'Show tabs to the right' },
  ru: { before: 'Показать вкладки слева', after: 'Показать вкладки справа' },
} as const

// The actions must work without the scrollbar that a desktop pointer might otherwise use.
test.use({ launchOptions: { args: ['--hide-scrollbars'] } })

/** A wide screen still caps the dialog. Four kinds fit there, six need another scroll. */
async function openQueue(page: Page, locale: keyof typeof NAMES, long = false) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { dialog } = await openKinds(
    page,
    [
      ofPurpose(null),
      ofPurpose('task'),
      ofPurpose('condition'),
      ofPurpose('cancel'),
      ...(long ? [ofPurpose('confirm'), ofPurpose('return')] : []),
    ],
    390,
  )
  const panel = dialog.getByRole('tabpanel', {
    name: locale === 'ru' ? 'Вопросы' : 'Questions',
    exact: true,
  })
  return {
    strip: panel.locator('[data-choice-strip]'),
    frame: panel.locator('[data-choice-strip-frame]'),
  }
}

type End = 'before' | 'after'

const bounds = (locator: Locator) =>
  locator.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect)

async function scrollToEnd(button: Locator, strip: Locator, end: End, tabCount: number) {
  await expect(button).toBeInViewport({ ratio: 1 })
  await expect(button).toHaveAttribute('tabindex', '-1')
  const row = await bounds(strip)
  const control = await bounds(button)
  expect(control.width).toBeGreaterThanOrEqual(24)
  expect(control.height).toBeGreaterThanOrEqual(24)
  expect(end === 'after' ? control.left : row.left).toBeGreaterThanOrEqual(
    end === 'after' ? row.right - 0.5 : control.right - 0.5,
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
  expect(await bounds(strip), 'the row keeps the same room as its actions come and go').toEqual(row)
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
    count: 5,
  },
  { surface: 'queue', open: openQueue, count: 5, wide: 1280 },
]

for (const locale of ['en', 'ru'] as const) {
  test(`all seven queue tabs in ${locale} stay reachable in a capped dialog after resize`, async ({
    page,
  }) => {
    const { strip, frame } = await openQueue(page, locale, true)
    const tabs = strip.getByRole('tab')
    const dialog = page.getByRole('dialog')
    const mode = dialog.locator('.request-toolbar').getByRole('radiogroup')
    await expect(mode).toBeVisible()
    const before = frame.getByRole('button', { name: NAMES[locale].before, exact: true })
    const after = frame.getByRole('button', { name: NAMES[locale].after, exact: true })
    await expect(tabs).toHaveCount(7)
    const phone = await bounds(strip)
    await scrollToEnd(after, strip, 'after', 7)
    await tabs.last().click()
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.locator('.request-card')).toHaveCount(1)
    await expect(dialog.locator('.request-navigator')).toHaveCount(0)
    await expect(mode).toHaveCount(0)
    const total = dialog.locator('.request-status')
    await expect(total).toHaveText(
      locale === 'ru' ? 'Всего в очереди · 6' : 'In the whole queue: 6',
    )
    await expect(total).toHaveCSS('clip-path', 'none')
    await expect(dialog.locator('.request-toolbar [aria-haspopup="menu"]')).toHaveCount(0)
    await scrollToEnd(before, strip, 'before', 7)
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect
      .poll(() => strip.evaluate((node) => node.getBoundingClientRect().width))
      .toBeGreaterThan(phone.width)
    await expect(before).toBeVisible()
    await expect(after).toHaveCount(0)
    expect(await overrun(strip)).toBeGreaterThan(0)
    await expectFadeOnCut(strip, 'wider dialog with more to the left')
    expect(await wordsUnderFade(strip, tabs.last())).toEqual([])
    await scrollToEnd(before, strip, 'before', 7)
    await scrollToEnd(after, strip, 'after', 7)
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  })

  for (const { surface, open, count, wide } of surfaces) {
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

      await scrollToEnd(after, strip, 'after', count)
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

      await scrollToEnd(before, strip, 'before', count)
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
