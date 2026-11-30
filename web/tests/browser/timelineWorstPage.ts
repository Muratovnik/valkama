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

/** How many stretches thinner than a pixel of each height a walk along the main track takes. */
export const THIN_WALKS = { full: 3, low: 6 }

/** How far from the field's ends a walked stretch stands: its ring stays inside the lane. */
const CLEAR_OF_ENDS = 8

/**
 * The main track's first stretches thinner than a pixel of each height, clear of the field's
 * ends, each with the stop before it, from which → walks to it.
 */
export async function thinWalks(page: Page) {
  const stops = await page
    .locator('tr[data-id="main"] svg[data-kind="states"] rect.lane-mark[tabindex]')
    .evaluateAll((all) =>
      all.map((mark) => ({
        end: Number(mark.closest('svg')?.getAttribute('width')),
        folded: (mark as SVGElement).dataset.folded !== undefined,
        height: (mark as SVGElement).dataset.height ?? '',
        index: Number((mark as SVGElement).dataset.stretch),
        x: Number(mark.getAttribute('x')),
      })),
    )
  const clear = (stop: (typeof stops)[number]) =>
    stop.x >= CLEAR_OF_ENDS && stop.x <= stop.end - CLEAR_OF_ENDS
  const thin = stops.flatMap((stop, at) =>
    stop.folded && at > 0 && clear(stop)
      ? [{ from: stops[at - 1]?.index ?? 0, height: stop.height, to: stop.index }]
      : [],
  )
  return (['low', 'full'] as const).flatMap((height) =>
    thin.filter((walk) => walk.height === height).slice(0, THIN_WALKS[height]),
  )
}
