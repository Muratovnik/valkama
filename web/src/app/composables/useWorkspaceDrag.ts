import { onScopeDispose, shallowRef } from 'vue'
import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { workspaceTargets } from '@/app/composables/workspaceTargets'
import type { Destination } from '@/app/composables/workspaceTargets'

type Drop =
  | { group: string; height: number; index: number; kind: 'order'; line: number; top: number }
  | { group: string; kind: Destination }
type Destinations = (group: string) => { horizontal: boolean; join: boolean; vertical: boolean }
type Press = {
  box: DOMRect
  button: HTMLElement
  key: string
  pointer: number
  x: number
  y: number
}

const THRESHOLD = 8
const SCROLL_EDGE = 32

// Keep the initial grab point even when the real strip scrolls underneath.
// Only the copy stops at the viewport edge. Drop tests use the pointer itself.
function carry(press: Press, event: PointerEvent, overPane: boolean) {
  const { left, top, width, height } = press.box
  const x = Math.max(0, Math.min(left + event.clientX - press.x, window.innerWidth - width))
  const y = Math.max(0, Math.min(top + event.clientY - press.y, window.innerHeight - height))
  return { key: press.key, width, height, x, y, overPane }
}

function buttons(frame: HTMLElement) {
  return [...frame.querySelectorAll<HTMLElement>('[aria-selected]')]
}

/** Place a marker between the tabs that will remain after the move. */
function insertion(
  frame: HTMLElement,
  press: Press,
  x: number,
  { group, header }: { group: string; header: DOMRect },
): Drop | null {
  const choices = buttons(frame)
  const from = choices.indexOf(press.button)
  if (from >= 0) choices.splice(from, 1)
  const boxes = choices.map((button) => button.getBoundingClientRect())
  const before = boxes.findIndex((box) => x < box.left + box.width / 2)
  const index = before < 0 ? boxes.length : before
  if (index === from) return null
  const bounds = frame.getBoundingClientRect()
  const offset = boxes[index]?.left ?? boxes.at(-1)?.right ?? bounds.left
  const line = Math.max(bounds.left, Math.min(offset, bounds.right))
  return { kind: 'order', index, line, group, top: header.top, height: header.height }
}

function hit(host: HTMLElement, selector: string, x: number, y: number) {
  for (const element of host.querySelectorAll<HTMLElement>(selector)) {
    const box = element.getBoundingClientRect()
    if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) return { element, box }
  }
  return null
}

function placement(
  { element, box }: { box: DOMRect; element: HTMLElement },
  { clientX: x, clientY: y }: PointerEvent,
  destinations: Destinations,
): Drop | null {
  const group = element.dataset.workspaceZone
  if (!group) return null
  const { horizontal, vertical, join } = destinations(group)
  const targets = workspaceTargets(horizontal, vertical, join)
  const dx = (100 * (x - box.left)) / box.width
  const dy = (100 * (y - box.top)) / box.height
  const target = targets.find((area) => area.contains(dx, dy))
  return target ? { kind: target.kind, group } : null
}

/**
 * Keep the real tab and panel in place until the pointer is released.
 * The strip owns horizontal scrolling. The window also sees a cancelled
 * press when the pointer leaves it before capture.
 */
export function useWorkspaceDrag(
  {
    root,
    headers,
    focusSelected,
  }: {
    headers: Readonly<Ref<HTMLElement[]>>
    root: Readonly<Ref<HTMLElement | null>>
    focusSelected: () => void
  },
  canSplit: () => boolean,
  destinations: Destinations,
  accept: (key: string, drop: Drop) => void,
) {
  const dragging = shallowRef<ReturnType<typeof carry> | null>(null)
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
    if (!host || !press || !host.contains(press.button)) {
      cancel()
      return
    }
    const { clientX: x, clientY: y } = event
    const tabs = hit(host, '[data-workspace-tabs]', x, y)
    const zone = !tabs && canSplit() && hit(host, '[data-workspace-zone]', x, y)
    dragging.value = carry(press, event, Boolean(zone))
    const group = tabs?.element.dataset.group
    if (tabs && group) {
      const strip = tabs.element.querySelector<HTMLElement>('[data-choice-strip]') ?? tabs.element
      const bounds = strip.getBoundingClientRect()
      preview.value = insertion(strip, press, x, { group, header: tabs.box })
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
      preview.value = zone ? placement(zone, event, destinations) : null
    }
  }

  useEventListener(headers, 'pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || press) return
    stopClick = false
    const button =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[aria-selected]') : null
    const key = button?.querySelector<HTMLElement>('[data-workspace-tab]')?.dataset.workspaceTab
    const group = button?.closest<HTMLElement>('[data-workspace-tabs]')?.dataset.group
    if (!key || !button || !group) return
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
    if (press?.pointer !== event.pointerId) return
    // Touch implicitly captures the label under the finger. Taking capture on
    // its button releases that label without ending the gesture.
    if (
      event.type === 'lostpointercapture' &&
      event.target !== press.button &&
      press.button.hasPointerCapture?.(press.pointer)
    )
      return
    cancel()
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
    headers,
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
