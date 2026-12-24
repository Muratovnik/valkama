/**
 * A press, and the pointer nobody has moved since: what the page puts under it then came in
 * answer to the press, and the reader has not pointed at it.
 */
import type { Point } from '@/shared/ui/hintWay.ts'

type Stood = Pick<PointerEvent, 'clientX' | 'clientY'>

/** Where the pointer was pressed, until it moves or the reader turns the wheel. */
let pressedAt: Point | null = null

export const stoodAt = (at: Point | null, event: Stood) =>
  at?.x === event.clientX && at.y === event.clientY

/** The pointer still stands where it was pressed; the first event from elsewhere ends that. */
export function stillAtPress(event: Stood) {
  if (!stoodAt(pressedAt, event)) pressedAt = null
  return pressedAt !== null
}

export function notePress(event: Stood | null) {
  pressedAt = event && { x: event.clientX, y: event.clientY }
}
