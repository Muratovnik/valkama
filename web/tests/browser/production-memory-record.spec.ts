/** A slow, long record remains readable within its own dialog on either screen. */
import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { deferred } from '../fixtures/workItem.ts'
import { installBackend } from './backend.ts'
import { requestedShot } from './keptShots.ts'
import { watchLoading } from './loadingWatch.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { memoryCard, memoryRecord } from './served/cards.ts'
import { test } from './test.ts'

for (const width of [390, 1440]) {
  test(`open the text from the Memory tab and return to the same attachment at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await page.route('**/api/modules/planning/work-item?*', (route) =>
      route.fulfill({ json: memoryCard }),
    )
    const release = deferred<void>()
    await page.route('**/api/memory/record?*', async (route) => {
      await release.promise
      await route.fulfill({ json: memoryRecord })
    })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      }),
    )
    await page.getByRole('tab', { name: /Memory/iu }).click()
    const link = page.getByRole('button', { name: memoryRecord.id, exact: true })
    await expect(link).toBeVisible()
    const sampled = await watchLoading(page)
    await link.click()
    const panel = page.getByRole('dialog', { name: 'Memory', exact: true })
    await expect(panel).toContainText('Release decision')
    await expect
      .poll(async () => {
        const { spans } = await sampled()
        return spans.length
      })
      .toBeGreaterThan(0)
    release.resolve()
    const body = panel.locator('[data-part="dialog-body"]')
    await expect(body).toContainText(memoryRecord.text)
    const bounds = await body.evaluate((node) => ({
      across: node.scrollWidth - node.clientWidth,
      down: node.scrollHeight - node.clientHeight,
    }))
    expect(bounds.across).toBeLessThanOrEqual(1)
    expect(bounds.down).toBeGreaterThan(0)
    await requestedShot(page, `memory-${width}`)
    // Text in the DOM can still sit under the dialog edge. Read past the long unbroken word.
    await body.evaluate((node) => {
      node.scrollTop = node.scrollHeight
    })
    await expect(body.getByText(/attached by writer/u)).toBeInViewport({ ratio: 1 })
    const text = body.getByText(memoryRecord.text, { exact: true })
    const lastLineReached = await text.evaluate((copy) => {
      const range = document.createRange()
      range.selectNodeContents(copy)
      const last = Array.from(range.getClientRects()).at(-1)
      return (
        last !== undefined &&
        copy.contains(document.elementFromPoint(last.x + last.width / 2, last.y + last.height / 2))
      )
    })
    expect(lastLineReached).toBe(true)
    await requestedShot(page, `memory-end-${width}`)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(link).toBeFocused()
  })
}
