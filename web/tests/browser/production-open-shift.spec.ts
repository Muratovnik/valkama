/**
 * Opening a section on slow answers: what is already drawn stays where it is. The workspace
 * box, the rail's lists and the board's bar each used to move once the context or the module
 * list answered, under a pointer already on its way to them. Agent decisions' table used to be
 * laid out as columns first and as blocks after, its heading growing over the rows.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { test } from './test.ts'

/** Below the 0.1 a browser calls good, and below what any one of the three moves cost. */
const STILL = 0.02
const LAG_MS = 300

interface Shift {
  node: string
  value: number
  from?: DOMRect
  to?: DOMRect
}

async function recordShifts(page: Page) {
  await page.addInitScript(() => {
    const seen: unknown[] = []
    Object.assign(globalThis, { layoutShifts: seen })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const { sources, value } = entry as PerformanceEntry & {
          sources: { currentRect: DOMRect; node: Node | null; previousRect: DOMRect }[]
          value: number
        }
        const [first] = sources
        seen.push({
          value,
          node: first?.node instanceof Element ? first.node.className : '',
          from: first?.previousRect,
          to: first?.currentRect,
        })
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
}

/** The shifts so far, once the frame that drew the last answer has been counted. */
const shifts = (page: Page) =>
  page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame += 1)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    return (globalThis as unknown as { layoutShifts: Shift[] }).layoutShifts
  })

const SECTIONS = [
  { name: 'the board', address: boardRoute({}), drawn: '.workspace-action' },
  {
    name: 'agent decisions',
    address: serializePlatformRoute({
      module_id: 'decisions',
      scope: { kind: 'global' },
      state: { period: 'weeks4' },
    }),
    drawn: '.decisions-table [data-event]',
  },
  { name: 'settings', address: '/modules/settings/global', drawn: '.module-settings' },
]

for (const width of [1440, 390]) {
  for (const { name, address, drawn } of SECTIONS) {
    test(`at ${width}px ${name} opens without moving what is drawn`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const decisions = decisionsDouble(decisionsBack(100, new Date(Date.now() - 60_000)))
      await installBackend(page, { decisions: (query) => decisions.read(query) })
      await recordShifts(page)
      await page.route('**/api/**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, LAG_MS))
        await route.fallback()
      })
      await page.goto(address)
      await expect(page.locator(drawn).first()).toBeVisible()
      const seen = await shifts(page)
      const total = seen.reduce((sum, shift) => sum + shift.value, 0)
      expect(total, JSON.stringify(seen)).toBeLessThan(STILL)
    })
  }
}
