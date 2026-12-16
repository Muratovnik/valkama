/**
 * How a time axis writes its names on one line: which of the words it could write it does write,
 * and where each starts. A period chart's axis (`dayTicks`) and the timeline's (`TimelineAxis`)
 * place their names here, so the two keep the same room between names and move a name in from an
 * end alike.
 */

/** The room one name of a time axis needs, in pixels: how far apart the names it offers stand. */
export const LABEL_ROOM = 72

/** The room kept between two words on the axis, in pixels: a space of the page's grid. */
const LABEL_GAP = 8

/**
 * A word the axis could write: a moment's name or a fold's length. The words of one `group` are
 * one thing said at more or less length, a fold's length or its bare mark, and at most one of
 * them is written.
 */
export interface AxisLabel {
  group: string
  key: string
  /** Which word is written first where two would touch: the lower rank. */
  rank: number
  /** How wide the word is drawn, in pixels. */
  width: number
  /** Where the word's middle stands in the field. */
  x: number
}

/**
 * Where each word the axis writes starts in the field, by its key: each word in rank order, by
 * its middle where the field holds it whole and moved in from an end where it would hang past it,
 * the way `ChartTicks` places a name, written where it keeps `gap` from every word written
 * before it and left out where it does not. A word wider than the field is never written.
 */
export function placeLabels(
  labels: readonly AxisLabel[],
  width: number,
  gap = LABEL_GAP,
): Map<string, number> {
  const written = new Map<string, number>()
  const boxes: { end: number; start: number }[] = []
  const groups = new Set<string>()
  const order = [...labels].sort((left, right) => left.rank - right.rank || left.x - right.x)
  for (const label of order) {
    if (groups.has(label.group) || label.width > width) continue
    const start = Math.min(Math.max(0, label.x - label.width / 2), width - label.width)
    const end = start + label.width
    if (boxes.some((box) => start < box.end + gap && end + gap > box.start)) continue
    boxes.push({ end, start })
    groups.add(label.group)
    written.set(label.key, start)
  }
  return written
}
