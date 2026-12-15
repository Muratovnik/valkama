/**
 * The board specs' server for one space: it answers reads from the space's list and applies
 * the moves it is sent, so a spec and a unit test both drive the same table.
 */
import type { Page } from '@playwright/test'

import { chainResponse } from '../fixtures/chain.ts'
import { BACKLOG, boardSpace, chainOf, DEV, DONE, endOf } from './boardFixtures.ts'
import type { Brief } from './boardFixtures.ts'
import { spaceRef, spaceScope, workItem } from './planningFixtures.ts'
import { planningReadFor } from './planningReadFixture.ts'
import { itemAnswer } from './servedAnswers.ts'

function recordOf(item: Brief) {
  return {
    ...workItem,
    work_item_id: item.work_item_id,
    reference: item.reference,
    number: item.number,
    title: item.title,
    state: item.state,
    open: !item.state.is_terminal,
    parent_id: item.parent_id,
    revision: item.revision,
    claim_ref: item.claim_ref,
    claim_state: item.claim_state,
    claim: null,
    checklist: item.checklist,
    links: [],
  }
}

interface Write {
  body: Record<string, unknown>
  path: string
}

/**
 * A server for one space that answers reads from its list and applies the
 * transitions it is sent, refusing a move while `refuse` is set.
 */
export async function serve(page: Page, refuse: { message: string | null } = { message: null }) {
  const space = boardSpace()
  const writes: Write[] = []
  await page.route('**/api/planning?*', async (route) => {
    const response = planningReadFor(new URL(route.request().url()).searchParams)
    if (response.status === 200 && 'work_items' in response.body) {
      response.body.work_items = [...response.body.work_items, ...(space as never[])]
      // The board accepts a drop straight from Backlog to Done. The card now
      // asks about that move, so the declared workflow has to allow it too.
      response.body.workflow.transitions.push({ from: BACKLOG.state_id, to: DONE.state_id })
    }
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: JSON.stringify(response.body),
    })
  })
  await page.route('**/api/modules/planning/work-item?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    const item = space.find((entry) => entry.reference === query.get('reference'))
    if (
      !item ||
      query.has('brief') ||
      query.get('space_key') !== spaceRef.space_key ||
      query.get('data_scope_id') !== spaceRef.data_scope_id
    )
      return route.fallback()
    const ref = { space_ref: spaceRef, reference: item.reference }
    return route.fulfill({ json: itemAnswer(spaceScope, ref, recordOf(item)) })
  })
  const move = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    const path = new URL(route.request().url()).pathname
    const body = route.request().postDataJSON() as Record<string, unknown>
    writes.push({ path, body })
    if (refuse.message !== null)
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'conflict', message: refuse.message } }),
      })
    const at = space.findIndex((item) => item.reference === body.id)
    const [item] = space.splice(at, 1)
    const state = [BACKLOG, DEV, DONE].find((entry) => entry.key === body.state) ?? item.state
    const moved = { ...item, state, revision: item.revision + 1 }
    space.splice(endOf(space, state), 0, moved)
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(recordOf(moved)),
    })
  }
  await page.route('**/api/planning/work-item/update', move)
  await page.route('**/api/planning/work-item/transition', move)
  await page.route('**/api/planning/work-item/chain?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(chainResponse(chainOf(space) as never)),
    }),
  )
  return writes
}
