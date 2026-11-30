/**
 * The worst case of the timeline's tracks (`timelineWorstFixtures.ts`) as its specs open it: the
 * widths and languages each is looked at in, the harness's `case=worst` opened at one of them,
 * and a zoom by the keyboard about the main track's first stretch.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

/** The widths of the analytics page's layouts, and the height each is looked at with. */
export const WIDTHS = [
  { height: 800, width: 1280 },
  { height: 768, width: 1024 },
  { height: 800, width: 760 },
  { height: 800, width: 620 },
  { height: 844, width: 390 },
]

/** Each width in Russian, and the widest and the narrowest in English as well. */
export const CELLS = [
  ...WIDTHS.map((size) => ({ lang: 'ru' as const, size })),
  { lang: 'en', size: WIDTHS[0] },
  { lang: 'en', size: WIDTHS[4] },
] as const

/** The worst case at a size and in a language, once its main lane has measured its width. */
export async function open(page: Page, size: { height: number; width: number }, lang: string) {
  await page.setViewportSize(size)
  await page.goto(`/tests/browser/harness.html?surface=timeline&case=worst&lang=${lang}`)
  await expect(page.locator('figure[data-state="ready"]')).toBeVisible()
  await expect(page.locator('tr[data-id="main"] svg[data-kind]')).not.toHaveAttribute('width', '0')
}

/** Zoom in about the main track's first stretch by a factor of two. */
export async function zoomIn(page: Page) {
  const slider = page.locator('[data-region="frame"]')
  const before = (await slider.getAttribute('aria-valuetext')) ?? ''
  await page.locator(':focus').press('+')
  // The zoom is drawn once the overview's frame says the narrower part it shows.
  await expect(slider).not.toHaveAttribute('aria-valuetext', before)
}
