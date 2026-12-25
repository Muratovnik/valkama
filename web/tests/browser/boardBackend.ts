/**
 * The board specs' server for one space: it answers reads from the space's list and applies
 * the moves it is sent, so a spec and a unit test both drive the same table.
 */
import type { Page } from '@playwright/test'

import { chainResponse } from '../fixtures/chain.ts'
import { BACKLOG, boardSpace, chainOf, DEV, DONE, endOf } from './boardFixtures.ts'
import type { Brief } from './boardFixtures.ts'
import { requireBackend } from './browserDoubles.ts'
import { spaceRef, spaceScope, workItem } from './planningFixtures.ts'
import { itemAnswer } from './servedAnswers.ts'

export function recordOf(item: Brief) {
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

/** What the board says of a move refused because the task had changed, as `serve` refuses one. */
export const MOVE_CONFLICT = 'The work changed before the move reached it.'

/**
 * A server for one space that answers reads from its list and applies the
 * transitions it is sent, refusing a move while `refuse` is set. A claim starts the work it takes.
 */
export async function serve(
  page: Page,
  refuse: { message: string | null; code?: string } = { message: null },
) {
  const fixture = requireBackend(page, 'board serve')
  if (fixture.customSpace) {
    throw new Error('board serve cannot add its fixture to installBackend({ space })')
  }
  const space = boardSpace()
  const writes: Write[] = []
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
    const claimed = path.endsWith('/claim')
    if (refuse.message !== null && !claimed)
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: refuse.code ?? 'revision_conflict', message: refuse.message },
        }),
      })
    const at = space.findIndex((item) => item.reference === body.id)
    const [item] = space.splice(at, 1)
    const to = claimed ? DEV.key : body.state
    const state = [BACKLOG, DEV, DONE].find((entry) => entry.key === to) ?? item.state
    const moved = { ...item, state, revision: item.revision + 1 }
    space.splice(endOf(space, state), 0, moved)
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(recordOf(moved)),
    })
  }
  await page.route('**/api/planning/work-item/update', move)
  await page.route('**/api/planning/work-item/transition', move)
  await page.route('**/api/planning/work-item/claim', move)
  await page.route('**/api/planning/work-item/chain?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(chainResponse(chainOf(space) as never)),
    }),
  )
  fixture.boardItems = () => space
  return writes
}
