/**
 * Who moved the highlight of a list whose field keeps focus and names its highlighted row
 * (`aria-activedescendant`): the hint manager's view of it (`hintManager.ts`). A key that moves
 * the highlight is the reader walking the rows, and focus stands on the row it lands on; a key
 * that types is not, since the rows its words bring, and the one the page highlights on them, are
 * the page's answer; nor is the pointer, whose own hints are its own.
 */

/** Where the manager follows the highlight, for the life of its listeners. */
export interface HighlightWalk {
  /** Hear the highlight of `target`, the element focus is on now, or of none. */
  follow: (target: Element | null) => void
  /** Since the last key that moves, the reader neither typed, pressed nor moved the pointer. */
  walked: () => boolean
}

/**
 * Follows the highlight until `signal` aborts, calling `moved` each time the followed element
 * names another row, or none; `moves` says whether a key moves rather than acts.
 */
export function walkHighlight(
  signal: AbortSignal,
  moves: (event: KeyboardEvent) => boolean,
  moved: () => void,
): HighlightWalk {
  let walked = false
  const highlights = new MutationObserver(moved)
  const captured = { capture: true, signal }
  const off = () => {
    walked = false
  }
  document.addEventListener(
    'keydown',
    (event) => {
      walked = moves(event)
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
