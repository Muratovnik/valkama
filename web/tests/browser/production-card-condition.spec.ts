/**
 * Work put off until a condition Valkama checks, asked about at the «i» after its state: what it
 * waits for, what stands there now, the latest day and why. Its one press takes the condition off
 * after a question, in the same panel: an answer to it, either one, leaves the panel open with the
 * keyboard inside it, so what the press came to is read where it was asked.
 */
import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import card from '../fixtures/server/card-deferred-when.json' with { type: 'json' }
import { installBackend } from './backend.ts'
import { motionsEnded } from './frames.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { closingSpace, deferredCard } from './served/closing.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const { when } = card.state.payload.work_item.deferred
const NAME = 'Waits: when npm has made-up 27.0.0 or newer'

for (const width of [1280, 390]) {
  test(`a condition is asked about and taken off at the state's «i», at ${width}px`, async ({
    page,
  }) => {
    let waits: object = { when }
    await page.setViewportSize({ width, height: 800 })
    await installBackend(page, {
      space: closingSpace,
      card: (read) => deferredCard(read, waits),
    })
    const sent: unknown[] = []
    await page.route('**/api/planning/work-item/apply', async (route) => {
      sent.push(route.request().postDataJSON())
      waits = { when: null }
      await route.fulfill({ json: {} })
    })
    await page.goto(CARD)
    const drawer = page.locator('.drawer')
    const state = drawer.locator('[data-fact="state"]')
    await expect(state.getByRole('button', { name: NAME })).toBeVisible()
    await motionsEnded(drawer)

    await state.getByRole('button', { name: NAME }).click()
    const panel = page.getByRole('dialog', { name: NAME })
    await expect(panel.locator('[data-put-off="line"]')).toContainText(`${NAME} · now 26.19.0`)
    await expect(panel.locator('[data-put-off="reason"]')).toHaveText('After the release')
    const press = panel.getByRole('button', { name: 'Stop waiting:' })
    await press.press('Enter')
    const keep = panel.getByRole('button', { name: 'Keep it' })
    await expect(keep).toBeFocused()
    await expect(panel).toBeInViewport({ ratio: 1 })
    await keep.press('Enter')
    await expect(keep).toHaveCount(0)
    await expect(press).toBeFocused()
    expect(sent).toEqual([])

    await press.press('Enter')
    await panel.getByRole('button', { name: 'Stop waiting', exact: true }).click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ defer: { until: '2099-01-02T00:00:00Z' } })
    const now = page.getByRole('dialog', { name: 'Put off until January 2, 2099' })
    await expect(now.getByRole('button')).toHaveCount(0)
    await expect(now.locator('[data-put-off="line"]')).toHaveText(
      'Put off until January 2, 2099 · then back to work',
    )
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Put off until' })).toHaveCount(0)
    await expect(drawer).toBeVisible()
  })
}
