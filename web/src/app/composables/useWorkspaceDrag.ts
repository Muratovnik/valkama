import { onScopeDispose, shallowRef } from 'vue'
import type { CSSProperties, Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

type Drop =
  | { index: number; kind: 'order'; line: number }
  | { hintAtTop: boolean; kind: 'join' | 'left' | 'right' }
type Press = {
  box: DOMRect
  button: HTMLElement
  key: string
  pointer: number
  x: number
  y: number
}

// Crossing the strip by a few pixels is still a click or a reorder. Splitting
// needs a deliberate move down into the outer part of the reading area.
const THRESHOLD = 8
const BELOW_STRIP = 24
const SCROLL_EDGE = 32

// Keep the initial grab point even when the real strip scrolls underneath.
// Only the copy stops at the viewport edge. Drop tests use the pointer itself.
function carry(press: Press, event: PointerEvent): CSSProperties {
  const { left, top, width, height } = press.box
  const x = Math.max(0, Math.min(left + event.clientX - press.x, window.innerWidth - width))
  const y = Math.max(0, Math.min(top + event.clientY - press.y, window.innerHeight - height))
  return { width: `${width}px`, height: `${height}px`, transform: `translate(${x}px, ${y}px)` }
}

function buttons(frame: HTMLElement) {
  return [...frame.querySelectorAll<HTMLElement>('[aria-selected]')]
}

/** Place a marker between the tabs that will remain after the move. */
function insertion(frame: HTMLElement, press: Press, x: number, left: number): Drop | null {
  const choices = buttons(frame)
  const from = choices.indexOf(press.button)
  if (from < 0) return null
  choices.splice(from, 1)
  const boxes = choices.map((button) => button.getBoundingClientRect())
  const before = boxes.findIndex((box) => x < box.left + box.width / 2)
  const index = before < 0 ? boxes.length : before
  const offset = boxes[index]?.left ?? boxes.at(-1)?.right
  if (offset === undefined || index === from) return null
  const bounds = frame.getBoundingClientRect()
  const line = Math.max(bounds.left, Math.min(offset, bounds.right)) - left
  return { kind: 'order', index, line }
}

function placement(area: DOMRect, event: PointerEvent, joining: boolean): Drop | null {
  const { clientX: x, clientY: y } = event
  if (x < area.left || x > area.right || y < area.top + BELOW_STRIP || y > area.bottom) return null
  const edge = Math.min(160, area.width / 5)
  // Keep the landing instruction at the end farthest from the carried tab.
  const hintAtTop = y > area.top + area.height / 2
  if (x <= area.left + edge) return { kind: 'left', hintAtTop }
  if (x >= area.right - edge) return { kind: 'right', hintAtTop }
  return joining ? { kind: 'join', hintAtTop } : null
}

/**
 * Keep the real tab and panel in place until the pointer is released.
 * The strip owns horizontal scrolling. The window also sees a cancelled
 * press when the pointer leaves it before capture.
 */
export function useWorkspaceDrag(
  {
    root,
    header,
    focusSelected,
  }: {
    header: Readonly<Ref<HTMLElement | null>>
    root: Readonly<Ref<HTMLElement | null>>
    focusSelected: () => void
  },
  canSplit: () => boolean,
  canJoin: (key: string) => boolean,
  accept: (key: string, drop: Drop) => void,
) {
  const dragging = shallowRef<{ key: string; style: CSSProperties } | null>(null)
  const preview = shallowRef<Drop | null>(null)
  let press: Press | null = null
  let stopClick = false
  let scrolling = 0

  function cancel() {
    cancelAnimationFrame(scrolling)
    const previous = press
    press = null
    dragging.value = null
    preview.value = null
    if (previous?.button.hasPointerCapture?.(previous.pointer))
      previous.button.releasePointerCapture(previous.pointer)
  }

  function aim(event: PointerEvent) {
    cancelAnimationFrame(scrolling)
    const host = root.value
    const strip = header.value?.querySelector<HTMLElement>('[data-choice-strip]')
    const panes = host?.querySelector<HTMLElement>('[data-workspace-panes]')
    if (!host || !strip || !panes || !press || !strip.contains(press.button)) {
      cancel()
      return
    }
    const bounds = strip.getBoundingClientRect()
    dragging.value = { key: press.key, style: carry(press, event) }
    const { clientX: x, clientY: y } = event
    if (y >= bounds.top && y <= bounds.bottom && x >= bounds.left && x <= bounds.right) {
      preview.value = insertion(strip, press, x, host.getBoundingClientRect().left)
      let step = 0
      if (x < bounds.left + SCROLL_EDGE) step = -12
      else if (x > bounds.right - SCROLL_EDGE) step = 12
      if (step) {
        scrolling = requestAnimationFrame(() => {
          const before = strip.scrollLeft
          strip.scrollLeft += step
          if (before !== strip.scrollLeft) aim(event)
        })
      }
    } else {
      preview.value = canSplit()
        ? placement(panes.getBoundingClientRect(), event, canJoin(press.key))
        : null
    }
  }

  useEventListener(header, 'pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || press) return
    stopClick = false
    const button =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[aria-selected]') : null
    const key = button?.querySelector<HTMLElement>('[data-workspace-tab]')?.dataset.workspaceTab
    if (!key || !button) return
    press = {
      key,
      button,
      box: button.getBoundingClientRect(),
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    }
  })
  useEventListener(window, 'pointermove', (event) => {
    if (!press || event.pointerId !== press.pointer) return
    if (!dragging.value) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < THRESHOLD) return
      if (!press.button.isConnected) {
        cancel()
        return
      }
      press.button.setPointerCapture(press.pointer)
      stopClick = true
      // The press focused a tab that will no longer get a click. Keep keyboard
      // commands on the selected tab, even if this drag never reaches a drop.
      if (document.activeElement === press.button) focusSelected()
    }
    aim(event)
  })
  useEventListener(window, 'pointerup', (event) => {
    if (!press || event.pointerId !== press.pointer) return
    if (dragging.value) aim(event)
    const key = dragging.value?.key
    const target = preview.value
    cancel()
    if (key && target) accept(key, target)
  })
  useEventListener(window, ['pointercancel', 'lostpointercapture'], (event: PointerEvent) => {
    if (press?.pointer === event.pointerId) cancel()
  })
  useEventListener(window, 'blur', cancel)
  useEventListener(
    window,
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !dragging.value) return
      event.preventDefault()
      cancel()
    },
    { capture: true },
  )
  useEventListener(
    header,
    'click',
    (event) => {
      if (!stopClick || !event.detail) return
      stopClick = false
      event.preventDefault()
      event.stopPropagation()
    },
    { capture: true },
  )
  onScopeDispose(cancel)
  return { dragging, preview }
}
