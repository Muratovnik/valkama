import assert from 'node:assert/strict'

import { test } from 'vitest'

import { placeHint, placeRowPreview, placeWhole } from '@/shared/ui/hintPlacement.ts'

test('over a clamp narrower than a readable line the whole words are a readable line wide and cover the next column', () => {
  // A name clamped in a column 80px wide, under a readable line of 128px; the whole words' box
  // has 4px of padding. Held to the column, the name opened as a tower of a word a line.
  const lines = { left: 700, right: 780, top: 50, bottom: 90 }
  const setting = {
    inset: { left: 4, top: 4 },
    letter: { left: 700, top: 53 },
    lines,
    pad: 4,
    readable: 128,
    scale: 1,
    window: 1440,
  }
  // The text grows by 48px and the start, centre or end of its line stays aligned.
  for (const [align, left] of [
    ['start', 696],
    ['center', 672],
    ['end', 648],
  ] as const) {
    assert.deepEqual(placeWhole({ ...setting, align }), {
      left,
      top: 49,
      widest: 136,
      least: { block: 42, inline: 136 },
    })
  }
  // A column at the window's right edge: the box stays 8px short of it.
  const atEdge = placeWhole({
    ...setting,
    lines: { ...lines, left: 1352, right: 1432 },
  })
  assert.equal(atEdge.left, 1440 - 8 - 136)
  assert.equal(atEdge.widest, 136)
  // Drawn at half size, a column 40px wide on the window is 80px of its own type, and a readable
  // line of that type 64px on the window: the lines grow 24px out of the column's start.
  const half = placeWhole({
    ...setting,
    align: 'end',
    lines: { ...lines, right: 740 },
    pad: 2,
    scale: 0.5,
  })
  assert.equal(half.left, 700 - 2 - 24)
  assert.equal(half.widest, 136)
  // A column a readable line wide or wider keeps to itself, as a board tile's title does.
  const tile = placeWhole({ ...setting, lines: { ...lines, right: 950 } })
  assert.deepEqual(tile, { left: 696, top: 49, widest: 258, least: { block: 42, inline: 258 } })
  assert.equal(placeWhole({ ...setting, lines: { ...lines, right: 828 } }).widest, 136)
})

test('a full row name wraps before the figures and still fits a readable line and the window', () => {
  const row = {
    beforeFigures: 204,
    inset: { left: 4, top: 2 },
    letter: { left: 24, top: 50 },
    pad: 4,
    readable: 128,
    scale: 1,
    window: 390,
  }
  assert.deepEqual(placeWhole(row), { left: 20, top: 48, widest: 184 })
  assert.equal(placeWhole({ ...row, beforeFigures: 85 }).widest, 136)
  assert.equal(placeWhole({ ...row, window: 174 }).widest, 146)
  assert.equal(placeWhole({ ...row, scale: 0.5 }).widest, 368)
})

test('a long name points to its own record without covering the focused one in either direction', () => {
  const row = { left: 12, right: 204, top: 834, bottom: 881 }
  const settings = { row, height: 48, rem: 16, window: { height: 1000, width: 390 } }
  const next = { ...row, top: 881, bottom: 928 }
  const above = placeRowPreview({ ...settings, keep: next })
  assert.equal(above.rowPreview, 'top')
  assert.equal(above.top + settings.height, row.top - 6)
  assert.equal(above.left + above.widest, 382)
  const first = placeRowPreview({
    ...settings,
    heading: { ...row, top: 780, bottom: 834 },
    keep: null,
  })
  assert.equal(first.top, row.bottom + 6)
  const below = placeRowPreview({ ...settings, row: next, keep: row })
  assert.equal(below.rowPreview, 'bottom')
  assert.equal(below.top, next.bottom + 6)
  const short = placeRowPreview({ ...settings, row: next, keep: row, height: 96 })
  assert.equal(short.top + 96, row.top - 6)
  const atTop = placeRowPreview({ ...settings, row: { ...row, top: 8, bottom: 55 }, keep: null })
  assert.equal(atTop.top, 61)
})

const day = (left: number, right: number) => ({
  box: { left, right, top: 140, bottom: 200 },
  drawn: 'box' as const,
})

test('a hint is drawn no narrower beside a mark than it reads, and over the mark where neither side holds that', () => {
  // A phone 390px wide and a day's stack from 170 to 182: 170 - 14 = 156 on the left and
  // 390 - 182 - 14 = 194 on the right, under the 320px a mark asks and over 12rem.
  const phone = (least: number, mark = day(170, 182)) =>
    placeHint({
      aside: mark.box,
      kind: 'detail',
      least,
      list: null,
      mark,
      rem: 16,
      width: 300,
      window: 390,
    })
  const beside = phone(190)
  assert.equal(beside.side, 'right')
  assert.equal(beside.widest, 194)
  const above = phone(230)
  assert.equal(above.side, 'top')
  assert.equal(above.align, 'center')
  assert.equal(above.widest, undefined)
  // A side that holds the widest hint takes it, whatever it needs to read.
  assert.equal(phone(230, day(20, 32)).side, 'right')
})
