/** Keep the initial grip even when the real row scrolls underneath it. */
export function ghostPosition(
  box: DOMRect,
  press: { x: number; y: number },
  { clientX, clientY }: PointerEvent,
) {
  const { left, top, width, height } = box
  const x = Math.max(0, Math.min(left + clientX - press.x, window.innerWidth - width))
  const y = Math.max(0, Math.min(top + clientY - press.y, window.innerHeight - height))
  return { width, height, x, y }
}

/** data-drag-ghost marks the inert copy under the pointer. The original owns its ids. */
export function markDragGhost(copy: HTMLElement) {
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.dataset.dragGhost = ''
  copy.removeAttribute('id')
  for (const child of copy.querySelectorAll('[id]')) child.removeAttribute('id')
}
