/**
 * Whether a scroll under a shown hint is the page's own doing. A live chart that reads itself
 * again can make the page longer or shorter, and the browser then moves the scroller by itself, to
 * keep what is read in place or because there is no longer so far to scroll. The reader has not
 * stirred, so the hint they are reading stays (`hintManager.ts`).
 */
import { notePress } from '@/shared/ui/hintPress.ts'

/** How far each box round the shown hint's anchor could scroll as the hint opened. */
let ranges = new Map<Node, number>()
/** The reader turned the wheel or pressed a key since the hint opened. */
let steered = false

const rangeOf = ({ clientHeight, clientWidth, scrollHeight, scrollWidth }: Element) =>
  scrollHeight - clientHeight + (scrollWidth - clientWidth)

/** Notes how far what holds `anchor` can scroll, as its hint opens. */
export function noteScrollers(anchor: Element) {
  steered = false
  ranges = new Map()
  for (let box = anchor.parentElement; box; box = box.parentElement) ranges.set(box, rangeOf(box))
}

/**
 * The page scrolled `scroller`: it holds more or less than it did as the hint opened, and no
 * wheel or key came since. A scroll by a script over an unchanged page is not told apart.
 */
export function scrolledByPage(scroller: Node) {
  const box = scroller instanceof Document ? scroller.documentElement : scroller
  const range = ranges.get(box)
  return !steered && range !== undefined && box instanceof Element && rangeOf(box) !== range
}

const steer = () => {
  steered = true
}

/** Hears the reader's own ways to scroll, until `signal`. */
export function hearSteering(signal: AbortSignal) {
  const heard = { capture: true, passive: true, signal }
  document.addEventListener(
    'wheel',
    () => {
      steer()
      // What the wheel brings under a pointer that was pressed, the reader asked for.
      notePress(null)
    },
    heard,
  )
  document.addEventListener('keydown', steer, heard)
}
