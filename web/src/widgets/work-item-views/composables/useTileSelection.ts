import { inject, onBeforeUnmount, shallowReactive, useTemplateRef, watch } from 'vue'
import type { ComputedRef, InjectionKey } from 'vue'

type TileSelection = {
  available: (id: string) => boolean
  checked: (id: string) => boolean
  mark: (id: string, checked: boolean) => void
  track: (node: HTMLInputElement) => () => void
}

export const tileSelectionKey: InjectionKey<ComputedRef<TileSelection | undefined>> =
  Symbol('tile-selection')

/** Columns render ahead of the scroll position. Only count checkboxes in view. */
export function useVisiblePicks() {
  const visible = shallowReactive(new Set<HTMLInputElement>())
  let observer: IntersectionObserver | undefined
  function track(node: HTMLInputElement) {
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const box = entry.target as HTMLInputElement
          if (box.isConnected && entry.intersectionRatio >= 0.99) visible.add(box)
          else visible.delete(box)
        }
      },
      { threshold: 0.99 },
    )
    observer.observe(node)
    return () => {
      observer?.unobserve(node)
      visible.delete(node)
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
