import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

/**
 * Tab out of a popup goes on from the control that opened it. A popup carried to the page's end
 * (a portal, a teleport) stands last in the document, so the browser went on from there: past the
 * end and round to the head of the page, however far down it the reader was. Focus is put on
 * the control as the key goes down, before the browser moves it, and the key is left to the
 * browser, which steps from the control to what stands after it, or before it with Shift.
 *
 * True when the key was Tab, for a popup that has more to do as it goes.
 */
export function leaveByTab(
  event: KeyboardEvent,
  control: HTMLElement | null | undefined,
  close: () => void,
): boolean {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return false
  close()
  placeFocus(control)
  return true
}
