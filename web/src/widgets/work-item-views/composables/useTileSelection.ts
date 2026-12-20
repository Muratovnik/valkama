import { computed, inject, onBeforeUnmount, shallowReactive, useTemplateRef, watch } from 'vue'
import type { ComputedRef, InjectionKey } from 'vue'

import { useEventListener, useRafFn, useResizeObserver } from '@vueuse/core'

type TileSelection = {
  available: (id: string) => boolean
  checked: (id: string) => boolean
  mark: (id: string, checked: boolean) => void
  track: (node: HTMLInputElement) => () => void
}

export const tileSelectionKey: InjectionKey<ComputedRef<TileSelection | undefined>> =
  Symbol('tile-selection')

/** Columns render ahead of the scroll position. Only count checkboxes in view. */
export function useVisibleCheckboxes() {
  const visible = shallowReactive(new Set<HTMLInputElement>())
  const inside = shallowReactive(new Set<HTMLInputElement>())
  // Sticky headings cover boxes without changing their intersection with the scrollport.
  // Read only the boxes in the port, against their own lane's heading (which can wrap).
  const scroller = computed(() => inside.values().next().value?.closest('.work-item-lanes'))
  const headings = computed(() => {
    const titles = scroller.value?.querySelector<HTMLElement>('.lanes-head')
    const lanes = new Map<HTMLInputElement, HTMLElement>()
    if (titles) {
      for (const box of inside) {
        const lane = box.closest('.board-lane')?.querySelector<HTMLElement>(':scope > .lane-head')
        lanes.set(box, lane ?? titles)
      }
    }
    return { titles, lanes }
  })
  function measure() {
    const { titles, lanes } = headings.value
    const top = titles?.getBoundingClientRect().bottom ?? 0
    for (const box of inside) {
      const lane = lanes.get(box)
      if (
        lane &&
        box.getBoundingClientRect().top < Math.max(top, lane.getBoundingClientRect().bottom)
      )
        visible.delete(box)
      else visible.add(box)
    }
  }
  const reading = useRafFn(measure, { once: true, immediate: false })
  useEventListener(scroller, 'scroll', reading.resume, { passive: true })
  useResizeObserver(() => {
    const { titles, lanes } = headings.value
    return titles ? [titles, ...new Set(lanes.values())] : []
  }, measure)
  let observer: IntersectionObserver | undefined
  function remove(box: HTMLInputElement) {
    inside.delete(box)
    visible.delete(box)
  }
  function track(node: HTMLInputElement) {
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const box = entry.target as HTMLInputElement
          if (box.isConnected && entry.intersectionRatio >= 0.99) inside.add(box)
          else remove(box)
        }
        measure()
      },
      { threshold: 0.99 },
    )
    observer.observe(node)
    return () => {
      observer?.unobserve(node)
      remove(node)
    }
  }
  onBeforeUnmount(() => observer?.disconnect())
  return { visible, track }
}

export function useTileSelection() {
  const selection = inject(tileSelectionKey, undefined)
  const pick = useTemplateRef<HTMLInputElement>('pick')
  if (selection)
    watch([pick, selection], ([node, current], _, cleanup) => {
      if (node && current) cleanup(current.track(node))
    })
  return selection
}
