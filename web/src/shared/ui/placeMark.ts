/**
 * The passage a link led to, painted over the text without touching it (CSS Custom Highlight
 * API; `text-place` in `base.css`). A browser without it still brings the reader to the place.
 * One passage is marked at a time.
 */
const NAME = 'text-place'

const registry = () =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function'
    ? CSS.highlights
    : null

let marked: Range | null = null

export function markPlace(range: Range): void {
  marked = range
  registry()?.set(NAME, new Highlight(range))
}

/** Take the mark away: any, or only the one its owner made. */
export function unmarkPlace(range?: Range | null): void {
  if (range !== undefined && range !== marked) return
  marked = null
  registry()?.delete(NAME)
}

/** Scroll the passage into the middle of what scrolls it, where it does not stand in sight. */
export function showPlace(range: Range, scroller?: HTMLElement | null): void {
  const node = range.startContainer.parentElement
  if (!scroller) {
    node?.scrollIntoView({ block: 'center' })
    return
  }
  const box = scroller.getBoundingClientRect()
  const { bottom, top } = range.getBoundingClientRect()
  if (top < box.top || bottom > box.bottom)
    scroller.scrollTop += top - box.top - Math.max(0, (box.height - (bottom - top)) / 3)
}
