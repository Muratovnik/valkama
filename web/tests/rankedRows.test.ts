/**
 * The ranked bars' numbers. Each expectation is worked out by hand from the data in the test,
 * not read back from the module: a bar as long as its value over the longest, and the rows that
 * are not categories always at the end.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import type { RankedRow } from '@/shared/ui/chartGeometry.ts'
import { rankRows } from '@/shared/ui/chartGeometry.ts'

const row = (key: string, value: number, kind?: RankedRow['kind']): RankedRow => ({
  key,
  label: key,
  value,
  valueText: String(value),
  ...(kind ? { kind } : {}),
})

describe('ranked rows', () => {
  test('ordered duration bins keep their order and the same count has the same width across groups', () => {
    const scale = { distributionMax: 100 }
    const first = rankRows([row('short', 10), row('long', 50)], 'en', { scale })
    const second = rankRows([row('short', 100), row('long', 50)], 'en', { scale })
    assert.deepEqual(
      first.ranked.map(({ key, length }) => [key, length]),
      [
        ['short', 0.1],
        ['long', 0.5],
      ],
    )
    assert.deepEqual(
      second.ranked.map(({ key, length }) => [key, length]),
      [
        ['short', 1],
        ['long', 0.5],
      ],
    )
  })

  test('a share is measured against all work even when only the leaders are visible', () => {
    const rows = [row('small', 5), row('leader', 30), row('none', 10, 'none')]
    const first = rankRows(rows, 'en', { drawApart: true, scale: { whole: 100 } })
    const second = rankRows(rows, 'en', { drawApart: true, scale: { whole: 50 } })
    assert.deepEqual(
      first.ranked.map(({ length }) => length),
      [0.3, 0.05],
    )
    assert.deepEqual(
      first.rest.map(({ length }) => length),
      [0.1],
    )
    assert.deepEqual(
      second.ranked.map(({ length }) => length),
      [0.6, 0.1],
    )
    assert.equal(rankRows([row('zero', 0)], 'en', { scale: { whole: 0 } }).ranked[0]?.length, 0)
  })

  test('categories stand largest first, and a bar is its value over the longest', () => {
    const { ranked } = rankRows([row('b', 30), row('a', 120), row('c', 60)], 'en')
    assert.deepEqual(
      ranked.map((one) => [one.key, one.length]),
      [
        ['a', 1],
        ['c', 0.5],
        ['b', 0.25],
      ],
    )
  })

  test('the rows that are not categories close the chart in one order, however large', () => {
    const { ranked, rest } = rankRows(
      [
        row('unknown', 5, 'unknown'),
        row('a', 10),
        row('none', 7, 'none'),
        row('other', 400, 'other'),
        row('b', 20),
      ],
      'en',
    )
    assert.deepEqual(
      ranked.map((one) => one.key),
      ['b', 'a'],
    )
    assert.deepEqual(
      rest.map((one) => one.key),
      ['other', 'none', 'unknown'],
    )
    // A tail larger than any category sets no scale: the longest category is the whole bar,
    // and the rows that are not categories draw none.
    assert.deepEqual(
      ranked.map((one) => one.length),
      [1, 0.5],
    )
    assert.deepEqual(
      rest.map((one) => one.length),
      [null, null, null],
    )
  })

  test('rows that are not categories alone draw nothing and scale nothing', () => {
    const { ranked, rest } = rankRows([row('none', 7, 'none'), row('other', 3, 'other')], 'en')
    assert.deepEqual(ranked, [])
    assert.deepEqual(
      rest.map((one) => [one.key, one.length]),
      [
        ['other', null],
        ['none', null],
      ],
    )
  })

  test('drawn apart, the rows that are not categories close the chart with bars on one scale', () => {
    const rows = [
      row('a', 10),
      row('none', 40, 'none'),
      row('other', 20, 'other'),
      row('unknown', 5, 'unknown'),
      row('b', 20),
    ]
    // Asked to rank them as well, they still close the chart: apart wins.
    for (const rankAll of [false, true]) {
      const { ranked, rest } = rankRows(rows, 'en', { rankAll, drawApart: true })
      // The longest of every row, work on no task's 40, sets the scale.
      assert.deepEqual(
        ranked.map((one) => [one.key, one.length]),
        [
          ['b', 0.5],
          ['a', 0.25],
        ],
      )
      assert.deepEqual(
        rest.map((one) => [one.key, one.length]),
        [
          ['other', 0.5],
          ['none', 1],
          ['unknown', 0.125],
        ],
      )
    }
    // Nothing spent draws a bar of nothing rather than none.
    assert.deepEqual(
      rankRows([row('none', 0, 'none')], 'en', { drawApart: true }).rest.map((one) => one.length),
      [0],
    )
  })

  test('a tie keeps one order whatever order the rows came in', () => {
    const forward = rankRows([row('beta', 5), row('alpha', 5)], 'en').ranked.map((one) => one.key)
    const backward = rankRows([row('alpha', 5), row('beta', 5)], 'en').ranked.map((one) => one.key)
    assert.deepEqual(forward, ['alpha', 'beta'])
    assert.deepEqual(backward, forward)
  })

  test('nothing, one row, and amounts a bar cannot draw', () => {
    assert.deepEqual(rankRows([], 'en'), { ranked: [], rest: [] })
    assert.equal(rankRows([row('only', 3)], 'en').ranked[0]?.length, 1)
    const odd = rankRows([row('zero', 0), row('negative', -4), row('nan', Number.NaN)], 'en').ranked
    assert.deepEqual(
      odd.map((one) => one.length),
      [0, 0, 0],
    )
  })
})

test('equal bars use localized labels before their internal keys', () => {
  const values = [
    { ...row('a', 5), label: 'Apple' },
    { ...row('b', 5), label: 'Яблоко' },
    { ...row('c', 5), label: 'Ёлка' },
  ]
  const order = (locale: string) => rankRows(values, locale).ranked.map((entry) => entry.key)
  assert.deepEqual(order('ru'), ['c', 'b', 'a'])
  assert.deepEqual(order('en'), ['a', 'c', 'b'])
})
