import { computed, readonly, ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { useMovingEdge } from '@/shared/lib/movingEdge.ts'
import {
  DRAWER_NARROW_BREAKPOINT,
  DRAWER_VIEWPORT_GUTTER,
  INSPECTOR_KEYBOARD_STEP,
} from '@/shared/lib/shellLayout.ts'

/**
 * How wide a drawer stands: what the reader asked for by its grip or its keys, held
 * to what the window has room for, and kept for the next open.
 *
 * The edge is at the start of what it sizes for a drawer or a pane, which grows as the
 * edge moves left; the rail is sized by its end, and grows as the edge moves right. The
 * arrow keys follow the edge: the one that moves it outward widens.
 */
export function useDrawerWidth(options: {
  /** Enter folds what this edge sizes away and brings it back at the width it had. */
  collapsible?: boolean
  /** Which edge of what it sizes the grip stands on; the start unless said. */
  edge?: 'start' | 'end' | (() => 'start' | 'end')
  /** A persistent strip remains when folded. The stored width is what the
   * startup view should draw, the last open width is kept separately. */
  foldedWidth?: number
  active: () => boolean
  defaultWidth: () => number
  /** The widest it may stand, given how wide the window is. */
  maxWidth: (viewportWidth: number) => number
  minWidth: () => number
  resizable: () => boolean
  storageKey: () => string
}) {
  const preferredDrawerWidth = ref(options.defaultWidth())
  const viewportWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)
  const resizing = ref(false)
  useMovingEdge(() => resizing.value)
  const collapsed = ref(false)
  /** +1 when moving the edge right widens, -1 when moving it left does. */
  const outward = computed(() => {
    const edge = typeof options.edge === 'function' ? options.edge() : options.edge
    return edge === 'end' ? 1 : -1
  })
  let resizeStartX = 0
  let resizeStartWidth = options.defaultWidth()
  let priorWidth = resizeStartWidth
  let handle: HTMLElement | null = null
  let priorFolded = false
  let pointer = 0

  const drawerMaximum = computed(() =>
    viewportWidth.value <= DRAWER_NARROW_BREAKPOINT
      ? viewportWidth.value
      : Math.min(
          options.maxWidth(viewportWidth.value),
          viewportWidth.value - DRAWER_VIEWPORT_GUTTER,
        ),
  )
  const drawerMinimum = computed(() => Math.min(options.minWidth(), drawerMaximum.value))
  const drawerWidth = computed(() => {
    return collapsed.value && options.foldedWidth
      ? options.foldedWidth
      : Math.min(
          drawerMaximum.value,
          Math.max(drawerMinimum.value, Math.round(preferredDrawerWidth.value)),
        )
  })

  function measureViewport() {
    viewportWidth.value = window.innerWidth
    if (resizing.value && !options.active()) cancelResize()
  }

  function restoreDrawerWidth() {
    if (!options.resizable()) return
    try {
      const key = options.storageKey()
      const current = Number(localStorage.getItem(key))
      const folded = options.foldedWidth !== undefined && current === options.foldedWidth
      if (options.foldedWidth) collapsed.value = folded
      const stored = folded ? Number(localStorage.getItem(`${key}-expanded`)) : current
      const requested = Number.isFinite(stored) && stored > 0 ? stored : options.defaultWidth()
      preferredDrawerWidth.value = Math.round(requested)
    } catch {
      // Storage can be disabled. The in-memory choice still works.
    }
  }

  function storeDrawerWidth() {
    if (!options.resizable()) return
    try {
      const key = options.storageKey()
      const preferred = String(preferredDrawerWidth.value)
      if (options.foldedWidth && collapsed.value) {
        localStorage.setItem(`${key}-expanded`, preferred)
        localStorage.setItem(key, String(options.foldedWidth))
      } else localStorage.setItem(key, preferred)
    } catch {
      // The grip must remain usable without persistent storage.
    }
  }

  function toggleCollapsed() {
    if (!options.collapsible || !options.active()) return
    if (resizing.value) cancelResize()
    collapsed.value = !collapsed.value
    if (options.foldedWidth) storeDrawerWidth()
  }

  function beginResize(event: PointerEvent) {
    if (!options.active() || !options.resizable() || event.button !== 0 || resizing.value) return
    event.preventDefault()
    priorFolded = collapsed.value
    priorWidth = preferredDrawerWidth.value
    pointer = event.pointerId
    if (!options.foldedWidth) collapsed.value = false
    resizeStartX = event.clientX
    resizeStartWidth = drawerWidth.value
    if (options.foldedWidth && event.currentTarget instanceof HTMLElement) {
      handle = event.currentTarget
      handle.setPointerCapture?.(pointer)
    }
    resizing.value = true
  }

  function resizeFromPointer(event: PointerEvent) {
    const width = resizeStartWidth + outward.value * (event.clientX - resizeStartX)
    if (options.foldedWidth) {
      // A slight overshoot still lands on the normal minimum. Pulling past
      // it deliberately folds the rail without replacing the open width.
      collapsed.value = width < drawerMinimum.value - 2 * INSPECTOR_KEYBOARD_STEP
      if (collapsed.value) {
        preferredDrawerWidth.value = priorWidth
        return
      }
    }
    preferredDrawerWidth.value = Math.min(drawerMaximum.value, Math.max(drawerMinimum.value, width))
  }

  function releaseHandle() {
    resizing.value = false
    if (handle?.hasPointerCapture?.(pointer)) handle.releasePointerCapture(pointer)
    handle = null
  }

  function cancelResize() {
    if (!resizing.value) return
    releaseHandle()
    collapsed.value = priorFolded
    preferredDrawerWidth.value = priorWidth
  }

  useEventListener(window, 'resize', measureViewport)
  useEventListener(window, 'pointermove', (event: PointerEvent) => {
    if (resizing.value && event.pointerId === pointer) resizeFromPointer(event)
  })
  useEventListener(window, 'pointerup', (event) => {
    if (!resizing.value || event.pointerId !== pointer) return
    if (options.foldedWidth) {
      // A click on a clamped edge must not replace the wider saved preference.
      if (event.clientX === resizeStartX) {
        cancelResize()
        return
      }
      resizeFromPointer(event)
    }
    releaseHandle()
    storeDrawerWidth()
  })
  useEventListener(window, 'pointercancel', (event) => {
    if (event.pointerId === pointer) cancelResize()
  })
  useEventListener(window, 'lostpointercapture', (event) => {
    if (event.target === handle && event.pointerId === pointer) cancelResize()
  })
  useEventListener(window, 'blur', cancelResize)
  useEventListener(
    window,
    'keydown',
    (event) => {
      if (!resizing.value || event.key !== 'Escape') return
      event.preventDefault()
      cancelResize()
    },
    { capture: true },
  )

  function resizeFromKeyboard(event: KeyboardEvent) {
    if (event.key === 'Enter' && options.collapsible && options.active()) {
      event.preventDefault()
      toggleCollapsed()
      return
    }
    if (
      options.foldedWidth &&
      collapsed.value &&
      options.active() &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      event.preventDefault()
      if ((event.key === 'ArrowRight') === outward.value > 0) toggleCollapsed()
      return
    }
    const requested = new Map([
      ['Home', drawerMinimum.value],
      ['End', drawerMaximum.value],
      ['ArrowLeft', drawerWidth.value - outward.value * INSPECTOR_KEYBOARD_STEP],
      ['ArrowRight', drawerWidth.value + outward.value * INSPECTOR_KEYBOARD_STEP],
    ])
    const target = requested.get(event.key)
    if (!options.active() || target === undefined) return
    event.preventDefault()
    if (resizing.value) return
    collapsed.value = false
    preferredDrawerWidth.value = Math.min(
      drawerMaximum.value,
      Math.max(drawerMinimum.value, target),
    )
    storeDrawerWidth()
  }

  return {
    beginResize,
    collapsed,
    drawerMaximum,
    drawerMinimum,
    drawerWidth,
    measureViewport,
    preferredDrawerWidth: readonly(preferredDrawerWidth),
    resizeFromKeyboard,
    resizing,
    restoreDrawerWidth,
    toggleCollapsed,
    viewportWidth,
  }
}
