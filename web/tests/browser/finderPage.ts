/**
 * The task finder («Tasks and actions») open over the board, listing one result for each title it is
 * given, in that order: `MAIN-41`, `MAIN-42` and on, alternately in Dev and in Backlog. A result
 * given with its marks (`FinderResult`) carries them as a server that sends them does: its kind,
 * priority and state with its category, and whether its space can be written.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shellSpaceFor, spaceRef, spaceScope, workItem } from './planningFixtures.ts'

/** A result with its marks. */
export type FinderResult = {
  kind: 'bug' | 'improvement' | 'task'
  priority: 'low' | 'medium' | 'high' | 'urgent'
  state: { category: 'triage' | 'ready' | 'active' | 'review' | 'blocked'; name: string }
  title: string
  writable: boolean
}

/** The search's answer: a result for each title, in their order. */
const resultsFor = (results: readonly (string | FinderResult)[]) =>
  results.map((result, index) => {
    const marked = typeof result === 'string' ? null : result
    return {
      target: {
        space_ref: spaceRef,
        reference: `MAIN-${41 + index}`,
        writable: marked?.writable ?? true,
      },
      item: {
        work_item_id: `00000000-0000-4000-8000-0000000002${String(index).padStart(2, '0')}`,
        planning_space_id: workItem.planning_space_id,
        reference: `MAIN-${41 + index}`,
        title: marked?.title ?? result,
        ...(marked
          ? { kind: marked.kind, priority: marked.priority, state: marked.state }
          : { state: { name: index % 2 ? 'Backlog' : 'Dev' } }),
        open: true,
        container_state: null,
        claim_ref: '',
      },
    }
  })

/**
 * Opens the finder over the board in a window this wide and returns it, its results listed. The
 * dialog is found by `name`, its title in the page's language. Given `spaceName`, the shell
 * names the results' space so, the name a row's detail ends in.
 */
export async function openFinder(
  page: Page,
  width: number,
  results: readonly (string | FinderResult)[],
  { name = 'Tasks and actions', spaceName }: { name?: string; spaceName?: string } = {},
) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(
    page,
    spaceName === undefined
      ? {}
      : { contextSpaces: [{ ...shellSpaceFor(spaceRef), name: spaceName }] },
  )
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: 'main',
        limit: 50,
        has_more: false,
        items: resultsFor(results),
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
      },
    }),
  )
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
    }),
  )
  await expect(page.locator('.work-item-board')).toBeVisible()
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name, exact: true })
  await dialog.getByRole('combobox').fill('main')
  await expect(dialog.getByRole('option')).toHaveCount(results.length)
  return dialog
}
