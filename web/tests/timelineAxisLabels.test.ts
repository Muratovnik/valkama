/** Axis labels compete for one line. A fold can use either a full name or a short mark. */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import { placeLabels } from '@/shared/ui/timelineGeometry.ts'

const WIDTH = 376

/** A word of the axis for the placing, its own group unless one is named after it. */
const label = (key: string, x: number, width: number, rank = 0) => ({
  group: key,
  key,
  rank,
  width,
  x,
})

describe("the axis's words", () => {
  test('a word stands by its middle, and one at an end moves in by what would hang past it', () => {
    const placed = placeLabels(
      [label('middle', 100, 40), label('start', 4, 30), label('end', 370, 30)],
      WIDTH,
    )
    assert.deepEqual(
      [...placed].sort(([left], [right]) => left.localeCompare(right)),
      [
        ['end', 346],
        ['middle', 80],
        ['start', 0],
      ],
    )
  })

  test('of two words that would touch the lower rank is written, the other left out', () => {
    // 100 ± 20 and 140 ± 20 touch: they keep no 8 pixels between them.
    const placed = placeLabels([label('later', 100, 40, 1), label('first', 140, 40, 0)], WIDTH)
    assert.deepEqual([...placed.keys()], ['first'])
  })

  test('words 8 pixels apart are both written, and 7 apart only the first', () => {
    // 60–100 and 108–148 keep 8 pixels; 60–100 and 107–147 keep 7.
    assert.equal(placeLabels([label('a', 80, 40), label('b', 128, 40)], WIDTH).size, 2)
    assert.deepEqual(
      [...placeLabels([label('a', 80, 40), label('b', 127, 40)], WIDTH).keys()],
      ['a'],
    )
  })

  test('a fold says its length where it has room, else its bare mark, never both', () => {
    // The length, 60 wide about 100, would touch the hour at 150 ± 20 that ranks before it; the
    // bare mark, 10 wide, does not.
    const placed = placeLabels(
      [
        label('hour', 150, 40, 1),
        { ...label('fold-length', 100, 60, 2), group: 'fold' },
        { ...label('fold-mark', 100, 10, 3), group: 'fold' },
      ],
      WIDTH,
    )
    assert.deepEqual([...placed.keys()].sort(), ['fold-mark', 'hour'])
    const roomy = placeLabels(
      [
        { ...label('fold-length', 100, 60, 2), group: 'fold' },
        { ...label('fold-mark', 100, 10, 3), group: 'fold' },
      ],
      WIDTH,
    )
    assert.deepEqual([...roomy.keys()], ['fold-length'])
  })

  test('a word wider than the field is never written', () => {
    assert.equal(placeLabels([label('wide', 50, WIDTH + 1)], WIDTH).size, 0)
    assert.equal(placeLabels([label('whole', 50, WIDTH)], WIDTH).get('whole'), 0)
  })
})
