/** What two panes of one overlay surface share: their names, their room, the key between them. */
import { computed, ref, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

import { usePreferredReducedMotion } from '@vueuse/core'

import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { DIALOG_WIDTH, documentFitsBeside, documentPaneRoom } from '@/shared/lib/shellLayout.ts'

/** A dialog alignment or the available rectangle of a drawer in a workspace pane. */
export type OverlayPlacement =
  'center' | 'start' | 'top' | Pick<DOMRectReadOnly, 'height' | 'right' | 'top' | 'width'>

/** The panes of a surface, each named for a screen reader, and the edge between them. */
export interface OverlayPaneNames {
  /** What the pane's edge says of it while it is folded away. */
  folded: string
  /** The name of the pane beside what the surface holds. */
  label: string
  /** The name of what the surface holds, as one of the two. */
  main: string
  /** The name of the edge that sizes the pane. */
  resize: string
  /** A movable reader pane stays mounted when the room only fits one view. */
  split?: { hidden: boolean; leading: boolean; selection: string; stacked: boolean }
}

/** What a surface says of itself to whoever would put a pane in it. */
export interface PaneFit {
  /** It is the surface on top, so a press came from it. */
  active: boolean
  fits: boolean
}

/**
 * Whether a pane fits beside the surface and how wide it may stand. While the surface's edge
 * is being dragged both keep to the width before the drag, or a pane would jump between
 * hosts under the pointer; the window's own width counts at once.
 */
export function usePaneFit(options: {
  isDialog: () => boolean
  moving: () => boolean
  room: () => number | undefined
  viewportWidth: () => number
  width: () => number
}) {
  const settled = ref(options.width())
  watch([options.width, options.moving], ([width, moving]) => {
    if (!moving) settled.value = width
  })
  const standing = computed(() => (options.isDialog() ? DIALOG_WIDTH : settled.value))
  const paneFits = computed(() => {
    const room = options.room()
    return room !== undefined && documentFitsBeside(standing.value, room, options.viewportWidth())
  })
  const paneWidest = computed(() =>
    documentPaneRoom(standing.value, options.room() ?? 0, options.viewportWidth()),
  )
  return { paneFits, paneWidest }
}

/**
 * What a surface does as a pane comes or goes: it moves over by the room that took, the two
 * as one object, by a transform so that nothing in them is laid out again. It stood where it
 * ended at once, so a card jumped from under a reader who had just pressed a link in it.
 * Under reduced motion it still does, since a script's animation is not the stylesheet's.
 */
export function useSurfaceGlide(surface: Ref<HTMLElement | null>, change: WatchSource<boolean>) {
  const motion = usePreferredReducedMotion()
  let leftBefore = 0
  watch(change, () => {
    leftBefore = surface.value?.getBoundingClientRect().left ?? 0
  })
  watch(
    change,
    () => {
      const moving = surface.value
      if (!moving?.animate || motion.value === 'reduce') return
      const style = getComputedStyle(moving)
      const across = leftBefore - moving.getBoundingClientRect().left
      if (across !== 0)
        moving.animate([{ transform: `translateX(${across}px)` }, { transform: 'none' }], {
          duration: Number.parseFloat(style.getPropertyValue('--duration-surface')) * 1000,
          easing: style.getPropertyValue('--ease-out'),
        })
    },
    { flush: 'post' },
  )
}

/** A pane folded away is inert, so focus sent there stays where it was. */
const reachable = (element: HTMLElement | undefined | null): element is HTMLElement =>
  Boolean(element?.isConnected) && Boolean(element?.checkVisibility({ visibilityProperty: true }))

/**
 * F6 and Shift+F6 cycle through the visible panes, to where focus last was in it, else to its title,
 * or to the reader itself. Keep the reader's scroll position in an unchanged pane.
 * After a resize the same control can belong to a different scroll container.
 * With one pane there is nowhere to go, and the key is the browser's.
 */
export function usePaneWalk(surface: () => HTMLElement | null, selector = '[data-overlay-pane]') {
  const lastFocus = new WeakMap<Element, { height: number; target: HTMLElement; width: number }>()

  const panes = () => [...(surface()?.querySelectorAll<HTMLElement>(selector) ?? [])]

  function notePaneFocus({ target }: FocusEvent) {
    if (!(target instanceof HTMLElement)) return
    const pane = target.closest(selector)
    if (!pane) return
    const saved = { target, width: pane.clientWidth, height: pane.clientHeight }
    lastFocus.set(pane, saved)
    // Only a resize while away calls for scrolling the control into view on return.
    // While reading, the user may have scrolled past a link after resizing the pane.
    target.addEventListener(
      'blur',
      () => {
        if (!pane.clientWidth || !pane.clientHeight) return
        saved.width = pane.clientWidth
        saved.height = pane.clientHeight
      },
      { once: true },
    )
  }

  /** F6 and a return through the tab strip restore the same place. */
  function restorePaneFocus(pane: Element) {
    const saved = lastFocus.get(pane)
    if (!saved || saved.target === pane || !pane.contains(saved.target) || !reachable(saved.target))
      return false
    const resized = saved.width !== pane.clientWidth || saved.height !== pane.clientHeight
    if (resized) walkFocus(saved.target)
    else placeFocus(saved.target, { preventScroll: true })
    return document.activeElement === saved.target
  }

  function walkPanes(event: KeyboardEvent) {
    const all = panes().filter((pane) => !pane.inert && reachable(pane))
    if (all.length < 2) return
    if (event.shiftKey) all.reverse()
    const from = document.activeElement?.closest<HTMLElement>(selector)
    const index = from ? all.indexOf(from) : -1
    const next = all[(index + 1) % all.length]
    if (!next) return
    event.preventDefault()
    if (restorePaneFocus(next)) return
    const landing =
      next.querySelector<HTMLElement>('[data-pane-title]') ??
      next.querySelector<HTMLElement>('[data-overlay-scroller]') ??
      next
    placeFocus(landing, { preventScroll: true })
  }

  return { restorePaneFocus, notePaneFocus, walkPanes }
}
