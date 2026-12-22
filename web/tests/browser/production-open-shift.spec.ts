/**
 * Opening a section on slow answers: what is already drawn stays where it is. The workspace
 * box, the rail's lists and the board's bar each used to move once the context or the module
 * list answered, under a pointer already on its way to them. Agent decisions' table used to be
 * laid out as columns first and as blocks after, its heading growing over the rows, and Analytics'
 * bar on one line first and on two after, the page under it a row lower.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { goalRow, volumesAnswer } from '../support/volumesDouble.ts'
import { pageAt, serve } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { spaceScope } from './planningFixtures.ts'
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

const WIDTHS = [1440, 390]

/** What every section but Analytics, whose double is its own, is read from. */
async function answer(page: Page) {
  const decisions = decisionsDouble(decisionsBack(100, new Date(Date.now() - 60_000)))
  await installBackend(page, { decisions: (query) => decisions.read(query) })
  const goals = Array.from({ length: 30 }, (_, index) =>
    goalRow({ reference: `MAIN-${index + 1}`, title: `Goal number ${index + 1}` }),
  )
  await page.route('**/api/planning/volumes?*', (route) =>
    route.fulfill({ json: volumesAnswer({ goals }) }),
  )
}

interface Section {
  address: string
  /** What stands on the page once its answers have come. */
  drawn: string
  name: string
  widths?: readonly number[]
  answers?: (page: Page) => Promise<unknown>
}

const SECTIONS: readonly Section[] = [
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
  {
    name: 'volumes',
    address: serializePlatformRoute({ module_id: 'volumes', scope: spaceScope }),
    drawn: '.volumes-goals tr[data-reference]',
  },
  { name: 'settings', address: '/modules/settings/global', drawn: '.module-settings' },
  {
    name: 'analytics',
    // Under the rail's width the overview stands only once it is opened.
    address: pageAt({ open: 'section' }),
    drawn: '.overview-cards .ranked-line',
    answers: (page) => serve(page),
    // At 1024px its bar has two rows, which it has at neither of the others.
    widths: [...WIDTHS, 1024],
  },
]

for (const { name, address, drawn, answers = answer, widths = WIDTHS } of SECTIONS) {
  for (const width of widths) {
    test(`at ${width}px ${name} opens without moving what is drawn`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await answers(page)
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
