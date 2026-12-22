import { nextTick, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useResizeObserver } from '@vueuse/core'

/**
 * The height the cards of a grid rest at, held while one of them is unfolded.
 *
 * Every card stands as tall as the tallest, which rows of one shared height give by themselves.
 * What a card unfolds counted into that height too, so opening one stretched every card on the
 * page. While any is open the grid therefore keeps the height it had closed as each card's least
 * (`--card-rest-height`) and leaves its rows to their content, and only the open card grows.
 *
 * The height is measured with what is unfolded taken out (`data-measuring`), again whenever the
 * grid's width or its cards change, in one pass before the page is drawn.
 */
export function useRestingCards(grid: Ref<HTMLElement | null>, cards: () => unknown) {
  const open = ref<ReadonlySet<string>>(new Set())

  function measure() {
    const element = grid.value
    if (!element) return
    element.style.removeProperty('--card-rest-height')
    if (!open.value.size) return
    element.dataset.measuring = ''
    const height = element.firstElementChild?.getBoundingClientRect().height ?? 0
    delete element.dataset.measuring
    element.style.setProperty('--card-rest-height', `${height}px`)
  }

  function setOpen(card: string, opened: boolean) {
    const next = new Set(open.value)
    if (opened) next.add(card)
    else next.delete(card)
    open.value = next
  }

  watch([open, cards], () => void nextTick(measure), { flush: 'post' })
  let width = 0
  useResizeObserver(grid, ([entry]) => {
    if (entry.contentRect.width === width) return
    width = entry.contentRect.width
    measure()
  })
  return { open, setOpen }
}
