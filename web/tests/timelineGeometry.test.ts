/**
 * The numbers the timeline's tracks draw. Every expectation is worked out by hand from the day in
 * this file, not read back from the module: a scope from 09:00 to 18:00 where the tracks work
 * until 09:40, wait until 16:00 and work again until 18:00 with a pause of twenty minutes, drawn
 * at two pixels a minute, which with one fold of 56 pixels fills a field of 376.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import type { TimelineSegment, TimelineTrack } from '@/shared/ui/timelineGeometry.ts'
import {
  axisTicks,
  clampView,
  drawnFolds,
  drawnParts,
  fitPerMs,
  foldRoom,
  idleFolds,
  MOST_PER_MS,
  nextStretch,
  pixelColumns,
  placeLabels,
  scaleWidth,
  shownSpan,
  stretchAt,
  timeAt,
  viewOfSpan,
  withinFold,
  workColumns,
  xAt,
  zoomView,
} from '@/shared/ui/timelineGeometry.ts'

/** A moment of the test's day, in the local time the axis names. */
const at = (hours: number, minutes = 0) => new Date(2026, 10, 3, hours, minutes).getTime()
const MINUTE = 60_000

const segment = (
  state: TimelineSegment['state'],
  start: number,
  end: number | null,
): TimelineSegment => ({ end, start, state })

const track = (id: string, segments: TimelineSegment[], parentId: string | null = null) =>
  ({ calls: [], id, name: id, parentId, segments }) satisfies TimelineTrack

const main = track('main', [
  segment('model', at(9), at(9, 20)),
  segment('tool', at(9, 20), at(9, 30)),
  segment('human.prompt', at(9, 30), at(16)),
  segment('model', at(16), at(16, 40)),
  segment('gap', at(16, 40), at(17)),
  segment('background', at(17), at(18)),
])
const helper = track('helper', [segment('tool', at(9, 10), at(9, 40))], 'main')
const day = [main, helper]
const scope = { start: at(9), end: at(18) }
const fold = { start: at(9, 40), end: at(16) }
const WIDTH = 376
const field = { folds: [fold], foldWidth: 56, scope, width: WIDTH }
/** Two pixels a minute: 160 minutes outside the fold and the fold's 56 pixels fill 376. */
const fit = 2 / MINUTE
const scale = { folds: [fold], foldWidth: 56, perMs: fit, scope }
const whole = { offset: 0, perMs: fit }
const now = at(18)

/** A word of the axis for the placing, its own group unless one is named after it. */
const label = (key: string, x: number, width: number, rank = 0) => ({
  group: key,
  key,
  rank,
  width,
  x,
})

function near(actual: number, expected: number, what = 'value') {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual} is not ${expected}`)
}

describe('folds of no work', () => {
  test('a stretch no track works in for half an hour or more folds; a wait is no work', () => {
    // The main track waits for a person from 09:30, but its subagent works until 09:40.
    assert.deepEqual(idleFolds(day, scope, now), [fold])
  })

  test('half an hour exactly folds, a minute less does not', () => {
    const exact = track('exact', [
      segment('model', at(9), at(9, 10)),
      segment('model', at(9, 40), at(9, 50)),
    ])
    assert.deepEqual(idleFolds([exact], { start: at(9), end: at(9, 50) }, now), [
      { start: at(9, 10), end: at(9, 40) },
    ])
    const short = track('short', [
      segment('model', at(9), at(9, 10)),
      segment('model', at(9, 39), at(9, 50)),
    ])
    assert.deepEqual(idleFolds([short], { start: at(9), end: at(9, 50) }, now), [])
  })

  test('the scope cuts the work it holds, and its own ends fold where nothing works there', () => {
    const late = track('late', [segment('tool', at(7), at(9)), segment('model', at(11), at(11, 5))])
    assert.deepEqual(idleFolds([late], { start: at(8), end: at(12) }, now), [
      { start: at(9), end: at(11) },
      { start: at(11, 5), end: at(12) },
    ])
  })

  test('a stretch still running works until now', () => {
    const open = track('open', [segment('model', at(9), null)])
    assert.deepEqual(idleFolds([open], { start: at(9), end: at(12) }, at(10)), [
      { start: at(10), end: at(12) },
    ])
  })
})

describe('the scale', () => {
  test('the whole scope fits the field: time outside the fold, and the fold its width', () => {
    near(fitPerMs(field), fit, 'zoom')
    near(scaleWidth(scale), WIDTH, 'width')
  })

  test('a moment stands by the live time before it, and inside a fold along its mark', () => {
    near(xAt(scale, at(9)), 0, '09:00')
    near(xAt(scale, at(9, 40)), 80, 'the fold starts')
    near(xAt(scale, at(12, 50)), 108, 'halfway through the fold')
    near(xAt(scale, at(16)), 136, 'the fold ends')
    near(xAt(scale, at(18)), 376, '18:00')
  })

  test('a place on the axis gives back its moment', () => {
    near(timeAt(scale, 0), at(9), '0')
    near(timeAt(scale, 80), at(9, 40), '80')
    near(timeAt(scale, 108), at(12, 50), '108')
    near(timeAt(scale, 136), at(16), '136')
    near(timeAt(scale, 256), at(17), '256')
  })

  test('a fold takes less room where many share a narrow field', () => {
    assert.equal(foldRoom(1, WIDTH, 56), 56)
    assert.equal(foldRoom(3, 300, 56), 25)
    assert.equal(foldRoom(0, 100, 56), 56)
  })
})

describe('zoom and pan', () => {
  test('a view keeps between the whole scope and a pixel a second, inside the scope', () => {
    assert.deepEqual(clampView({ offset: -20, perMs: 1 }, field), {
      offset: 0,
      perMs: MOST_PER_MS,
    })
    const farthest = clampView({ offset: 50, perMs: 1e-9 }, field)
    near(farthest.perMs, fit, 'zoom')
    near(farthest.offset, 0, 'offset')
    // Four pixels a minute: 640 of live time and the fold make 696, 320 past the field.
    const far = clampView({ offset: 1000, perMs: 4 / MINUTE }, field)
    near(far.offset, 320, 'offset')
  })

  test('zooming in keeps the moment under the pointer where it stood', () => {
    const zoomed = zoomView(whole, 2, 40, field)
    near(zoomed.perMs, 4 / MINUTE, 'zoom')
    near(zoomed.offset, 40, 'offset')
    near(timeAt({ ...scale, perMs: zoomed.perMs }, zoomed.offset + 40), at(9, 20), 'moment')
  })

  test('the end of the scope holds a zoom at its edge', () => {
    const zoomed = zoomView({ offset: 320, perMs: 4 / MINUTE }, 2, WIDTH, field)
    // Eight pixels a minute: 1,280 of live time and the fold make 1,336.
    near(zoomed.offset, 1336 - WIDTH, 'offset')
    near(shownSpan(zoomed, field).end, at(18), 'end shown')
  })

  test('zooming out past the whole scope stops at it', () => {
    const out = zoomView(whole, 0.5, 100, field)
    near(out.perMs, fit, 'zoom')
    near(out.offset, 0, 'offset')
  })

  test('a zoom stops at a pixel a second', () => {
    const close = zoomView(whole, 1000, 0, field)
    near(close.perMs, MOST_PER_MS, 'zoom')
  })

  test('a span drawn across the field is shown from its start to its end', () => {
    const view = viewOfSpan({ start: at(16), end: at(17) }, field)
    near(view.perMs, WIDTH / (60 * MINUTE), 'zoom')
    const shown = shownSpan(view, field)
    near(shown.start, at(16), 'start')
    near(shown.end, at(17), 'end')
  })

  test('a span that holds the fold leaves the fold its width', () => {
    const view = viewOfSpan(scope, field)
    near(view.perMs, fit, 'zoom')
    near(view.offset, 0, 'offset')
  })
})

describe('what a field draws', () => {
  test("each stretch is drawn where its moments stand, a wait's part before the fold only", () => {
    const parts = drawnParts(main.segments, field, whole, now)
    assert.equal(parts.length, 6)
    const expected = [
      [0, 0, 40],
      [1, 40, 20],
      [2, 60, 20],
      [3, 136, 80],
      [4, 216, 40],
      [5, 256, 120],
    ]
    for (const [place, [index, x, width]] of expected.entries()) {
      const part = parts[place]
      assert.ok(part)
      assert.equal(part.index, index)
      near(part.x, x ?? Number.NaN, `x of ${index}`)
      near(part.width, width ?? Number.NaN, `width of ${index}`)
    }
  })

  test('a fold cuts a stretch that runs across it in two', () => {
    const across = [segment('tool', at(9, 30), at(16, 30))]
    const parts = drawnParts(across, field, whole, now)
    assert.equal(parts.length, 2)
    const [before, after] = parts
    assert.ok(before && after)
    near(before.x, 60, 'before x')
    near(before.width, 20, 'before width')
    near(after.x, 136, 'after x')
    near(after.width, 60, 'after width')
  })

  test('the field cuts a stretch at its start and draws none past its end', () => {
    const parts = drawnParts(main.segments, field, { offset: 40, perMs: 4 / MINUTE }, now)
    assert.ok(parts.length > 0)
    const [first] = parts
    assert.ok(first)
    assert.equal(first.index, 0)
    near(first.x, 0, 'first x')
    near(first.width, 40, 'first width')
    // Background starts at 456 pixels, 416 into a field 376 wide.
    assert.equal(parts.filter((part) => part.index === 5).length, 0)
  })

  test('a stretch still running is drawn until now', () => {
    const open = [segment('model', at(17, 30), null)]
    const [part] = drawnParts(open, field, whole, at(17, 45))
    assert.ok(part)
    near(part.x, 316, 'x')
    near(part.width, 30, 'width')
  })

  test('a pixel where parts thinner than a pixel stand shows the look that took most of it', () => {
    // The owner's choice of 30.11: «(в) Свёртка по столбцу пикселя». In the pixel from 10 to 11
    // the model takes 0.3 and 0.3, a tool 0.2 and a hook's wide part 0.2: the model's first part.
    const parts = [
      { index: 0, x: 10, width: 0.3 },
      { index: 1, x: 10.3, width: 0.2 },
      { index: 2, x: 10.5, width: 0.3 },
      { index: 3, x: 10.8, width: 19.2 },
    ]
    const looks = ['model', 'tool', 'model', 'hook']
    const columns = pixelColumns(parts, (index) => looks[index] ?? '', 100)
    assert.deepEqual(columns, [{ indexes: [0, 1, 2, 3], winner: 0, width: 1, x: 10 }])
  })

  test("a wide part's share of a pixel counts, and a thin part across two can lose both", () => {
    const parts = [
      { index: 0, x: 5, width: 5.8 },
      { index: 1, x: 10.8, width: 0.4 },
      { index: 2, x: 11.2, width: 18.8 },
    ]
    const looks = ['tool', 'human', 'model']
    const columns = pixelColumns(parts, (index) => looks[index] ?? '', 100)
    // 0.8 of the tool against 0.2 of the wait, then 0.2 of the wait against 0.8 of the model.
    assert.deepEqual(
      columns.map((column) => [column.x, column.winner, column.indexes.join(' ')]),
      [
        [10, 0, '0 1'],
        [11, 2, '1 2'],
      ],
    )
  })

  test('on a tie the look whose part comes first wins, whatever order the looks come in', () => {
    const parts = [
      { index: 0, x: 30, width: 0.5 },
      { index: 1, x: 30.5, width: 0.5 },
    ]
    for (const looks of [
      ['agent', 'gap'],
      ['gap', 'agent'],
    ]) {
      const [column] = pixelColumns(parts, (index) => looks[index] ?? '', 100)
      assert.equal(column?.winner, 0, looks.join(' '))
    }
  })

  test("the field's end cuts its last pixel, and a lane with no thin part has no column", () => {
    const parts = [
      { index: 0, x: 40, width: 9.5 },
      { index: 1, x: 49.5, width: 0.1 },
    ]
    const looks = ['model', 'tool']
    const [column] = pixelColumns(parts, (index) => looks[index] ?? '', 49.6)
    near(column?.width ?? 0, 0.6, 'width')
    assert.equal(column?.winner, 0)
    assert.deepEqual(
      pixelColumns(drawnParts(main.segments, field, whole, now), () => '', 376),
      [],
    )
  })

  test('a fold is drawn where it starts, and not once the view passed it', () => {
    const shown = drawnFolds(field, whole)
    assert.equal(shown.length, 1)
    const [mark] = shown
    assert.ok(mark)
    assert.equal(mark.index, 0)
    near(mark.x, 80, 'x')
    assert.equal(mark.width, 56)
    assert.deepEqual(drawnFolds(field, { offset: 320, perMs: 4 / MINUTE }), [])
  })
})

describe('the axis', () => {
  test('the hours the axis could name stand outside the fold', () => {
    // At two pixels a minute an hour is 120 pixels, the first step with room for a name. 10:00
    // to 15:00 fall in the fold; 16:00 stands at its end, outside it, where the fold's mark
    // ends: whether its name or the fold's length is written there is the placing's to say.
    const ticks = axisTicks(field, whole)
    assert.deepEqual(
      ticks.map((tick) => tick.at),
      [at(9), at(16), at(17), at(18)],
    )
    near(ticks[1]?.x ?? Number.NaN, 136, 'x of 16:00')
    near(ticks[2]?.x ?? Number.NaN, 256, 'x of 17:00')
  })

  test('a closer zoom names moments a smaller round step apart', () => {
    // Eight pixels a minute: ten minutes are 80 pixels, the first step with room. The field
    // shows 09:00 to the fold's end; 09:40 stands where the fold's mark starts and 16:00, at the
    // field's end, where it ends, both outside it.
    const ticks = axisTicks(field, { offset: 0, perMs: 8 / MINUTE })
    assert.deepEqual(
      ticks.map((tick) => tick.at),
      [at(9), at(9, 10), at(9, 20), at(9, 30), at(9, 40), at(16)],
    )
  })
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

describe('the overview', () => {
  test("each column's work against the busiest, none on the fold", () => {
    const columns = workColumns(day, scale, now)
    // 376 pixels make 94 columns of four; the 14 from 80 to 132 lie on the fold.
    assert.equal(columns.length, 80)
    assert.equal(columns.filter((column) => column.x >= 80 && column.x < 136).length, 0)
    const share = (x: number) => columns.find((column) => column.x === x)?.share ?? Number.NaN
    // From 09:10 to 09:30 both tracks work: four minutes of work in a column of two.
    near(share(20), 1, 'at 09:10')
    near(share(0), 0.5, 'at 09:00')
    near(share(60), 0.5, 'at 09:30')
    // The gap from 16:40 to 17:00 holds no work.
    near(share(216), 0, 'at 16:40')
  })
})

describe('the keyboard along a track', () => {
  test('arrows go to the next stretch and the one before, Home and End to the ends', () => {
    assert.equal(nextStretch(5, 2, 'ArrowRight'), 3)
    assert.equal(nextStretch(5, 2, 'ArrowLeft'), 1)
    assert.equal(nextStretch(5, 3, 'Home'), 0)
    assert.equal(nextStretch(5, 3, 'End'), 4)
  })

  test('a key at an end, a key on the end it names and any other key move nothing', () => {
    assert.equal(nextStretch(5, 4, 'ArrowRight'), null)
    assert.equal(nextStretch(5, 0, 'ArrowLeft'), null)
    assert.equal(nextStretch(5, 0, 'Home'), null)
    assert.equal(nextStretch(5, 2, 'Enter'), null)
    assert.equal(nextStretch(0, 0, 'End'), null)
  })

  test('the stretch nearest a moment: the one holding it, else the closest end', () => {
    const apart = [
      segment('model', at(9), at(9, 10)),
      segment('tool', at(9, 30), at(9, 40)),
      segment('model', at(17, 30), null),
    ]
    assert.equal(stretchAt(apart, at(9, 5), now), 0)
    assert.equal(stretchAt(apart, at(9, 12), now), 0)
    assert.equal(stretchAt(apart, at(9, 25), now), 1)
    assert.equal(stretchAt(apart, at(8), now), 0)
    assert.equal(stretchAt(apart, at(17, 40), at(17, 45)), 2)
  })
})

describe('stretches a fold holds', () => {
  test('one inside a fold is held whole; one that reaches past it is not', () => {
    assert.equal(withinFold(segment('human.prompt', at(10), at(12)), [fold], now), true)
    assert.equal(withinFold(segment('human.prompt', at(9, 30), at(16, 30)), [fold], now), false)
    assert.equal(withinFold(segment('model', at(9), at(9, 20)), [fold], now), false)
  })

  test('one still running is held while now stands inside the fold', () => {
    assert.equal(withinFold(segment('human.prompt', at(10), null), [fold], at(11)), true)
    assert.equal(withinFold(segment('human.prompt', at(10), null), [fold], at(17)), false)
  })
})
