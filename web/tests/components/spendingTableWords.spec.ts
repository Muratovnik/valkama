/**
 * The cells of a dimension's table that say in words why they have no figure. The oracle is the
 * requirement (`DESIGN.md`, Analytics), written out by hand cell by cell: a cost with no price at
 * all, a figure the read does not hold and a change with no percentage say words in a figure's
 * place, and only they are marked so (`data-words`), the hook the table wraps them by where it has
 * no room; those words may break between words, never inside a count, while a figure keeps every
 * space it has unbreakable.
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SpendingTable from '@/pages/analytics/components/SpendingTable.vue'

import type { Measure } from '@/shared/api/analyticsAddress.ts'

import { task, unknownTask, usageAnswer } from '../fixtures/analytics.ts'
import type { Stretch } from '../fixtures/analytics.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

const PRICED = task(1, 'Priced')
const UNPRICED = task(2, 'Unpriced')
const STEADY = task(3, 'Steady')

/**
 * Now: Priced an hour and a half with a price; Unpriced an hour whose forty thousand tokens have
 * no price at all; Steady as long as before; unknown work with no token and no price. Before:
 * Priced and Steady an hour each.
 */
const NOW: Stretch[] = [
  { day: 0, group: { work_item: PRICED }, spend: { seconds: 5400, tokens: 900, cost: 1500 } },
  {
    day: 0,
    group: { work_item: UNPRICED },
    spend: { seconds: 3600, tokens: 40_000, cost: null, unpriced: 40_000 },
  },
  { day: 1, group: { work_item: STEADY }, spend: { seconds: 3600, tokens: 100, cost: 2 } },
  { day: 2, group: { work_item: unknownTask }, spend: { seconds: 600 } },
]
const BEFORE: Stretch[] = [
  { day: 0, group: { work_item: PRICED }, spend: { seconds: 3600, tokens: 600, cost: 1000 } },
  { day: 1, group: { work_item: STEADY }, spend: { seconds: 3600, tokens: 100, cost: 2 } },
]

function shown(measure: Measure, locale: 'en' | 'ru' = 'en') {
  const usage = usageAnswer({
    first: new Date(2026, 10, 9),
    days: 3,
    groupBy: ['work_item'],
    stretches: NOW,
    before: BEFORE,
  }).usage
  return mount(SpendingTable, {
    props: { across: null, cross: { status: 'off' }, by: 'work_item', filters: {}, measure, usage },
    global: { plugins: [analyticsI18n(locale)] },
  })
}

/** Each row by its name: its cells' words and whether each is marked as words. */
const cells = (wrapper: ReturnType<typeof shown>) =>
  Object.fromEntries(
    wrapper
      .findAll('tbody tr')
      .map((row) => [
        row.get('th').text().replaceAll(/\s+/gu, ' ').trim(),
        row
          .findAll('td')
          .map((cell) => [
            cell.text().replaceAll(/\s+/gu, ' ').trim(),
            cell.attributes('data-words') !== undefined,
          ]),
      ]),
  )

describe('words in a figure’s place', () => {
  it('marks the cells that say in words why they have no figure, and no other', () => {
    expect(cells(shown('time'))).toEqual({
      'MAIN-1 Priced': [
        ['1 h 30 min', false],
        ['900', false],
        ['≈ $1,500.00', false],
        ['1 h', false],
        ['↑ 50%', false],
      ],
      'MAIN-3 Steady': [
        ['1 h', false],
        ['100', false],
        ['≈ $2.00', false],
        ['1 h', false],
        ['The same', true],
      ],
      'MAIN-2 Unpriced': [
        ['1 h', false],
        ['40K', false],
        ['40K tokens without a price', true],
        ['0 min', false],
        ['Nothing before', true],
      ],
      'Unknown': [
        ['10 min', false],
        ['No tokens', true],
        ['No price', true],
        ['0 min', false],
        ['Nothing before', true],
      ],
    })
  })

  it('lets those words break between words, never inside a count, and a figure nowhere', () => {
    const table = shown('cost', 'ru')
    const cost = (name: string) =>
      table
        .findAll('tbody tr')
        .find((row) => row.get('th').text().includes(name))
        ?.get('td[data-measure="cost"] span').element.textContent
    // In the words the count keeps its no-break space, «40 тыс.», and the words after it may
    // break; every space of a figure is a no-break one.
    expect(cost('Unpriced')).toBe('40\u{A0}тыс. токенов без цены')
    expect(cost('Priced')).toMatch(/^≈\s1\s500,00\s\$$/u)
    expect(cost('Priced')).not.toContain(' ')
  })
})
