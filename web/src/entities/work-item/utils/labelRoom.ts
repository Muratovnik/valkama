/**
 * How many label chips one line has room for.
 *
 * A tile's labels used to wrap, and every row of chips cost the 28px a chip's
 * pointer target takes, so three labels in a narrow column stood one per row
 * and the tile grew by a row each. One line holds as many whole chips as fit,
 * in order, and keeps room for the button that counts the rest.
 */
export interface ChipLine {
  /** The drawn width of each candidate chip, in order, in px. */
  chips: readonly number[]
  /** The gap between two marks on the line, in px. */
  gap: number
  /** The width of the line, in px. */
  line: number
  /** How many labels the item has, candidates or not. */
  total: number
  /** The width of the button that counts the labels left out, in px. */
  more: (remaining: number) => number
}

/** A later chip can cost less than the count it replaces. Try every prefix. */
export function chipsThatFit({ chips, gap, more, line, total }: ChipLine): number {
  let used = 0
  let room = 0
  for (const [index, width] of chips.entries()) {
    const next = used + (index ? gap : 0) + width
    const left = total - (index + 1)
    if (next > line) break
    used = next
    if (!left || next + gap + more(left) <= line) room = index + 1
  }
  return room
}
