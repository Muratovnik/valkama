import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { EVIDENCE_REFS } from './served/cardParts.ts'
import { test } from './test.ts'

async function evidence(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page, { card: (read) => ({ ...read, refs: EVIDENCE_REFS }) })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const drawer = page.locator('.drawer')
  await drawer.getByRole('tab', { name: 'Relations', exact: true }).click()
  return drawer.locator('[data-section="refs"]')
}

test('a labelled evidence URL opens its saved address and an unsupported URL is text', async ({
  page,
  context,
}) => {
  const panel = await evidence(page, 1280)
  const [named, bare, unsupported] = EVIDENCE_REFS
  const link = panel.getByRole('link', { name: named.label, exact: true })
  await expect(link).toHaveAttribute('href', named.value)
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(panel.getByRole('link', { name: bare.value, exact: true })).toHaveAttribute(
    'href',
    bare.value,
  )
  await expect(panel.getByText(unsupported.label, { exact: true })).toBeVisible()
  await expect(panel.getByRole('link', { name: unsupported.label, exact: true })).toHaveCount(0)

  await context.route(named.value, (route) =>
    route.fulfill({ contentType: 'text/plain', body: 'Synthetic build receipt' }),
  )
  const popup = page.waitForEvent('popup')
  await link.click()
  const opened = await popup
  await expect(opened).toHaveURL(named.value)
  await expect(opened.locator('body')).toHaveText('Synthetic build receipt')
  await opened.close()
})
