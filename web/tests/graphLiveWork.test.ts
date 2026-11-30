/**
 * Which live work on the graph is work going on now: only a turn running on the item, which
 * makes its lines live and its frame count it. Holding, waiting and silence are not. And the
 * scale a live mark keeps one size on the screen by, at any zoom.
 */
import { describe, expect, it } from 'vitest'

import { liveMarkScaleAt, workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

describe('work going on', () => {
  it('is only a turn running now, not an item held aside, a session waiting or fallen silent', () => {
    expect(workGoesOn({ state: 'working' })).toBe(true)
    expect(workGoesOn({ state: 'held' })).toBe(false)
    expect(workGoesOn({ state: 'waiting', long: false, asks: false })).toBe(false)
    expect(workGoesOn({ state: 'waiting', long: true, asks: true })).toBe(false)
    expect(workGoesOn({ state: 'quiet', quiet_since: '2026-11-02T08:00:00Z' })).toBe(false)
    expect(workGoesOn(undefined)).toBe(false)
  })
})

/** A zoom from `from` down to `to`, in many small steps, as a wheel takes the camera out. */
const zoomsBetween = (from: number, to: number, count = 400) =>
  Array.from({ length: count + 1 }, (_, index) => from * (to / from) ** (index / count))

describe("a live mark's size on the screen", () => {
  it("is the field's own at zoom 1, and twice and four times as many units at a half and a quarter", () => {
    expect(liveMarkScaleAt(1)).toBe(1)
    expect(liveMarkScaleAt(0.5)).toBe(2)
    expect(liveMarkScaleAt(0.25)).toBe(4)
  })

  it('stays within an eighth of a halving of one size on the screen at any zoom', () => {
    const zooms = zoomsBetween(1.45, 0.01)
    const onScreen = zooms.map((zoom) => zoom * liveMarkScaleAt(zoom))
    expect(onScreen).toHaveLength(401)
    expect(Math.min(...onScreen)).toBeGreaterThanOrEqual(2 ** (-1 / 8) - 1e-9)
    expect(Math.max(...onScreen)).toBeLessThanOrEqual(2 ** (1 / 8) + 1e-9)
  })

  it('changes four times in a halving of the zoom, not at every step of a wheel', () => {
    const scales = new Set(zoomsBetween(1, 0.5).map((zoom) => liveMarkScaleAt(zoom)))
    expect([...scales].toSorted((a, b) => a - b)).toEqual([1, 2 ** 0.25, 2 ** 0.5, 2 ** 0.75, 2])
  })

  it("is the field's own size for a zoom the camera cannot have", () => {
    expect(liveMarkScaleAt(0)).toBe(1)
    expect(liveMarkScaleAt(-1)).toBe(1)
    expect(liveMarkScaleAt(Number.NaN)).toBe(1)
    expect(liveMarkScaleAt(Number.POSITIVE_INFINITY)).toBe(1)
  })
})
