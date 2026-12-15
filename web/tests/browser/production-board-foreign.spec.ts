/** A foreign native state remains reachable without changing the store that owns the card. */
import { expect } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import {
  attachedSpaceRef,
  identity,
  planningReadModel,
  shellSpaceFor,
  spaceRef,
  workItem,
} from './planningFixtures.ts'
import { emptyBoardFor } from './planningReadFixture.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

for (const [source, width] of [
  [spaceRef, 1280],
  [attachedSpaceRef, 390],
] as const)
  test(`opens a foreign card from its native-state row at ${width}px and returns to the filter`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const destination = { ...source, space_key: 'SIDE' }
    const state = {
      state_id: identity(790),
      key: 'side-running',
      name: 'Side running',
      category: 'active' as const,
      is_terminal: false,
    }
    const details = {
      work_item_id: identity(773),
      planning_space_id: identity(780),
      reference: 'SIDE-73',
      number: 73,
      title: 'Foreign workflow task',
      state,
      labels: ['shared'],
      claim_ref: '',
      claim_state: null,
    }
    const brief = { ...planningReadModel.work_items[0], ...details }
    await installBackend(page, {
      includeAttachedDuplicate: true,
      contextSpaces: [
        ...[spaceRef, attachedSpaceRef].map((space) => shellSpaceFor(space)),
        ...[spaceRef, attachedSpaceRef].map((space) => ({
          ...shellSpaceFor({ ...space, space_key: 'SIDE' }),
          name: 'Side',
        })),
      ],
    })
    await page.route('**/api/planning?*', (route) => {
      const query = new URL(route.request().url()).searchParams
      expect(query.get('data_scope_id')).toBe(source.data_scope_id)
      if (query.get('space_key') === 'MAIN')
        return route.fulfill({
          json: {
            ...planningReadModel,
            work_items: [{ ...brief, other_space: { key: 'SIDE', name: 'Side' } }],
            links: [],
          },
        })
      expect(query.get('space_key')).toBe('SIDE')
      return route.fulfill({
        json: { ...emptyBoardFor('SIDE', 'Side'), work_items: [brief] },
      })
    })
    const reads: Record<string, string>[] = []
    await page.route('**/api/modules/planning/work-item?*', (route) => {
      const query = new URL(route.request().url()).searchParams
      reads.push(Object.fromEntries(query))
      expect(query.get('data_scope_id')).toBe(source.data_scope_id)
      expect(query.get('space_key')).toBe('SIDE')
      expect(query.get('reference')).toBe(details.reference)
      return route.fulfill({
        json: itemAnswer(
          { kind: 'space', space_ref: destination },
          { space_ref: destination, reference: details.reference },
          {
            ...workItem,
            ...details,
            description: 'Native foreign card loaded.',
            links: [],
            claim: null,
          },
        ),
      })
    })
    const sourceRoute = {
      module_id: 'planning',
      scope: { kind: 'space' as const, space_ref: source },
      state: { view: 'kanban', query: 'SIDE-73', labels: 'shared' },
    }
    await page.goto(serializePlatformRoute(sourceRoute))
    const link = page.locator('.board-matches [data-reference="SIDE-73"]')
    await expect(link).toContainText('From Side · Side running')
    await link.click()
    await expect(
      visibleCard(page).getByText('Native foreign card loaded.', { exact: true }),
    ).toBeVisible()
    expect(planningWorkItemRef(parsePlatformRoute(page.url()).entity)).toEqual({
      space_ref: destination,
      reference: details.reference,
    })
    expect(reads).toHaveLength(1)
    await page
      .locator('[data-workspace-tabs]')
      .getByRole('button', { name: 'Close SIDE-73', exact: true })
      .click()
    await expect(link).toBeVisible()
    expect(parsePlatformRoute(page.url())).toEqual(sourceRoute)
  })
