/**
 * How the timeline's tracks paint what they draw (`paintOf`, `seriesFill.css`), how tall each look
 * stands (`heightOf`) and which look a state is (`lookOf`), held to the owner's choice of
 * 2026-11-30: work fills a lane's band, what is observed outside work stands as its lower band,
 * the gap is a muted outline round the whole band; every filled look stands at 3:1 or more on the
 * ground, as a chart's mark does (DESIGN.md), and the wait for the model service has a hue of its
 * own. Two looks of one height can stand side by side in a lane, so each such pair is held to what
 * the palette owes neighbours in a stack (`seriesColors.test.ts`): an OKLab distance of 0.15 to an
 * ordinary eye and of 0.08 under protanopia and deuteranopia, measured on the colours the screen
 * paints — a toned hue mixed toward the ground as the stylesheet mixes it, the gap by the outline
 * it draws, which is all a gap one pixel wide shows. Two looks of two heights are told apart by
 * their height. The colour science is `paletteColors.ts`, not the product's.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { describe, test } from 'vitest'

import type { SeriesSlot, SeriesTone } from '@/shared/lib/seriesColors.ts'
import type { LookPaint, StateLook } from '@/shared/ui/timelineGeometry.ts'
import { heightOf, lookOf, LOOKS, paintOf } from '@/shared/ui/timelineGeometry.ts'
import { callMarks, STRIP_PAINTS } from '@/shared/ui/timelineMarks.ts'

import { apart, contrast, token } from './paletteColors.ts'

/** The share of its hue a tone keeps against the ground, as `seriesFill.css` mixes it. */
function shareOf(tone: SeriesTone) {
  const rules = readFileSync(new URL('../src/shared/ui/seriesFill.css', import.meta.url), 'utf8')
  const found = new RegExp(
    String.raw`--series-${tone}: color-mix\(in srgb, var\(--series-hue\) (\d+)%, var\(--color-canvas\)\)`,
    'u',
  ).exec(rules)
  assert.ok(found, `no ${tone} tone in seriesFill.css`)
  return Number(found[1]) / 100
}

/** One channel of a colour written `#rrggbb`, the one starting at `start`. */
const byte = (color: string, start: number) => Number.parseInt(color.slice(start, start + 2), 16)

/** A hue mixed toward the ground by a share, in sRGB as `color-mix` does, to the screen's byte. */
function toward(hex: string, share: number) {
  const ground = token('--color-canvas')
  const mixed = [1, 3, 5].map((start) =>
    Math.round(byte(hex, start) * share + byte(ground, start) * (1 - share)),
  )
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

const hueOf = (slot: SeriesSlot) => token(`--color-series-${slot}`)

/** What a look draws: its hue, or its tone of it — for a bare look the outline round the ground. */
const drawn = (paint: LookPaint) =>
  paint.tone ? toward(hueOf(paint.slot), shareOf(paint.tone)) : hueOf(paint.slot)

const VISIONS = ['ordinary', 'protanopia', 'deuteranopia'] as const

type Drawn = readonly (readonly [StateLook, string])[]

/** Every pair of looks of one height, by what each draws. */
function pairsOfOneHeight(looks: Drawn) {
  return looks.flatMap(([one, first], index) =>
    looks
      .slice(index + 1)
      .filter(([other]) => heightOf(other) === heightOf(one))
      .map(([other, second]) => [`${one}~${other}`, first, second] as const),
  )
}

/** Each pair of looks of one height closer than the palette's neighbours may be. */
function shortPairs(looks: Drawn) {
  return pairsOfOneHeight(looks).flatMap(([pair, first, second]) => {
    const [ordinary = 0, protanopia = 0, deuteranopia = 0] = VISIONS.map((vision) =>
      apart(first, second, vision),
    )
    return ordinary < 0.15 || protanopia < 0.08 || deuteranopia < 0.08
      ? [[pair, [ordinary, protanopia, deuteranopia].map((value) => value.toFixed(3)).join(' ')]]
      : []
  })
}

const drawnLooks = (paints: (look: StateLook) => LookPaint) =>
  LOOKS.map((look) => [look, drawn(paints(look))] as const)

test('a call gives the duration formatter milliseconds for all of its measured times', () => {
  const [mark] = callMarks(
    {
      id: 'track',
      name: 'Track',
      parentId: null,
      segments: [],
      calls: [
        {
          id: 'call',
          kind: 'call',
          tool: 'read',
          start: 5000,
          end: 20_000,
          heldSeconds: 7,
          heldBackgroundSeconds: 3,
          ranSeconds: 15,
        },
      ],
    },
    20_000,
    {
      calls: {
        background: 'Background',
        held: 'Held',
        ran: 'Ran',
        unnamed: 'Unnamed',
        hook: String,
      },
      column: { head: '', note: '' },
      outsideClaim: '',
      provisional: '',
      running: 'Running',
      card: () => '',
      inState: String,
      length: (milliseconds) => `${milliseconds} ms`,
      span: () => 'Interval',
      state: String,
    },
  )
  assert.equal(
    mark?.name,
    'read, Unnamed, Interval, Held 7000 ms, Background 3000 ms, Ran 15000 ms',
  )
})

describe('looks', () => {
  test('every wait for a person is one look, every wait for another agent another', () => {
    assert.equal(lookOf('human.question'), 'human')
    assert.equal(lookOf('human.notice'), 'human')
    // A subagent waiting for the main session waits for an agent, not for a person.
    assert.equal(lookOf('human.parent'), 'agent')
    assert.equal(lookOf('subagent'), 'agent')
  })

  test('the states of work, the service and the gap are each their own look', () => {
    assert.equal(lookOf('tool'), 'tool')
    assert.equal(lookOf('background'), 'background')
    assert.equal(lookOf('external'), 'external')
    assert.equal(lookOf('gap'), 'gap')
  })

  test('work fills the band, what is observed outside work stands low, the gap is the band', () => {
    // The owner's choice of 2026-11-30: the background command is observed outside work.
    for (const look of ['model', 'tool', 'hook', 'compaction', 'gap'] as const)
      assert.equal(heightOf(look), 'full', look)
    for (const look of ['human', 'external', 'agent', 'background'] as const)
      assert.equal(heightOf(look), 'low', look)
    assert.equal(paintOf('gap').tone, 'bare')
  })

  test('every look but the gap stands at 3:1 or more on the ground', () => {
    const ground = token('--color-canvas')
    const filled = drawnLooks(paintOf).filter(([look]) => look !== 'gap')
    assert.equal(filled.length, 8)
    const under = filled
      .map(([look, color]) => [look, contrast(color, ground).toFixed(2)] as const)
      .filter(([, ratio]) => Number(ratio) < 3)
    assert.deepEqual(under, [])
  })

  test('the wait for the model service has a hue no other look has', () => {
    const others = LOOKS.filter((look) => look !== 'external').map((look) => paintOf(look).slot)
    assert.equal(others.length, 8)
    assert.ok(!others.includes(paintOf('external').slot), String(paintOf('external').slot))
  })

  test('every pair of looks of one height stays apart for every reader', () => {
    const looks = drawnLooks(paintOf)
    assert.equal(looks.length, 9)
    // Five looks fill or outline the whole band and four stand low: ten pairs and six.
    assert.equal(pairsOfOneHeight(looks).length, 16)
    assert.deepEqual(shortPairs(looks), [])
  })

  test('the check finds the pairs a solid background and the paints of 2026-11-29 make too close', () => {
    // The present controls of the empty list above, read the same way. The background's blue,
    // solid, stands too near the sixth hue the service now has, which is why it is soft.
    const solid = (look: StateLook): LookPaint =>
      look === 'background' ? { slot: 1 } : paintOf(look)
    assert.deepEqual(
      shortPairs(drawnLooks(solid)).map(([pair]) => pair),
      ['background~external'],
    )
    // Work in slots 1 to 5, a person's wait quiet in 6, an agent's and the service's quiet
    // neutrals, at the heights of today.
    const before: Record<StateLook, LookPaint> = {
      agent: { slot: 'other', tone: 'quiet' },
      background: { slot: 1 },
      compaction: { slot: 2 },
      external: { slot: 'apart', tone: 'quiet' },
      gap: { slot: 'apart', tone: 'bare' },
      hook: { slot: 3 },
      human: { slot: 6, tone: 'quiet' },
      model: { slot: 4 },
      tool: { slot: 5 },
    }
    assert.deepEqual(
      shortPairs(drawnLooks((look) => before[look])).map(([pair]) => pair),
      ['tool~compaction', 'human~agent', 'agent~external'],
    )
  })

  test("the gap's outline is dimmer than every other look and still stands off the ground", () => {
    const ground = token('--color-canvas')
    const outline = drawn(paintOf('gap'))
    const least = Math.min(
      ...LOOKS.filter((look) => look !== 'gap').map((look) =>
        contrast(drawn(paintOf(look)), ground),
      ),
    )
    assert.ok(contrast(outline, ground) < least, `${contrast(outline, ground)} ≥ ${least}`)
    assert.ok(contrast(outline, ground) >= 1.5, `${contrast(outline, ground)}`)
  })

  test("in grey the gap's outline reads apart from every look of the band's whole height", () => {
    // A gap one pixel wide is a line the band's height, as a mark of work that wide is, so in grey
    // their lightness alone tells them apart: a ratio of 1.5, the review's floor, or more.
    const outline = drawn(paintOf('gap'))
    const whole = LOOKS.filter((look) => look !== 'gap' && heightOf(look) === 'full')
    assert.equal(whole.length, 4)
    const near = whole
      .map((look) => [look, contrast(drawn(paintOf(look)), outline).toFixed(2)] as const)
      .filter(([, ratio]) => Number(ratio) < 1.5)
    assert.deepEqual(near, [])
  })
})

/** The ink a card's strip writes its words in, as `TimelineLane.vue` names it. */
function wordInk() {
  const lane = readFileSync(new URL('../src/shared/ui/TimelineLane.vue', import.meta.url), 'utf8')
  const found = /\.lane-word \{\s*fill: var\((--[\w-]+)\);/u.exec(lane)
  assert.ok(found?.[1], 'no ink for .lane-word in TimelineLane.vue')
  return token(found[1])
}

describe("the card's strip", () => {
  test('its words stand at 4.5:1 on every fill, and every fill at 3:1 on the ground', () => {
    // The product draws one theme whichever scheme the system asks for (DESIGN.md: «The shell is
    // dark throughout»), so its tokens stand for the light scheme and the dark one alike.
    const ground = token('--color-canvas')
    const ink = wordInk()
    const rows = Object.entries(STRIP_PAINTS)
    assert.equal(rows.length, 4)
    const under = rows.flatMap(([row, paint]) => {
      const fill = drawn(paint)
      return [
        ...(contrast(ink, fill) < 4.5 ? [`${row} words ${contrast(ink, fill).toFixed(2)}`] : []),
        ...(contrast(fill, ground) < 3 ? [`${row} fill ${contrast(fill, ground).toFixed(2)}`] : []),
      ]
    })
    assert.deepEqual(under, [])
  })

  test('no work stays as far from the background and a wait for a person as neighbours do', () => {
    // Both stand outside work in the lanes under the strip, so no work keeps the palette's
    // distance to each: 0.15 to an ordinary eye, 0.08 under protanopia and deuteranopia.
    assert.ok(STRIP_PAINTS.idle, 'no row of no work in the strip')
    const idle = drawn(STRIP_PAINTS.idle)
    const near = (['background', 'human'] as const)
      .flatMap((look) =>
        VISIONS.map((vision) => [look, vision, apart(idle, drawn(paintOf(look)), vision)] as const),
      )
      .filter(([, vision, distance]) => distance < (vision === 'ordinary' ? 0.15 : 0.08))
    assert.deepEqual(near, [])
  })
})
