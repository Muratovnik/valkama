/**
 * The list's own find, apart from the page: the matches of a folded term in a
 * row's words, their order, the steps between them, and which one stays current
 * while the list changes. How a text folds is `textFold.test.ts`'s.
 */
import { describe, expect, it } from 'vitest'

import { firstFrom, keptMatch, listMatches } from '@/widgets/work-item-views/utils/listFind.ts'

import { occurrences, stepMatch } from '@/shared/lib/findMatches.ts'

describe('the occurrences of a folded term', () => {
  it('start again only after the end of the last match', () => {
    expect(occurrences('aaaa', 'aa')).toEqual([0, 2])
    expect(occurrences('abab ab', 'ab')).toEqual([0, 2, 5])
  })

  it('are none for an empty term', () => {
    expect(occurrences('anything', '')).toEqual([])
  })
})

/** Three rows: two matches in the first, none in the second, one in the third. */
const rows = [
  { id: 'a', text: 'x and x' },
  { id: 'b', text: 'none' },
  { id: 'c', text: 'x' },
]

describe('the matches of a list', () => {
  it('stand in the list’s order, row by row and in a row as its words read', () => {
    expect(listMatches(rows, 'x')).toEqual([
      { id: 'a', nth: 0, place: 0 },
      { id: 'a', nth: 1, place: 0 },
      { id: 'c', nth: 0, place: 2 },
    ])
    expect(listMatches(rows, '')).toEqual([])
    expect(listMatches(rows, 'zzz')).toEqual([])
  })

  it('are walked round past either end', () => {
    expect(stepMatch(3, 0, 1)).toBe(1)
    expect(stepMatch(3, 2, 1)).toBe(0)
    expect(stepMatch(3, 0, -1)).toBe(2)
    // With none current, the first step forward is the first and back the last.
    expect(stepMatch(3, -1, 1)).toBe(0)
    expect(stepMatch(3, -1, -1)).toBe(2)
    expect(stepMatch(0, -1, 1)).toBe(-1)
  })

  it('start from a place in the list, round to the first past the last', () => {
    const matches = listMatches(rows, 'x')
    expect(firstFrom(matches, 0)).toBe(0)
    expect(firstFrom(matches, 1)).toBe(2)
    expect(firstFrom(matches, 3)).toBe(0)
    expect(firstFrom([], 0)).toBe(-1)
  })
})

describe('the current match as the list changes', () => {
  const matches = listMatches(rows, 'x')

  it('stays on its row and its order in the row while the row still holds it', () => {
    expect(keptMatch(matches, { id: 'a', nth: 1 }, 0)).toBe(1)
    // The row moved to the end of the list: the match goes with it.
    const moved = listMatches([rows[2], rows[1], rows[0]], 'x')
    expect(moved[keptMatch(moved, { id: 'a', nth: 1 }, 2)]).toEqual({ id: 'a', nth: 1, place: 2 })
  })

  it('stays on its row at the row’s last match when the row holds fewer', () => {
    const fewer = listMatches([{ id: 'a', text: 'x only' }, rows[1], rows[2]], 'x')
    expect(fewer[keptMatch(fewer, { id: 'a', nth: 1 }, 0)]).toEqual({ id: 'a', nth: 0, place: 0 })
  })

  it('goes on from where its row stood once the row no longer matches', () => {
    const gone = listMatches([{ id: 'a', text: 'none' }, rows[1], rows[2]], 'x')
    expect(gone[keptMatch(gone, { id: 'a', nth: 0 }, 0)]).toEqual({ id: 'c', nth: 0, place: 2 })
    expect(keptMatch([], { id: 'a', nth: 0 }, 0)).toBe(-1)
  })

  it('is the first at or after a place when there was none', () => {
    expect(keptMatch(matches, null, 1)).toBe(2)
  })
})
