/**
 * The head of an open card on every frame a step takes: what it says, where its tabs stand and
 * whether a wait is painted, so a test can tell a head that moves or empties between two ends
 * that are right.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

/** What stood where on each frame `act` took, and for a few frames after it. */
export async function framesOfHead(
  page: Page,
  act: (waitForPaint: () => Promise<void>) => Promise<unknown>,
) {
  const sampler = await page.evaluateHandle(() => {
    const frames: {
      facts: boolean
      name: string | null
      reference: number | null
      tabs: number | null
      waiting: boolean
    }[] = []
    let running = true
    const sample = () => {
      if (!running) return
      // What was painted: a part held at no opacity stands nowhere to the reader.
      // eslint-disable-next-line unicorn/consistent-function-scoping -- this runs in the page
      const shown = (selector: string) => {
        const node = document.querySelector(`[data-workspace-card]:not([inert] *) ${selector}`)
        return node?.checkVisibility({ opacityProperty: true }) ? node : null
      }
      frames.push({
        facts: shown('.card-facts-block') !== null,
        name: shown('.drawer-frame-name')?.textContent ?? null,
        reference: shown('.head-reference')?.getBoundingClientRect().x ?? null,
        tabs: shown('.drawer-frame-tabs')?.getBoundingClientRect().y ?? null,
        waiting: shown('[data-part="wait-mark"]') !== null,
      })
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    return {
      paintedWaits: () => frames.filter((frame) => frame.waiting).length,
      stop: () =>
        new Promise<typeof frames>((done) => {
          let left = 12
          const count = () => {
            left -= 1
            if (left > 0) {
              requestAnimationFrame(count)
              return
            }
            running = false
            done(frames)
          }
          requestAnimationFrame(count)
        }),
    }
  })
  await act(async () => {
    await expect
      .poll(() => sampler.evaluate((running) => running.paintedWaits()))
      .toBeGreaterThan(5)
  })
  return sampler.evaluate((running) => running.stop())
}

/** The places a part stood in over the frames, each once, to a whole pixel. */
export const placesOf = (values: (number | null)[]) => [
  ...new Set(values.filter((value) => value !== null).map((value) => Math.round(value))),
]
