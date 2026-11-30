/**
 * How the timeline's tracks paint what they draw (`paintOf`, `seriesFill.css`) and which look a
 * state is (`lookOf`). Any two looks can stand side by side in a lane, so every pair of the nine
 * is held to what the palette owes neighbours in a stack (`seriesColors.test.ts`): an OKLab
 * distance of 0.15 to an ordinary eye and of 0.08 under protanopia and deuteranopia, measured on
 * the colours the screen paints, a quiet tone mixed toward the ground as the stylesheet mixes it.
 * The gap says nothing was observed, so its outline is the least of a lane and still stands off
 * the ground. The colour science is `paletteColors.ts`, not the product's.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { describe, test } from 'vitest'

import type { SeriesSlot } from '@/shared/lib/seriesColors.ts'
import type { LookPaint, StateLook } from '@/shared/ui/timelineGeometry.ts'
import { lookOf, LOOKS, paintOf } from '@/shared/ui/timelineGeometry.ts'

import { apart, contrast, token } from './paletteColors.ts'

/** The share of its hue a tone keeps against the ground, as `seriesFill.css` mixes it. */
function shareOf(tone: 'bare' | 'quiet') {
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

/** What a look fills its stretch with: its hue, its quiet tone, or the ground where it is bare. */
function painted(paint: LookPaint) {
  if (paint.tone === 'bare') return token('--color-canvas')
  return paint.tone === 'quiet' ? toward(hueOf(paint.slot), shareOf('quiet')) : hueOf(paint.slot)
}

const bareOutline = (paint: LookPaint) => toward(hueOf(paint.slot), shareOf('bare'))

const VISIONS = ['ordinary', 'protanopia', 'deuteranopia'] as const

/** Each pair of looks closer than the palette's neighbours may be, with its three distances. */
function shortPairs(looks: readonly (readonly [StateLook, string])[]) {
  const short: [string, string][] = []
  for (const [index, [one, first]] of looks.entries())
    for (const [other, second] of looks.slice(index + 1)) {
      const [ordinary = 0, protanopia = 0, deuteranopia = 0] = VISIONS.map((vision) =>
        apart(first, second, vision),
      )
      if (ordinary < 0.15 || protanopia < 0.08 || deuteranopia < 0.08)
        short.push([
          `${one}~${other}`,
          [ordinary, protanopia, deuteranopia].map((value) => value.toFixed(3)).join(' '),
        ])
    }
  return short
}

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

  test('the states of work are solid, the waits for a person and the service quiet, the gap bare', () => {
    for (const look of ['background', 'compaction', 'hook', 'model', 'tool', 'agent'] as const)
      assert.equal(paintOf(look).tone, undefined, look)
    assert.equal(paintOf('human').tone, 'quiet')
    assert.equal(paintOf('external').tone, 'quiet')
    assert.equal(paintOf('gap').tone, 'bare')
  })

  test('every pair of the nine looks stays apart for every reader', () => {
    const looks = LOOKS.map((look) => [look, painted(paintOf(look))] as const)
    assert.equal(looks.length, 9)
    assert.deepEqual(shortPairs(looks), [])
  })

  test('the check finds the pairs the paints before 2026-11-30 made too close', () => {
    // The present control of the empty list above: the same reading of the earlier paints, work
    // in slots 1 to 5, a person's wait quiet in 6, an agent's and the service's quiet neutrals.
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
    const looks = LOOKS.map((look) => [look, painted(before[look])] as const)
    assert.equal(looks.length, 9)
    assert.deepEqual(
      shortPairs(looks).map(([pair]) => pair),
      ['tool~compaction', 'hook~external', 'human~agent', 'agent~external'],
    )
  })

  test("the gap's outline is dimmer than every other look and still stands off the ground", () => {
    const ground = token('--color-canvas')
    const outline = bareOutline(paintOf('gap'))
    const least = Math.min(
      ...LOOKS.filter((look) => look !== 'gap').map((look) =>
        contrast(painted(paintOf(look)), ground),
      ),
    )
    assert.ok(contrast(outline, ground) < least, `${contrast(outline, ground)} ≥ ${least}`)
    assert.ok(contrast(outline, ground) >= 1.5, `${contrast(outline, ground)}`)
  })
})
