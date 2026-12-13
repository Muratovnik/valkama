import { computed } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

/** The panel can start scrolling later, when the page fills in above the table. */
function panelOf(frame: HTMLElement | null) {
  for (let box = frame?.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/u.test(getComputedStyle(box).overflowY)) return box
  }
  return null
}

/**
 * Sticky cells follow the frame's own scroll. Only the panel around it changes where its visible
 * edge is. Move the cells' inset there, leaving the last row and any total clear as the section
 * goes out of view. Keep the same room for a row the keyboard brings into the frame.
 */
export function useVisibleHead(
  head: Readonly<Ref<HTMLTableSectionElement | null>>,
  stacked: () => boolean,
) {
  const frame = computed(
    () => head.value?.closest<HTMLElement>('[data-region="table-frame"]') ?? null,
  )
  const panel = computed(() => panelOf(frame.value))

  function place() {
    const row = head.value
    const box = frame.value
    const table = row?.closest('table')
    if (!row || !box || !table) return
    const height = row.getBoundingClientRect().height
    let inset = 0
    const outer = panel.value
    if (outer && !stacked()) {
      const covered =
        outer.getBoundingClientRect().top +
        outer.clientTop -
        box.getBoundingClientRect().top -
        box.clientTop
      if (covered > 0) {
        const last = table.tBodies[0]?.lastElementChild?.getBoundingClientRect().height ?? 0
        const total = table.tFoot?.getBoundingClientRect().height ?? 0
        inset = Math.max(0, Math.min(covered, box.clientHeight - height - last - total))
      }
    }
    row.style.setProperty('--section-table-inset', `${inset}px`)
    box.style.scrollPaddingBlockStart = `${height + inset}px`
  }

  useResizeObserver(
    () => [head.value, head.value?.closest('table'), frame.value, panel.value],
    place,
  )
  useEventListener(panel, 'scroll', place)
}
