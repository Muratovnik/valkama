import { pressedLast, takesTyping } from '@/shared/lib/pressFocus.ts'
import { placeFocus, showAcross } from '@/shared/lib/scriptedFocus.ts'

/**
 * Takes focus somewhere in answer to what the reader did, ringed as their hand asks.
 *
 * Focus moves either way, so a screen reader follows and the next Tab starts from there. The
 * ring follows the input that came last (`pressFocus`): after the keyboard it is drawn, the one
 * sign of where a reader who does not point was taken; after a press of a mouse, pen or finger
 * it is not, since that reader sees where they are, and a ring round a reply just sent with the
 * mouse stood there for nothing. A move that ends a round trip reads the same input, which only
 * a press or a key changes and a pointer passing over the page does not. The ring is named
 * either way, and never left to the browser's guess about a focus a script places, except
 * where typing goes: a field shows focus after a press as after a key (`takesTyping`).
 *
 * Only for a move that answers a press or a change. Focus placed on an opening or put
 * back on a closing stays a plain `placeFocus`: a ring there would stand around something
 * nobody pressed.
 */
export function moveFocus(
  target: HTMLElement | SVGElement | null | undefined,
  options: FocusOptions = {},
) {
  if (!target) return
  placeFocus(target, takesTyping(target) ? options : { ...options, focusVisible: !pressedLast() })
}

/**
 * Takes focus where the reader walked with the arrows, and shows it by the nearest edge both
 * ways, up and down as well as across, where a placed focus is shown up and down as the
 * browser shows it (`placeFocus`). Ringed as `moveFocus` rings.
 */
export function walkFocus(target: HTMLElement | SVGElement | null | undefined) {
  if (!target) return
  moveFocus(target, { preventScroll: true })
  showFocusedRow(target)
}

/** A link can fit above a sticky total while part of its row is still underneath. */
export function showFocusedRow(target: Element, block: ScrollLogicalPosition = 'nearest') {
  const row = target.closest('tbody tr')
  const box = row ?? target
  box.scrollIntoView?.({ block, inline: 'nearest' })
  // Wide tables can have the focused control several columns from the visible edge.
  if (row) showAcross(target)
}
