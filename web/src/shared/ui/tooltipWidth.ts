/**
 * How wide the window's one hint (`TooltipHost`) is drawn, worked out before it is: the host
 * decides from it whether the hint fits on the side its element asks for. Each estimate reads
 * the same tokens the hint is laid out by, so a change of a token moves both.
 */
import { drawnWidth } from '@/shared/lib/textWidth.ts'
import type { Figures } from '@/shared/lib/textWidth.ts'
import type { TooltipBody } from '@/shared/ui/tooltipAnchors.ts'
import { noteText } from '@/shared/ui/tooltipAnchors.ts'

/** The root's tokens, as the hint is drawn by them: a length in px, and a font. */
function tokens() {
  const root = getComputedStyle(document.documentElement)
  return {
    px: (name: string) => Number.parseFloat(root.getPropertyValue(name)) || 0,
    font: (name: string) => root.getPropertyValue(name).trim(),
  }
}

/**
 * How wide the hint's lines are drawn, its padding and its border (`.tooltip-hint`) included:
 * its element's own words first while they are cut, its text, its note.
 */
export function hintWidth(lines: readonly string[]): number {
  const { px, font } = tokens()
  const note = font('--font-detail')
  return Math.max(0, ...lines.map((line) => drawnWidth(line, note))) + 2 * (px('--space-2') + 1)
}

/** A readable line takes the width of sixteen zero characters in the text's font. */
export const readableWidth = (font: string) => drawnWidth('0'.repeat(16), font)

/** Natural width and minimum readable width of a grid hint, including padding and borders. */
export function bodyWidths(body: TooltipBody): { least: number; width: number } {
  const { px, font } = tokens()
  const [note, label] = [font('--font-detail'), font('--font-label')]
  const widest = (texts: readonly (string | undefined)[], drawn = note, figures?: Figures) =>
    Math.max(0, ...texts.map((text = '') => drawnWidth(text, drawn, figures)))
  // `.tooltip-body`: the room between columns, and the swatch's size.
  const gap = px('--space-2')
  const series = body.head.slot !== undefined
  const swatched = series || body.rows.some((row) => row.slot !== undefined)
  const swatch = swatched ? px('--space-2') + gap : 0
  const quiet = body.quiet ?? []
  // A quiet name starts where the swatch does, and so does a head's that is no series; a row's
  // name, and a series head's, after it.
  const name = Math.max(
    0,
    widest([body.head.name], label) - (series ? 0 : swatch),
    widest(quiet.map((line) => line.name)) - swatch,
    ...body.rows.map((row) => drawnWidth(row.name, row.key ? label : note)),
  )
  // Figures and shares are drawn in figures of one width (`.tooltip-body-figure`).
  const figures = widest(
    [body.head.figure, ...quiet.map((line) => line.figure), ...body.rows.map((row) => row.figure)],
    note,
    'tabular',
  )
  const shares = body.rows.some((row) => row.share)
    ? gap +
      widest(
        body.rows.map((row) => row.share),
        note,
        'tabular',
      )
    : 0
  // A row's inset, then the hint's own padding and border (`.tooltip-hint-body`).
  const inset = 2 * px('--space-1') + 2 * (px('--space-1') + 1)
  const fixed = swatch + gap + figures + shares + inset
  const notes = widest((body.notes ?? []).map((note) => noteText(note))) + inset
  return {
    width: Math.max(fixed + name, notes),
    least: fixed + Math.min(name, readableWidth(label)),
  }
}
