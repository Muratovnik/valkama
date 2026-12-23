import { nextTick, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useResizeObserver } from '@vueuse/core'

/**
 * The height each card of a grid rests at, held while one of them is unfolded.
 *
 * A card stands as tall as the tallest of its row, which the grid gives by itself. What a card
 * unfolds counted into that height too, so opening one stretched its neighbours. While any is
 * open each card therefore keeps the height it had closed as its least (`--card-rest-height`),
 * and only the open card grows.
 *
 * The height is measured with what is unfolded taken out (`data-measuring`), again whenever the
 * grid's width or its cards change, in one pass before the page is drawn.
 */
export function useRestingCards(grid: Ref<HTMLElement | null>, cards: () => unknown) {
  const open = ref<ReadonlySet<string>>(new Set())

  function measure() {
    const element = grid.value
    if (!element) return
    const resting = [...element.children] as HTMLElement[]
    for (const card of resting) card.style.removeProperty('--card-rest-height')
    if (!open.value.size) return
    element.dataset.measuring = ''
    const heights = resting.map((card) => card.getBoundingClientRect().height)
    delete element.dataset.measuring
    for (const [index, card] of resting.entries())
      card.style.setProperty('--card-rest-height', `${heights[index]}px`)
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
