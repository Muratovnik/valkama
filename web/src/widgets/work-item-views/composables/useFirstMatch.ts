/**
 * The way to what a filter found on the board.
 *
 * A new filter brings the first card it leaves into view by itself, unless one is in sight
 * already, and never takes a reader's own scroll back. `away` names the state of that card while
 * no match is on screen: scrolled past, or under a fold. A button that always led there was a line
 * of the page's head for a card the board was already showing.
 */
import { computed, nextTick, onScopeDispose, ref, toValue, watch } from 'vue'
import type { MaybeRefOrGetter, Ref } from 'vue'

import {
  useEventListener,
  useMutationObserver,
  useResizeObserver,
  useTimeoutFn,
} from '@vueuse/core'

import { clearOfHeading } from '@/widgets/work-item-views/composables/useLaneClearance.ts'
import type { BoardLane } from '@/widgets/work-item-views/utils/boardLanes.ts'

import type { WorkflowState } from '@/shared/api/planningModel.ts'
import { placeFocus, showAcross } from '@/shared/lib/scriptedFocus.ts'

/** How long no match is in sight before the way back is offered: a scroll passes from one card to
 *  the next with none whole on screen, and a filter's own first card is brought in within it. */
const AWAY_MS = 300

export interface FoundCard {
  reference: string
  state: WorkflowState
  lane?: BoardLane
}

/** A card a reader sees: whole across the board, and clear of the heading over it. */
function matchInSight(board: HTMLElement) {
  const frame = board.getBoundingClientRect()
  for (const tile of board.querySelectorAll('[data-board-tile]')) {
    const box = tile.getBoundingClientRect()
    if (!box.width || box.left < frame.left || box.right > frame.right) continue
    const top =
      tile.closest('.board-lane')?.querySelector('.lane-head')?.getBoundingClientRect().bottom ??
      tile.closest('.column-scroll')?.getBoundingClientRect().top ??
      frame.top
    if (box.bottom > top && box.top < frame.bottom) return true
  }
  return false
}

export function useFirstMatch(
  root: Ref<HTMLElement | null>,
  {
    asked,
    busy,
    first,
    open,
    ready,
    trackOf,
  }: {
    first: MaybeRefOrGetter<FoundCard | undefined>
    /** The space and the filter: a new pair brings its first card in. */
    asked: () => string
    /** A card being dragged holds the board where it is. */
    busy: () => boolean
    /** Opens what folds the card away. */
    open: (card: FoundCard) => void
    /** Whether the columns have their width: before it a card stands nowhere. */
    ready: () => boolean
    /** The column a flat board scrolls to; a lane scrolls to the card. */
    trackOf: (card: FoundCard) => Element | null | undefined
  },
) {
  const found = computed(() => toValue(first))
  const lost = ref(false)
  const away = computed(() => (lost.value ? found.value?.state : undefined))

  async function show(focus = true) {
    const card = found.value
    if (!card) return
    open(card)
    await nextTick()
    const tile = root.value?.querySelector(`[data-board-tile="${CSS.escape(card.reference)}"]`)
    if (!tile) return
    if (focus) placeFocus(tile.querySelector<HTMLElement>('.tile-open'))
    else tile.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    showAcross(trackOf(card) ?? tile)
    if (card.lane) clearOfHeading(tile)
  }

  const { isPending, start, stop } = useTimeoutFn(
    () => {
      lost.value = true
    },
    AWAY_MS,
    { immediate: false },
  )
  let frame = 0
  function look() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const board = root.value
      if (!board || !found.value || matchInSight(board)) {
        stop()
        lost.value = false
      } else if (!isPending.value) start()
    })
  }
  onScopeDispose(() => cancelAnimationFrame(frame))

  /** Nothing is watched on a board no filter narrows. */
  const watched = computed(() => (found.value ? root.value : null))
  useEventListener(watched, 'scroll', look, { capture: true, passive: true })
  useResizeObserver(watched, look)
  useMutationObserver(watched, look, { childList: true, subtree: true })
  watch(found, look, { flush: 'post' })

  watch(
    [root, () => Boolean(found.value) && ready(), asked],
    ([board, able], _, onCleanup) => {
      if (!board || !able) return
      const brought = requestAnimationFrame(() => {
        if (!busy() && !matchInSight(board)) void show(false)
      })
      onCleanup(() => cancelAnimationFrame(brought))
    },
    { flush: 'post' },
  )

  return { away, show }
}
