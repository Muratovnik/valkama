import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { WatchSource } from 'vue'

import { autoUpdate, size, useFloating } from '@floating-ui/vue'

/** The air the menu keeps from the window's foot and end: `--space-2`, its shadow's first step. */
const FOOT_AIR = 8

/**
 * How tall a filter's menu may stand (`FacetFilter`): from where it starts to the window's foot. It offers
 * more than any window holds on a real space, and at a fixed height it hid most of that with
 * half a tall window left over. It is read as the menu opens, when the window changes size or
 * scrolls, when the field moves, and when the bar over the menu changes height.
 *
 * How wide it may stand is read with it: from where it starts to the window's end, so a menu wider
 * than the field it opens under, near the window's end, never runs past it.
 *
 * The menu stays where its stylesheet puts it; floating-ui's `size` only measures the room. It
 * measures from the menu's own top-left corner, which the stylesheet places under the field or,
 * on a phone, under the bar, and against the window alone, as the menu is not portalled.
 */
export function useMenuRoom(
  menu: () => HTMLElement | null | undefined,
  shown: () => boolean,
  bar: WatchSource,
) {
  const room = ref<string>()
  const across = ref<string>()
  /** The menu while it shows; set after the flush, when `v-show` has given it a box to read. */
  const floating = shallowRef<HTMLElement | null>(null)
  watch(shown, (show) => (floating.value = (show && menu()) || null), { flush: 'post' })
  /** Where the menu starts, as a point the room is measured from. */
  const start = computed(() => {
    const element = floating.value
    if (!element) return null
    return {
      contextElement: element.parentElement ?? element,
      getBoundingClientRect: () => {
        const box = element.getBoundingClientRect()
        return new DOMRect(box.left, box.top, 0, 0)
      },
    }
  })
  const { update } = useFloating(start, floating, {
    placement: 'bottom-start',
    strategy: 'fixed',
    whileElementsMounted: autoUpdate,
    middleware: [
      size({
        boundary: [],
        padding: FOOT_AIR,
        apply({ availableHeight, availableWidth }) {
          room.value = `${Math.max(0, availableHeight)}px`
          across.value = `${Math.max(0, availableWidth)}px`
        },
      }),
    ],
  })
  // The bar over the menu growing or shrinking moves where the menu starts, and nothing it watches.
  watch(bar, () => void nextTick(update))
  return { across, room }
}
