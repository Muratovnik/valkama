import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { globalScope, planningReadyFor, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { asked, installQuestions, routeField, send } from './questionBackend.ts'
import { test } from './test.ts'

const portfolio = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
async function waitingLast(page: Page) {
  const pending = asked({ fields: [routeField] })
  const [main] = planningReadyFor().spaces
  if (!main) throw new Error('Expected the workspace directory')
  const idle = Array.from({ length: 7 }, (_, index) => ({
    ...main,
    title: `Earlier project ${index + 1}`,
    space_ref: { ...spaceRef, space_key: `READ${index}` },
    work_item_count: 0,
    default_project: null,
    projects: [],
    numbers: { triage: 0, ready: 0, active: 0, waiting_owner: 0 },
  }))
  const contextSpaces = [
    ...idle.map((space) => ({
      ...space.space_ref,
      name: space.title,
      projects: [],
      default_project: null,
      other_space_projects: [],
    })),
    shellSpaceFor(spaceRef),
  ]
  await installBackend(page, { contextSpaces })
  const requests = await installQuestions(page, [pending])
  await page.route('**/api/planning/turn-results*', (route) =>
    route.fulfill({ json: { items: [], has_more: false } }),
  )
  await page.route('**/api/platform/planning?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('directory_only') !== 'true')
      return route.fallback()
    const numbers = {
      triage: 0,
      ready: 0,
      active: 2,
      waiting_owner: Number(pending.request.status === 'pending'),
    }
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: { spaces: [...idle, { ...main, numbers }], planning_spaces: [] },
        },
      },
    })
  })
  await page.goto(portfolio)
  return requests
}

for (const width of [1440, 390]) {
  test(`the waiting space leads to its question and the results action opens its own section at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 844 })
    const requests = await waitingLast(page)
    const cards = page.locator('.portfolio-space')
    await expect(cards).toHaveCount(8)
    const main = cards.first()
    await expect(main.locator('.space-key')).toHaveText('MAIN')
    const answer = main.getByRole('button', { name: 'Waiting for your answer: 1 · MAIN' })
    await expect(answer).toBeInViewport({ ratio: 1 })
    await expect(main.locator('.space-count')).toHaveText('2 work items')
    await expect(page.locator('[data-part="new-space"]')).toBeVisible()
    await page.screenshot(shot(info, `waiting-${width}.png`))
    await answer.press('Enter')
    const hub = page.getByRole('dialog', { name: 'Needs my answer' })
    const selected = hub.getByRole('tab', { selected: true })
    await expect(selected).toHaveText('Questions')
    const choice = hub.getByRole('radio', { name: 'Keep the comments', exact: true })
    await expect(choice).toBeVisible()
    const scope = requests.reads
      .map((raw) => new URLSearchParams(raw))
      .find((query) => query.get('scope_kind') === 'space')
    expect(scope?.get('data_scope_id')).toBe(spaceRef.data_scope_id)
    expect(scope?.get('space_key')).toBe('MAIN')
    expect(scope?.get('other_spaces')).toBe('true')
    expect(scope?.has('project_id')).toBe(false)
    await choice.check()
    await send(hub).click()
    await expect(hub.locator('.request-state')).toContainText('You answered')
    expect(requests.writes).toHaveLength(1)
    await page.keyboard.press('Escape')
    await expect(hub).toBeHidden()
    await expect(answer).toHaveCount(0)
    const resume = main.getByRole('button', { name: 'Resume board for MAIN' })
    await expect(resume).toBeFocused()
    const results = page.getByRole('button', { name: 'Agent results · primary store' })
    await results.click()
    await expect(selected).toHaveText('Results')
    await expect(hub.getByText('Results from the primary store.')).toBeVisible()
    await expect(hub.getByText('No unopened turn results.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(results).toBeFocused()
    await page.getByRole('button', { name: /^Needs my answer/u }).click()
    await expect(selected).toHaveText('Questions')
    await page.keyboard.press('Escape')
    await resume.click()
    const filter = page.getByRole('combobox', { name: 'Filter work' })
    await filter.fill('MAIN-264')
    await page
      .getByRole('tablist', { name: 'Open tabs' })
      .getByRole('tab', { name: 'Work', exact: true })
      .click()
    await resume.click()
    await expect(filter).toHaveValue('MAIN-264')
  })
}
