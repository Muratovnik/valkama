/**
 * Who moved the highlight of a list whose field keeps focus and names its highlighted row
 * (`aria-activedescendant`): the hint manager's view of it (`hintManager.ts`). A key that moves
 * the highlight is the reader walking the rows, and focus stands on the row it lands on. Any other
 * highlight is the page's: the one it puts on the rows a typed word brought, on rows arriving
 * after a key that opened the list again, as Ctrl+K reopens the task finder on its words, or on a
 * field Tab reached; and the pointer's, whose own hints are its own.
 */

/** The keys that move a list's highlight, the ones a reader walks its rows by. */
const MOVING_KEYS = new Set([
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'End',
  'Home',
  'PageDown',
  'PageUp',
])

/** Keys held with another, which are no act of their own. */
const MODIFIERS = new Set(['Alt', 'Control', 'Meta', 'Shift'])

/** Keys that act on what has focus or dismiss a layer, rather than move focus themselves. */
const ACTING_KEYS = new Set(['Enter', ' ', 'Escape'])

/** Enter and Space on a jump such as "First result" are navigation. The destination
 * should show its cut words just as it would on an arrow key. Ordinary actions, including
 * opening a layer and returning from one, still suppress a hint on the new focus. */
export function movesFocus(event: KeyboardEvent) {
  return (
    !ACTING_KEYS.has(event.key) ||
    (event.key !== 'Escape' &&
      event.target instanceof Element &&
      event.target.closest('[data-hint-jump]') !== null)
  )
}

/** Where the manager follows the highlight, for the life of its listeners. */
export interface HighlightWalk {
  /** Hear the highlight of `target`, the element focus is on now, or of none. */
  follow: (target: Element | null) => void
  /** The last highlight was a key's move, and the reader has done nothing else since. */
  walked: () => boolean
}

/**
 * Follows the highlight until `signal` aborts, calling `moved` each time the followed element
 * names another row, or none. A highlight is a key's move only when it changes in the task of a
 * key that moves (`MOVING_KEYS`), as the list answers that key; one that changes later is the
 * page's. Ctrl+K stood for a move until the next act, so the row the reopened finder highlighted
 * on its arriving rows laid its words, and the first Escape took them down instead of the finder.
 */
export function walkHighlight(signal: AbortSignal, moved: () => void): HighlightWalk {
  let stepping = false
  let walked = false
  const highlights = new MutationObserver(() => {
    walked = stepping
    moved()
  })
  const captured = { capture: true, signal }
  const off = () => {
    walked = false
  }
  document.addEventListener(
    'keydown',
    (event) => {
      if (MODIFIERS.has(event.key)) return
      walked = false
      if (!MOVING_KEYS.has(event.key)) return
      // The list answers the key in its own handlers and their updates, before the next task.
      stepping = true
      setTimeout(() => {
        stepping = false
      })
    },
    captured,
  )
  document.addEventListener('input', off, captured)
  document.addEventListener('pointerdown', off, captured)
  // A move the pointer made, not one a scroll put under it: a highlight it moves is its own.
  document.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType !== 'touch' && (event.movementX || event.movementY)) off()
    },
    captured,
  )
  signal.addEventListener('abort', () => highlights.disconnect())
  return {
    follow(target) {
      highlights.disconnect()
      if (target) highlights.observe(target, { attributeFilter: ['aria-activedescendant'] })
    },
    walked: () => walked,
  }
}
