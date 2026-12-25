import type { Ref } from 'vue'

import { useEventListener, useMutationObserver } from '@vueuse/core'

import { firstVisible } from '@/features/session-open/visibleRows.ts'

interface ReadingPosition {
  offset: number
  row: HTMLElement
  scroll: number
}

/** Where the reader is in a conversation, kept while entries and their details grow round it. */
export function useReadingPlace(
  feed: Readonly<Ref<HTMLElement | null>>,
  list: Readonly<Ref<HTMLElement | null>>,
  watched: () => boolean,
) {
  let disclosure: ReadingPosition | null = null

  // The disclosure and its remote input and output can each grow on a later
  // frame. Keep the chosen button at the same reading edge until the reader
  // scrolls, closes it or explicitly returns to the end.
  useEventListener(
    feed,
    'click',
    (event) => {
      const box = feed.value
      const row =
        event.target instanceof Element &&
        event.target.closest<HTMLElement>('button[aria-expanded][aria-controls]')
      if (!box || !row) return
      disclosure =
        row.getAttribute('aria-expanded') === 'false'
          ? {
              row,
              offset: row.getBoundingClientRect().top - box.getBoundingClientRect().top,
              scroll: box.scrollTop,
            }
          : null
    },
    { capture: true },
  )

  function release() {
    disclosure = null
  }
  function heldDisclosure() {
    if (
      disclosure &&
      (disclosure.scroll !== feed.value?.scrollTop ||
        !list.value?.contains(disclosure.row) ||
        disclosure.row.closest('[hidden]'))
    )
      release()
    return disclosure
  }

  function rememberReading(box: HTMLElement) {
    const rows = list.value?.children
    if (!rows) return null
    const top = box.getBoundingClientRect().top
    // scrollIntoView aligns the entry to the padded reading edge. The previous
    // entry can still have a fraction of a pixel above that edge after rounding.
    const edge = top + (Number.parseFloat(getComputedStyle(box).scrollPaddingTop) || 0)
    let row = firstVisible(rows, edge)
    if (row?.dataset.transcriptGroup) {
      const calls = row.querySelector('ol')
      if (calls && !calls.closest('[hidden]') && calls.getBoundingClientRect().top <= edge)
        row = firstVisible(calls.children, edge) ?? row
    }
    return row
      ? {
          row,
          offset: row.getBoundingClientRect().top - top,
          scroll: box.scrollTop,
          width: box.clientWidth,
        }
      : null
  }

  function restore(box: HTMLElement, anchor: ReadingPosition) {
    box.scrollTop +=
      anchor.row.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset
    anchor.scroll = box.scrollTop
  }
  // An earlier call can replace its loading text with a full output between
  // frames. Restore the selected button before the next frame, without waiting
  // for a resize (the list can even stay the same height).
  useMutationObserver(
    list,
    () => {
      if (!disclosure || !watched()) return
      const box = feed.value
      const held = heldDisclosure()
      if (held && box?.clientHeight) restore(box, held)
    },
    { childList: true, subtree: true },
  )
  // A native Home animation can keep moving after an immediate Go to latest.
  useEventListener(feed, 'keydown', (event) => {
    const box = feed.value
    if (!box || event.target !== box || event.key !== 'Home' || event.defaultPrevented) return
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    box.scrollTop = 0
  })
  return { heldDisclosure, release, rememberReading, restore }
}
