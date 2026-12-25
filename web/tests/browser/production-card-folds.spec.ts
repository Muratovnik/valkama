/**
 * The card's lists are put away by their headings, in the built app: the count stays, what stood
 * under the list comes up, the next card opens as the reader left the last one, and whatever leads
 * into a list put away brings it back.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { identity, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const STEPS = ['The route answers', 'The table keeps its order', 'The page says what it waits for']
const checklist = STEPS.map((text, index) => ({
  id: identity(910 + index),
  text,
  done: index === 0,
  claimed_by: '',
  done_by: index === 0 ? 'codex' : '',
  by_previous_holder: false,
}))

/** The card of a task with three conditions, at its own address. */
async function openCard(page: Page) {
  await installBackend(page)
  await page.route('**/api/modules/planning/work-item?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const other = query.get('reference') !== workItemRef.reference || query.get('brief') === 'true'
    const json = itemAnswer(spaceScope, workItemRef, { ...workItem, checklist })
    return other ? route.fallback() : route.fulfill({ json })
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const drawer = page.locator('.drawer')
  await expect(drawer.getByText(STEPS[0] ?? '', { exact: true })).toBeVisible()
  return drawer
}

for (const width of [1440, 390])
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: width === 390 })

    test('a list of the card is put away by its heading, on this card and the next', async ({
      page,
    }) => {
      const drawer = await openCard(page)
      const conditions = drawer.locator('[data-section="checklist"]')
      const heading = conditions.getByRole('button', { name: /^Conditions/u })
      const talk = drawer.locator('.discussion')
      await expect(heading).toHaveAttribute('aria-expanded', 'true')
      const list = await conditions.locator('.checklist').boundingBox()
      const before = await talk.boundingBox()

      await heading.click()
      await expect(heading).toHaveAttribute('aria-expanded', 'false')
      await expect(conditions.getByText(STEPS[0] ?? '', { exact: true })).toBeHidden()
      // What the list came to is still said, and what stood under it takes its place.
      await expect(heading).toContainText('1/3 done')
      const risen = async () => {
        const now = await talk.boundingBox()
        return (before?.y ?? 0) - (now?.y ?? 0)
      }
      await expect.poll(risen).toBeGreaterThanOrEqual(list?.height ?? Number.NaN)
      await expect(heading.locator('svg')).toHaveCSS('opacity', '1')

      // Any card opened later stands as this one was left, and a second press undoes it.
      await page.reload()
      await expect(heading).toHaveAttribute('aria-expanded', 'false')
      await heading.click()
      await expect(conditions.getByText(STEPS[0] ?? '', { exact: true })).toBeVisible()
      await page.reload()
      await expect(heading).toHaveAttribute('aria-expanded', 'true')
    })

    test('a refused move leads into the list that was put away and opens it', async ({ page }) => {
      const drawer = await openCard(page)
      await page.route('**/api/planning/work-item/transition', (route) =>
        route.fulfill({
          status: 409,
          json: {
            error: {
              code: 'workflow_guard',
              message: '[checklist] MAIN-264 has 2 open checklist step(s)',
            },
          },
        }),
      )
      const conditions = drawer.locator('[data-section="checklist"]')
      const heading = conditions.getByRole('button', { name: /^Conditions/u })
      await heading.click()
      await expect(heading).toHaveAttribute('aria-expanded', 'false')
      await drawer.locator('.card-state').first().click()
      await page.getByRole('option', { name: 'Done', exact: true }).click()
      await drawer.getByRole('button', { name: 'Go to the conditions', exact: true }).click()
      await expect(conditions.getByText(STEPS[1] ?? '', { exact: true })).toBeInViewport()
      // It was opened to show the conditions, not by the reader's choice: the next card is folded.
      await page.reload()
      await expect(heading).toHaveAttribute('aria-expanded', 'false')
    })
  })

test('the arrow of an open list shows under the pointer and to the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const drawer = await openCard(page)
  const conditions = drawer.locator('[data-section="checklist"]')
  const heading = conditions.getByRole('button', { name: /^Conditions/u })
  const arrow = heading.locator('svg')
  await page.mouse.move(2, 2)
  await expect(arrow).toHaveCSS('opacity', '0')
  await heading.hover()
  await expect(arrow).toHaveCSS('opacity', '1')
  await page.mouse.move(2, 2)
  await expect(arrow).toHaveCSS('opacity', '0')
  await heading.focus()
  await page.keyboard.press('Shift')
  await expect(arrow).toHaveCSS('opacity', '1')
})
