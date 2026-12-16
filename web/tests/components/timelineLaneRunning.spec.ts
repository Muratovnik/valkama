/**
 * A lane of a track's states (`TimelineLane`) where the stretch still running is thinner than a
 * pixel. The oracle is the lane's contract: a stretch still running is hatched, the one sign of a
 * figure not final yet, and a pixel a state thinner than a pixel stands in is drawn by one column
 * over the parts. So the column of a pixel that holds a running stretch carries the hatch, whoever
 * won the pixel's look, and a column with no running stretch in it carries none.
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import TimelineLane from '@/shared/ui/TimelineLane.vue'
import type { LaneMark } from '@/shared/ui/timelineMarks.ts'

/** A field of ten pixels over ten seconds: a pixel a second, no fold. */
const field = { folds: [], foldWidth: 56, scope: { end: 10_000, start: 0 }, width: 10 }
const view = { offset: 0, perMs: 1 / 1000 }

/** A made-up stretch of a track's states, in milliseconds from the scope's start. */
function stretch(key: string, look: string, start: number, end: number | null): LaneMark {
  const height = look === 'external' ? 'low' : 'full'
  return { end, height, hint: null, key, look, name: key, slot: 4, start }
}

function columns(marks: LaneMark[], now: number) {
  const lane = mount(TimelineLane, {
    props: { field, kind: 'states', label: 'Main', marks, now, view },
  })
  const drawn = lane.findAll('rect[data-mark="column"]').map((column) => ({
    hatched: column.classes().includes('hatched'),
    look: column.attributes('data-look'),
    open: column.attributes('data-open') !== undefined,
    parts: column.attributes('data-parts'),
    x: column.attributes('x'),
  }))
  lane.unmount()
  return drawn
}

it('walks between focusable stretches and leaves modified arrows alone', async () => {
  const marks = [stretch('one', 'model', 0, 4000), stretch('two', 'tool', 4000, 8000)]
  const lane = mount(TimelineLane, {
    attachTo: document.body,
    props: { field, kind: 'states', label: 'Main', marks, now: 9000, view },
  })
  const first = lane.get('[aria-label="one"]')
  const last = lane.get('[aria-label="two"]')
  ;(first.element as SVGElement).focus()
  await first.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
  expect(document.activeElement).toBe(first.element)
  await first.trigger('keydown', { key: 'ArrowRight' })
  expect(document.activeElement).toBe(last.element)
  await last.trigger('keydown', { key: 'Home' })
  expect(document.activeElement).toBe(first.element)
  expect(lane.emitted('reach')).toEqual([[1], [0]])
  lane.unmount()
})

describe('a running stretch thinner than a pixel', () => {
  it('keeps its hatch in its column where an earlier stretch of its look won the pixel', () => {
    // The model from the start to 7.5 s, a hook to 7.8 s, and the model again, running at 7.9 s:
    // the pixel from 7 s holds half of the first model, the hook and the running model.
    const marks = [
      stretch('model', 'model', 0, 7500),
      stretch('hook', 'hook', 7500, 7800),
      stretch('running', 'model', 7800, null),
    ]
    expect(columns(marks, 7900)).toEqual([
      { hatched: true, look: 'model', open: true, parts: '0 1 2', x: '7' },
    ])
  })

  it('keeps its hatch in its column where another look won the pixel', () => {
    // A tool to 7.8 s, and the wait for the model service running from there for a tenth of
    // a second: the tool takes most of the pixel.
    const marks = [stretch('tool', 'tool', 0, 7800), stretch('running', 'external', 7800, null)]
    expect(columns(marks, 7900)).toEqual([
      { hatched: true, look: 'tool', open: true, parts: '0 1', x: '7' },
    ])
  })

  it('leaves unhatched a column where every stretch has ended', () => {
    // The same pixel once the run is over: the last stretch ended where the other one did.
    const marks = [stretch('tool', 'tool', 0, 7800), stretch('wait', 'external', 7800, 7900)]
    expect(columns(marks, 9000)).toEqual([
      { hatched: false, look: 'tool', open: false, parts: '0 1', x: '7' },
    ])
  })
})
