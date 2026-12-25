/**
 * Which rows of a list stand in or near what the reader sees, for a list whose rows are of one
 * height and dear to fill: every row keeps its place, its name and its size, so the scroll bar and
 * the keys know the whole list, and what the row holds is drawn once the row comes near.
 *
 * A list whose rows are cheap and many draws only its window instead (`useWindowRows`).
 *
 * Near is a part of the scrolled window past either edge (`BEYOND`), so a wheel's step shows no
 * empty row. Before the first frame is measured the rows that fill the window from the list's top
 * count as near. Where nothing observes the scroll, and on paper, every row does.
 */
import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useIntersectionObserver } from '@vueuse/core'

import { scrollBox } from '@/shared/lib/scrollBox.ts'
import { usePrinting } from '@/shared/ui/usePrinting.ts'

/** How far past the window's edges a row counts as near, as a share of the window. */
const BEYOND = '35%'

/** `rows` are the list's `[data-id]` rows inside `list`; `height` is a row's least height. */
export function useNearRows(
  list: Readonly<Ref<HTMLElement | null>>,
  ids: () => readonly string[],
  height: number,
) {
  const seen = shallowRef<ReadonlyMap<string, boolean>>(new Map())
  const targets = shallowRef<HTMLElement[]>([])
  const root = shallowRef<HTMLElement | null>(null)
  const printing = usePrinting()

  const { isSupported } = useIntersectionObserver(
    targets,
    (entries) => {
      const next = new Map(seen.value)
      for (const { isIntersecting, target } of entries)
        next.set((target as HTMLElement).dataset.id ?? '', isIntersecting)
      seen.value = next
    },
    { root, rootMargin: `${BEYOND} 0px` },
  )
  watch(
    [list, ids],
    () => {
      root.value = scrollBox(list.value) as HTMLElement | null
      targets.value = [...(list.value?.querySelectorAll<HTMLElement>('[data-id]') ?? [])]
    },
    { flush: 'post', immediate: true },
  )

  const first = computed(() => new Set(ids().slice(0, Math.ceil(globalThis.innerHeight / height))))
  return (id: string) =>
    !isSupported.value || printing.value || (seen.value.get(id) ?? first.value.has(id))
}
