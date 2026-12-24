/**
 * What the Agent decisions page opens on and what its rows say of a decision's reason, against a
 * double of the server's summary. The oracle is the page's contract in DESIGN.md: the decisions
 * worth checking stand first, each group says how many it holds, an address made before the groups
 * keeps its meaning, and a cancel or a close says why, or that nothing recorded it.
 */
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import type { Decision } from '@/shared/api/decisionsApi.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { addresses, decisionsClock, mountPage, NEWEST, rows } from './decisionsPageHost.ts'
import type { Page } from './decisionsPageHost.ts'

/** The number a group of decisions says it holds. */
const countOf = (page: Page, group: string) => page.get(`[data-group-count="${group}"]`).text()

async function chooseGroup(page: Page, name: string) {
  const found = page.findAll('.decisions-groups [role="radio"]')
  await found.find((one) => one.text().startsWith(name))?.trigger('click')
  await flushPromises()
}

const COMMISSIONED = ['task_in_goal', 'assignment']

const cancelled = (question: string | null) =>
  ({ key: 'cancelled', values: { reference: 'MAIN-4', question } }) as const
const steps = (
  change: 'clarified' | 'removed',
  reason: string | null,
): NonNullable<Decision['what_message']> => ({
  key: 'steps',
  values: {
    changes: [{ change, before: 'Old', after: change === 'removed' ? null : 'New' }],
    reason,
  },
})

decisionsClock()

describe('the groups of decisions', () => {
  it('opens on what is worth checking and counts the work the owner gave beside it', async () => {
    // Fifty decisions with the ten points in turn: ten of them are work the owner gave.
    const double = decisionsDouble(decisionsBack(50, NEWEST))
    const page = mountPage(double, undefined, { address: {} })
    await flushPromises()

    const asked = double.asked[0].getAll('point')
    expect(asked).toHaveLength(8)
    expect(asked).toEqual(expect.arrayContaining(['goal_close', 'cancel_outside', 'condition']))
    expect(asked.filter((point) => COMMISSIONED.includes(point))).toEqual([])
    expect(rows(page)).toHaveLength(40)
    expect(['review', 'commissioned', 'all'].map((group) => countOf(page, group))).toEqual([
      '40',
      '10',
      '50',
    ])

    await chooseGroup(page, 'Assigned')
    expect(addresses.at(-1)).toEqual({ group: 'commissioned' })
    expect(double.asked.at(-1)?.getAll('point').toSorted()).toEqual(COMMISSIONED.toSorted())
    expect(rows(page)).toHaveLength(10)

    await chooseGroup(page, 'All')
    expect(addresses.at(-1)).toEqual({ group: 'all' })
    expect(rows(page)).toHaveLength(50)

    await chooseGroup(page, 'To check')
    expect(addresses.at(-1)).toEqual({})
    expect(rows(page)).toHaveLength(40)
  })

  it('reads an address from before the groups as it was meant', async () => {
    const double = decisionsDouble(decisionsBack(50, NEWEST))
    const page = mountPage(double, undefined, { address: { point: 'assignment' } })
    await flushPromises()
    expect(double.asked[0].getAll('point')).toEqual(['assignment'])
    expect(rows(page)).toHaveLength(5)
    expect(page.get('.decisions-groups [aria-checked="true"]').text()).toContain('Assigned')
  })

  it('still counts the work the owner gave where nothing is worth checking', async () => {
    const [one] = decisionsBack(1, NEWEST)
    const page = mountPage(decisionsDouble([{ ...one, point: 'assignment' }]), undefined, {
      address: {},
    })
    await flushPromises()
    expect(page.text()).toContain('No decisions match these filters')
    expect([countOf(page, 'review'), countOf(page, 'commissioned')]).toEqual(['0', '1'])
  })

  it('says why work was cancelled or closed, and plainly where nothing recorded it', async () => {
    const [one] = decisionsBack(1, NEWEST)
    const at = (event: number, more: Partial<Decision>): Decision => ({
      ...one,
      event_id: event,
      item: { ...one.item, reference: `MAIN-${event}` },
      reason: null,
      ...more,
    })
    const page = mountPage(
      decisionsDouble([
        at(5, { point: 'goal_close', what: 'close MAIN-5', reason: 'All three pages shipped' }),
        at(4, {
          point: 'cancel_outside',
          what: 'cancel MAIN-4',
          what_message: cancelled('00000000-0000-4000-8000-000000000001'),
          reason: 'The route is gone',
        }),
        at(3, { point: 'cancel_shared', what: 'cancel MAIN-3', what_message: cancelled(null) }),
        at(2, { point: 'condition', what: 'removed', what_message: steps('removed', null) }),
        at(1, { point: 'condition', what: 'clarified', what_message: steps('clarified', null) }),
      ]),
      undefined,
      { address: {} },
    )
    await flushPromises()
    // The kind of the decision stands over its words, on every row.
    const said = rows(page).map((row) => row.get('.decisions-what'))
    const kind = (cell: (typeof said)[number]) => cell.get('[data-part="point"]').text()
    expect(said.map((cell) => kind(cell))).toEqual([
      'Goal closed',
      'Cancel outside the current work',
      'Cancel of work others do',
      'Condition changed',
      'Condition changed',
    ])
    expect(said.map((cell) => cell.text().slice(kind(cell).length).trim())).toEqual([
      'All three pages shipped',
      'The route is gone After your answer to a question',
      'No reason was recorded',
      'removed condition «Old» No reason was recorded',
      'clarified condition «Old» → «New»',
    ])
  })
})
