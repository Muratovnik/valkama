import { expect } from '@playwright/test'
import type { Page, ViewportSize } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import type { BackendOptions } from './backend.ts'
import { frames } from './frames.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'

const card = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

/** Open the fixture card with its data and the reduced drawer transition settled. */
export async function openMeasuredCard(
  page: Page,
  viewport: ViewportSize,
  backend?: BackendOptions,
  afterBackend?: () => Promise<unknown>,
) {
  await page.setViewportSize(viewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await installBackend(page, backend)
  // Routes registered later answer before the backend defaults.
  await afterBackend?.()
  await page.goto(card)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await frames(drawer)
  return drawer
}
