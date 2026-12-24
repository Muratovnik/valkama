/**
 * In a window too short for the field the graph's section scrolls, and with a scrollbar drawn its
 * bar and its canvas still end on the edge of the workspace's head: the scrollbar's 10px once came
 * out of them, and both stood that much short of the head's button at 1280×360, 844×340, 600×400
 * and 390×300. Where nothing scrolls, and where the browser draws no scrollbar, no room is made.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { test } from './test.ts'

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

const edges = (page: Page) =>
  page.evaluate(() => {
    const right = (selector: string) =>
      (document.querySelector(selector) as Element).getBoundingClientRect().right
    const section = document.querySelector<HTMLElement>('.graph') as HTMLElement
    return {
      scrollbar: section.offsetWidth - section.clientWidth,
      bar: right('.graph-bar') - right('.workspace-head'),
      canvas: right('.graph-canvas') - right('.workspace-head'),
    }
  })

for (const [width, height, scrolls] of [
  [1280, 360, true],
  [844, 340, true],
  [600, 400, true],
  [390, 300, true],
  [1280, 900, false],
] as const)
  test(`the graph ends on the head's edge at ${width}×${height}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', ({ message }) => errors.push(message))
    await page.setViewportSize({ width, height })
    await installBackend(page)
    await page.goto(graphRoute({}))
    await expect(page.locator('.graph-canvas [data-id]').first()).toBeAttached()
    await expect
      .poll(async () => {
        const { bar, canvas } = await edges(page)
        return Math.max(Math.abs(bar), Math.abs(canvas))
      })
      .toBeLessThanOrEqual(0.5)
    const { scrollbar } = await edges(page)
    expect(scrollbar > 0, 'a scrollbar is drawn').toBe(scrolls)
    expect(errors).toEqual([])
  })
