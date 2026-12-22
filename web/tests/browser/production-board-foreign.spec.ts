/** A foreign native state remains reachable without changing the store that owns the card. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import {
  attachedSpaceRef,
  identity,
  planningReadModel,
  projectId,
  shellSpaceFor,
  spaceRef,
  workItem,
} from './planningFixtures.ts'
import { emptyBoardFor } from './planningReadFixture.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

test.use({ hasTouch: true })

for (const [source, width, closed] of [
  [spaceRef, 1280, false],
  [attachedSpaceRef, 390, false],
  [attachedSpaceRef, 390, true],
] as const)
  test(`opens a foreign card from its native-state row (closed ${closed}) at ${width}px and returns to the filter`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 })

    await page.emulateMedia({ colorScheme: closed ? 'light' : 'dark' })
    const destination = { ...source, space_key: 'SIDE' }
    const state = {
      state_id: identity(790),
      key: 'side-running',
      name: nativeName(closed),
      category: nativeCategory(closed),
      is_terminal: closed,
    }
    const details = {
      work_item_id: identity(773),
      planning_space_id: identity(780),
      reference: 'SIDE-73',
      number: 73,
      title:
        'Foreign workflow task with a very long project name and several independent delivery conditions',
      open: !closed,
      projects: [
        { project_id: projectId, display_name: 'Example Project', source: 'named' as const },
      ],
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
            summary: {
              done: 'The controls are ready.',
              next: 'Check the contrast on the second display.',
            },
            links: [],
            claim: null,
          },
        ),
      })
    })
    const sourceRoute = {
      module_id: 'planning',
      scope: { kind: 'space' as const, space_ref: source },
      state: boardState(closed),
    }
    await page.goto(serializePlatformRoute(sourceRoute))
    const link = page.locator('.board-matches [data-reference="SIDE-73"]')
    await reveal(page, closed)
    await expect(link).toContainText(`From Side · ${state.name}`)
    await expect(link).toBeVisible()
    await link.click()
    await expect(
      visibleCard(page).getByText('Native foreign card loaded.', { exact: true }),
    ).toBeVisible()
    expect(planningWorkItemRef(parsePlatformRoute(page.url()).entity)).toEqual({
      space_ref: destination,
      reference: details.reference,
    })
    await visibleCard(page)
      .getByRole('button', { name: 'Task outcome', exact: true })
      .press('Enter')
    await expect(
      visibleCard(page).getByText('Check the contrast on the second display.'),
    ).toBeVisible()
    expect(reads).toHaveLength(1)
    const tabs = page.locator('[data-workspace-tabs]')
    const place = `${details.reference} · …${destination.data_scope_id.slice(-6)}`
    const title = `${place} · ${details.title}`
    await expect(tabs.getByRole('tab', { name: title, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await tabs.getByRole('button', { name: `Close ${title}`, exact: true }).click()
    await expect(link).toBeVisible()
    expect(parsePlatformRoute(page.url())).toEqual(sourceRoute)
  })

async function reveal(page: Page, closed: boolean) {
  if (!closed) return
  const trigger = page.getByRole('button', { name: 'Work from other spaces (1)' })
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('From Side · Side completed')).toBeHidden()
  await trigger.tap()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
}

function nativeName(closed: boolean) {
  return closed ? 'Side completed' : 'Side running'
}
function nativeCategory(closed: boolean) {
  return closed ? ('completed' as const) : ('active' as const)
}
function boardState(closed: boolean): Record<string, string> {
  return closed ? { view: 'kanban' } : { view: 'kanban', query: 'SIDE-73', labels: 'shared' }
}
