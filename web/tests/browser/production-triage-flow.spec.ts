/**
 * A triage review read card by card from the board, the list and the stack of new work: every
 * decision opens the next card of that view in the same tab, a decision begun and left does not,
 * and after the last one the tab closes, the page says so and the reader is back at their place.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { recordOf } from './boardBackend.ts'
import { BACKLOG, boardSpace } from './boardFixtures.ts'
import { boardRoute } from './boardPage.ts'
import { identity, spaceRef, spaceScope } from './planningFixtures.ts'
import { closingSpace, DROPPED, LATER } from './served/closing.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { openDefer, openStateMenu, UNTIL_WORDS } from './untilChoice.ts'

const SEEN = { seen_at: '2026-11-18T10:00:00Z', seen_by: 'user' }
const READY = {
  state_id: identity(905),
  key: 'ready',
  name: 'Ready',
  category: 'ready',
  is_terminal: false,
}
const MOVES = [BACKLOG, READY, LATER, DROPPED]
const PLACES = {
  board: { view: 'kanban', cat: 'triage' },
  list: { view: 'list', cat: 'triage' },
  stack: { view: 'kanban', triage: true },
} as const

/** Four findings to triage in the space's order, and work already under way. */
async function openView(page: Page, from: keyof typeof PLACES) {
  const items = [402, 403, 404, 405, 410].map((number) => {
    const found = boardSpace().find((item) => item.number === number)
    if (!found) throw new Error(`no item ${number}`)
    return {
      ...found,
      parent_id: null,
      kind: 'task' as const,
      ...(found.state === BACKLOG ? { triage_stack: { seen_at: null, seen_by: null } } : {}),
    }
  })
  const read = (item: (typeof items)[number]) => ({
    ...recordOf(item),
    ...('triage_stack' in item ? { triage_stack: item.triage_stack } : {}),
  })
  await installBackend(page, {
    space(model) {
      const { workflow } = closingSpace(model)
      const states = [...workflow.states, { ...READY, position: 5 }]
      const transitions = MOVES.map((state) => ({ from: BACKLOG.state_id, to: state.state_id }))
      return {
        ...model,
        workflow: { ...workflow, states, transitions },
        links: [],
        work_items: items,
      }
    },
  })
  await page.route('**/api/modules/planning/work-item?*', (route) => {
    const reference = new URL(route.request().url()).searchParams.get('reference')
    const item = items.find((entry) => entry.reference === reference)
    if (!item) return route.fallback()
    const ref = { space_ref: spaceRef, reference: item.reference }
    return route.fulfill({ json: itemAnswer(spaceScope, ref, read(item)) })
  })
  await page.route(/\/api\/planning\/work-item\/(apply|defer|transition)$/u, (route) => {
    const body = route.request().postDataJSON() as {
      id: string
      state?: string
      transition?: { state: string }
      triage_seen?: boolean
    }
    const item = items.find((entry) => [entry.reference, entry.work_item_id].includes(body.id))
    if (!item) throw new Error(`no item ${body.id}`)
    if (body.triage_seen) {
      Object.assign(item, { triage_stack: SEEN })
      return route.fulfill({
        json: { work_item_id: item.work_item_id, applied: { triage_seen: SEEN } },
      })
    }
    const key = route.request().url().endsWith('/defer')
      ? LATER.key
      : (body.state ?? body.transition?.state)
    const state = MOVES.find((entry) => entry.key === key)
    if (!state) throw new Error(`no state ${key}`)
    Object.assign(item, { state, open: !state.is_terminal, revision: item.revision + 1 })
    Reflect.deleteProperty(item, 'triage_stack')
    return route.fulfill({ json: read(item) })
  })
  await page.goto(boardRoute(PLACES[from]))
}

const card = (page: Page) => page.locator('[data-workspace-card]:visible')
const tabs = (page: Page) => page.locator('[data-workspace-tab]:visible')
const keepButton = (page: Page) => card(page).getByRole('button', { name: /^Keep in/u })
/** The next card is read, and its triage command has the keyboard. */
async function arrived(page: Page, reference: string) {
  await expect(card(page)).toContainText(reference)
  await expect(keepButton(page)).toBeFocused()
}

for (const from of ['board', 'list', 'stack'] as const) {
  test(`from the ${from} every decision opens the next card in the same tab`, async ({ page }) => {
    await openView(page, from)
    const named = '[data-reference="MAIN-402"]'
    await page
      .locator(`${named} .tile-open, ${named}.list-open, ${named} .list-open`)
      .first()
      .click()
    await expect(card(page)).toContainText('MAIN-402')
    await expect(tabs(page)).toHaveCount(2)

    // A move begun and left decides nothing.
    const dialog = await openDefer(page, card(page))
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).last().click()
    await expect(dialog).toBeHidden()
    await expect(card(page)).toContainText('MAIN-402')
    await openStateMenu(page, card(page))
    await page.getByRole('option', { name: 'Dropped' }).click()
    await card(page).getByRole('button', { name: 'Keep', exact: true }).click()
    await expect(card(page)).toContainText('MAIN-402')

    await keepButton(page).click()
    await arrived(page, 'MAIN-403')
    await openStateMenu(page, card(page))
    await page.getByRole('option', { name: 'Ready' }).click()
    await arrived(page, 'MAIN-404')
    // The card just decided is one step back in the same tab.
    await page.goBack()
    await expect(card(page)).toContainText('MAIN-403')
    await page.goForward()
    await expect(card(page)).toContainText('MAIN-404')
    const later = await openDefer(page, card(page))
    await later.getByLabel(UNTIL_WORDS.en.day).fill('2099-01-02')
    await later.getByLabel('Why it waits').fill('After the release')
    await later.locator('button[type="submit"]').click()
    await arrived(page, 'MAIN-410')
    await expect(tabs(page)).toHaveCount(2)
    await openStateMenu(page, card(page))
    await page.getByRole('option', { name: 'Dropped' }).click()
    await card(page)
      .locator('[data-closing="cancel-task"]')
      .getByRole('textbox')
      .fill('The plan changed')
    await card(page).getByRole('button', { name: 'Cancel task' }).click()

    await expect(card(page)).toHaveCount(0)
    await expect(tabs(page)).toHaveCount(1)
    await expect(page.getByText('Triage is done').first()).toBeVisible()
    await expect(page.locator('body')).not.toBeFocused()
  })
}
