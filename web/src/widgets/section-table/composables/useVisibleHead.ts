import { computed, shallowRef } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import { scrollBox } from '@/shared/lib/scrollBox.ts'

/**
 * Sticky cells follow the frame's own scroll. Only the panel around it changes where its visible
 * edge is. Move the cells' inset there, leaving the last row and any total clear as the section
 * goes out of view. Keep the same room for a row the keyboard brings into the frame.
 *
 * A frame that scrolls nothing at all (`flow` of the table) leaves them to the panel, where a
 * sticky cell stands under the panel's own padding: the inset takes that back, or the rows would
 * pass in sight over the headings.
 */
export function useVisibleHead(
  head: Readonly<Ref<HTMLTableSectionElement | null>>,
  stacked: () => boolean,
) {
  const frame = computed(
    () => head.value?.closest<HTMLElement>('[data-region="table-frame"]') ?? null,
  )
  const panel = shallowRef<HTMLElement | null>(null)
  let flowing = false
  let open = false

  function place() {
    const row = head.value
    const box = frame.value
    const table = row?.closest('table')
    if (!row || !box || !table) return
    const tall = row.getBoundingClientRect().height
    const height = flowing ? 0 : tall
    let inset = 0
    const outer = panel.value
    if (open) {
      inset = outer ? -Number.parseFloat(getComputedStyle(outer).paddingBlockStart) : 0
      box.style.setProperty('--section-table-head-room', `${tall}px`)
    } else if (outer && !stacked()) {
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
    // Keep the observed elements stable when a different ancestor takes over scrolling.
    // Observing panel.value here reconnects this observer during its own callback.
    () => [
      head.value,
      head.value?.closest('table'),
      frame.value,
      frame.value?.closest('[data-report-room]'),
    ],
    () => {
      // A pane can switch its scroll owner without remounting this table.
      // An unbounded frame only scrolls sideways. The heading travels with the rows.
      const box = frame.value
      const style = box && getComputedStyle(box)
      flowing = style?.maxBlockSize === 'none'
      open = flowing && style?.overflowY === 'visible'
      panel.value = flowing && !open ? null : scrollBox(box)
      place()
    },
  )
  useEventListener(panel, 'scroll', place)
}
