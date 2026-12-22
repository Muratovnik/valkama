/**
 * The width a board's columns are drawn at, from the width its scroller shows.
 *
 * The scroller's content box is measured, which is what is visible: a vertical
 * scrollbar is outside it. The gap is read from the track the columns lie on,
 * so the spacing stays the stylesheet's to say. Until something is measured —
 * and wherever nothing can be, as in a test without layout — the answer is
 * empty and the stylesheet's own fallback track applies. Count every state, even folded ones.
 * Folding changes just one track, without rewrapping the neighbouring cards.
 *
 * The scroller is measured as it is mounted, and by the observer from then on. The observer's
 * first answer can come a frame late, and the board was painted at the fallback width before
 * it moved to its own.
 */
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import { columnWidth } from '@/widgets/work-item-views/utils/boardColumns.ts'

const pixels = (value: string) => Number.parseFloat(value) || 0

export function useColumnFit(
  scroller: Ref<HTMLElement | null>,
  track: Ref<HTMLElement | null>,
  count: () => number,
) {
  const available = ref(0)
  const gap = ref(0)

  function measure(width: number) {
    available.value = width
    const element = track.value
    gap.value = element === null ? 0 : pixels(getComputedStyle(element).columnGap)
  }
  watch(
    scroller,
    (element) => {
      if (element === null) return
      const { paddingLeft, paddingRight } = getComputedStyle(element)
      measure(Math.max(0, element.clientWidth - pixels(paddingLeft) - pixels(paddingRight)))
    },
    { immediate: true, flush: 'post' },
  )
  useResizeObserver(scroller, ([entry]) => measure(entry.contentRect.width))

  const width = computed(() => columnWidth(available.value, count(), gap.value))
  return {
    /** The measured numbers behind the two strings, for a reader that has to do arithmetic with them. */
    measured: computed(() => ({ available: available.value, gap: gap.value, width: width.value })),
    /** Each column's width, or nothing to keep the stylesheet's own track. */
    columnWidth: computed(() => (width.value === null ? undefined : `${width.value}px`)),
    /**
     * The width the scroller shows, which a container query cannot give
     * because it counts a vertical scrollbar in.
     */
    visibleWidth: computed(() => (width.value === null ? undefined : `${available.value}px`)),
  }
}
