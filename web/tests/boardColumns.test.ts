/**
 * The board's columns: finished states stand last whatever the workflow lists,
 * and the columns that fit share the visible width so none is cut at its edge.
 */
import { describe, expect, it } from 'vitest'

import {
  COLUMN_FLOOR,
  columnsInView,
  columnWidth,
  terminalLast,
} from '@/widgets/work-item-views/utils/boardColumns.ts'

const column = (key: string, is_terminal = false) => ({ key, state: { is_terminal } })

describe('the order of the columns', () => {
  it('moves the terminal states last and keeps the workflow order on both sides', () => {
    const order = terminalLast([
      column('backlog'),
      column('todo'),
      column('dev'),
      column('review'),
      column('done', true),
      column('blocked'),
      column('cancelled', true),
    ]).map((entry) => entry.key)
    expect(order).toEqual(['backlog', 'todo', 'dev', 'review', 'blocked', 'done', 'cancelled'])
  })

  it('leaves a workflow that already ends in its terminal states as it is', () => {
    const keys = ['a', 'b', 'c']
    const columns = [column('a'), column('b'), column('c', true)]
    expect(terminalLast(columns).map((entry) => entry.key)).toEqual(keys)
  })
})

describe('the width of a column', () => {
  it('fits as many whole columns as the floor allows and shares the width between them', () => {
    // A 1440px window leaves the board 1104px beside the navigation at its default width:
    // four columns, the fifth starts at the edge.
    const width = columnWidth(1104, 7, 8)
    expect(width).toBeCloseTo((1104 - 3 * 8) / 4)
    expect(4 * (width ?? 0) + 3 * 8).toBeCloseTo(1104)
  })

  it('shares all of the width when every column fits', () => {
    expect(columnWidth(1600, 4, 8)).toBeCloseTo((1600 - 3 * 8) / 4)
  })

  it('reserves one reachable strip on narrow workflows without shrinking a full row', () => {
    expect(columnWidth(366, 8, 8)).toBe(318)
    expect(columnWidth(240, 8, 8)).toBe(COLUMN_FLOOR)
    expect(columnWidth(314, 1, 8)).toBe(314)
    expect(columnWidth(552, 8, 8)).toBe(272)
  })

  it('never draws a column narrower than the floor, and says nothing when nothing was measured', () => {
    expect(columnWidth(390 - 76, 7, 8)).toBe(COLUMN_FLOOR)
    expect(columnWidth(120, 7, 8)).toBe(COLUMN_FLOOR)
    expect(columnWidth(0, 7, 8)).toBeNull()
    expect(columnWidth(1116, 0, 8)).toBeNull()
  })
})

describe('the columns a sideways scroll shows', () => {
  // Seven columns 229px wide with 8px between them in a 703px board: three fit.
  const board = { available: 703, count: 7, gap: 8, width: 229 }

  it('shows the first three at rest and none of the four beyond', () => {
    expect(columnsInView({ ...board, scrollLeft: 0 })).toEqual({ first: 0, last: 2 })
  })

  it('counts a column in view once its middle is, from either side', () => {
    // Scrolled by half a column: the first column's middle has left, the fourth's has come in.
    expect(columnsInView({ ...board, scrollLeft: 130 })).toEqual({ first: 1, last: 3 })
    expect(columnsInView({ ...board, scrollLeft: 100 })).toEqual({ first: 0, last: 2 })
  })

  it('ends at the last column when scrolled to the end', () => {
    expect(columnsInView({ ...board, scrollLeft: 7 * 237 - 8 - 703 })).toEqual({
      first: 4,
      last: 6,
    })
  })

  it('reads a folded column as its narrow strip', () => {
    // The second column folded to 40px: the next three open ones fit beside it at rest,
    // and scrolled by the first column the fifth comes in.
    const folded = { ...board, narrow: new Set([1]) }
    expect(columnsInView({ ...folded, scrollLeft: 0 })).toEqual({ first: 0, last: 3 })
    expect(columnsInView({ ...folded, scrollLeft: 237 })).toEqual({ first: 1, last: 4 })
  })

  it('counts every column in view when nothing was measured', () => {
    expect(columnsInView({ ...board, scrollLeft: 0, width: null })).toEqual({ first: 0, last: 6 })
    expect(columnsInView({ ...board, available: 0, scrollLeft: 0 })).toEqual({ first: 0, last: 6 })
  })
})
