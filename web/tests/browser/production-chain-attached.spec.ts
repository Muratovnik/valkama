/**
 * A card of an attached store, whose chain the chain read cannot reach: it asks for none,
 * shows no chain on a task, which has nothing to say there is one, and on a goal, which
 * holds work, its Chain says where the chain is read.
 */
import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { showChain } from './chainFixtures.ts'
import { attachedSpaceRef, attachedWorkItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

test('an attached store item asks for no chain, and as a goal says where it is read', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 1000 })
  let goal = false
  await installBackend(page, {
    includeAttachedDuplicate: true,
    card: (read) => ({ ...read, kind: goal ? 'goal' : 'task' }),
  })
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/planning/work-item/chain')) asked.push(request.url())
  })
  const attached = serializePlatformRoute({
    module_id: 'planning',
    scope: { kind: 'space', space_ref: attachedSpaceRef },
    entity: planningWorkItemEntity(attachedWorkItemRef),
  })
  // A task cannot be known to have a chain, so its Relations holds no chain.
  await page.goto(attached)
  const tabs = page.locator('.drawer .inspector-tabs')
  await expect(tabs.getByRole('tab', { name: 'Relations', exact: true })).toBeVisible()
  await tabs.getByRole('tab', { name: 'Relations', exact: true }).click()
  await expect(page.locator('.drawer [data-section="chain"]')).toHaveCount(0)
  goal = true
  await page.reload()
  await showChain(page)
  const section = page.locator('.drawer [data-section="chain"]')
  await expect(section).toBeVisible()
  await expect(section.locator('.data-empty')).toHaveText(
    'The chain is available only for work items of the primary store.',
  )
  await page.locator('.drawer').screenshot(shot(info, 'chain-attached-390.png'))
  expect(asked).toEqual([])
})
