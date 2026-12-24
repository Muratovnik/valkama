import { nextTick, watch } from 'vue'
import type { Ref } from 'vue'

import type { BoardMove, ConfirmedBoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'

import { useGlide } from '@/shared/lib/glide.ts'
import type { Spot } from '@/shared/lib/glide.ts'

/**
 * Carries a dropped tile to its place in the column. The reader's own move draws it twice: last
 * in the column as it is let go, then, once the space is read again, where the order of work
 * puts it. Each time it stood there at once, and in a long column the tile just dropped was
 * gone from under the pointer with nothing to say which way.
 *
 * A tile moves only within the stack it was dropped on, whose scroller would cut it on the way
 * from another, and only for a move made here: what a read brings by itself stands at once. The
 * lazy end of a long column may not have drawn the tile yet, so the place it was let go at is
 * kept until it is seen.
 */
export function useTileLanding(
  root: Ref<HTMLElement | null>,
  confirmed: () => readonly ConfirmedBoardMove[] | undefined,
) {
  const glide = useGlide()
  const released = new Map<string, Spot>()

  const tileOf = ({ reference, state }: BoardMove) =>
    root.value?.querySelector<HTMLElement>(
      `ul[data-state="${CSS.escape(state)}"] > [data-reference="${CSS.escape(reference)}"]`,
    )

  /** From no further than the edge of what the stack shows, or most of the way goes unseen. */
  function within(tile: HTMLElement, from: Spot): Spot {
    const port = tile.closest('[data-column-scroll]')?.getBoundingClientRect()
    if (!port) return from
    const top = Math.min(Math.max(from.top, port.top - tile.offsetHeight), port.bottom)
    return { left: from.left, top }
  }

  function carry(move: BoardMove, from: Spot | undefined) {
    const tile = tileOf(move)
    if (!tile || !from) return
    released.delete(move.reference)
    glide(tile, within(tile, from))
  }

  /** The tile was let go at `from`; it is drawn in its new stack with the next patch. */
  function land(move: BoardMove, from: Spot) {
    released.set(move.reference, from)
    void nextTick(() => carry(move, from))
  }

  watch(confirmed, (moves) => {
    // Before the board draws the read: the tiles still stand where the reader sees them.
    const seen = moves?.map(
      (move) =>
        [move, tileOf(move)?.getBoundingClientRect() ?? released.get(move.reference)] as const,
    )
    released.clear()
    void nextTick(() => {
      for (const [move, from] of seen ?? []) carry(move, from)
    })
  })

  return land
}
