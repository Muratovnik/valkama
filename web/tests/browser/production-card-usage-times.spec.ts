/**
 * The two times of an item's work on its card, measured in the real app at 1440 and 1024
 * pixels. The oracle is the requirement (`DESIGN.md`): the line names the time on the clock and,
 * where agents worked side by side, the agents' time beside it, each fact whole on one line
 * inside the line's room, none clipped. Each run prints what it measured.
 */
import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { richUsage, usageAnswer } from '../fixtures/usage.ts'
import { record } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

for (const width of [390, 720, 1024, 1280, 1440])
  test(`at ${width}px both times stand whole, aligned with their names`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await page.route('**/api/planning/work-item/usage?*', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(usageAnswer(richUsage())),
      }),
    )
    await page.goto(CARD)
    await page
      .locator('.drawer')
      .getByRole('tab', { name: /^(?:Analytics|Аналитика)$/u })
      .click()
    const line = page.locator('.drawer .usage-line')
    await expect(line.locator('[data-fact="agents"]')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const facts = await line.evaluate((element) => {
      const room = element.querySelector('.usage-facts')?.getBoundingClientRect()
      return [...element.querySelectorAll<HTMLElement>('[data-fact]')].map((fact) => {
        const label = fact.querySelector<HTMLElement>('.metric-label')
        const value = fact.querySelector<HTMLElement>('.metric-value')
        if (!label || !value) throw new Error(`Incomplete reading: ${fact.dataset.fact}`)
        const words = document.createRange()
        words.selectNodeContents(value)
        const box = words.getBoundingClientRect()
        return {
          fact: fact.dataset.fact,
          text: fact.textContent,
          name: label.textContent,
          top: value.getBoundingClientRect().top,
          left: label.getBoundingClientRect().left,
          offset: Math.abs(value.getBoundingClientRect().left - label.getBoundingClientRect().left),
          inside: Boolean(room && box.left >= room.left - 0.5 && box.right <= room.right + 0.5),
          lines: Math.round(box.height / Number.parseFloat(getComputedStyle(value).lineHeight)),
        }
      })
    })
    await record(info, `usage line ${width}`, facts)
    expect(facts.map((one) => one.fact)).toEqual(['time', 'agents', 'cost', 'tokens'])
    expect(facts.map((one) => one.name?.trim())).toEqual([
      'Time spent',
      'Agent time',
      'Cost',
      'New tokens',
    ])
    expect(facts[0].top).toBe(facts[1].top)
    expect(facts[2].top).toBe(facts[3].top)
    const columns = facts.filter((one) => one.top === facts[0].top).length
    expect([2, 4]).toContain(columns)
    expect(facts.map((one) => one.left)).toEqual(facts.map((_, i) => facts[i % columns].left))
    for (const one of facts) {
      expect(one.offset, `${one.fact} aligned with its label`).toBeLessThanOrEqual(0.5)
      expect(one.inside, `${one.fact} inside the line`).toBe(true)
      expect(one.lines, `${one.fact} on one line`).toBe(1)
    }
    await expectNoSilentClipping(page, `usage line at ${width}px`, '.drawer .usage-line')
  })
