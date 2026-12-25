import { nextTick, watch } from 'vue'
import type { Ref } from 'vue'

import { clearOfHeading } from '@/widgets/work-item-views/composables/useLaneClearance.ts'
import type { BoardMove, ConfirmedBoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'

import { useGlide } from '@/shared/lib/glide.ts'
import type { Spot } from '@/shared/lib/glide.ts'

/** The room a tile brought into view keeps from the edge of what its column shows. */
const CLEAR = 8

/**
 * Carries a dropped tile to its place in the column and keeps it in sight on the way. The
 * reader's own move draws it twice: under the pointer as it is let go, then, once the space is
 * read again, where the order of work puts it. In a long column that place is often outside what
 * the column shows, and the tile just dropped was gone with nothing to say which way: the column
 * scrolls to it.
 *
 * A tile moves only within the stack it was dropped on, and only for a move made here: what a
 * read brings by itself stands at once. One the reader has scrolled away from by then is left
 * where it goes. The lazy end of a long column may not have drawn the tile's place, so the board
 * is asked to (`drawTo`).
 */
export function useTileLanding(
  root: Ref<HTMLElement | null>,
  confirmed: () => readonly ConfirmedBoardMove[] | undefined,
  drawTo: (reference: string) => void,
) {
  const glide = useGlide()

  const tileOf = ({ reference, state }: BoardMove) =>
    root.value?.querySelector<HTMLElement>(
      `ul[data-state="${CSS.escape(state)}"] > [data-reference="${CSS.escape(reference)}"]`,
    )
  const portOf = (tile: HTMLElement) =>
    tile.closest<HTMLElement>('[data-column-scroll], .work-item-lanes')

  /** Scrolls the column no further than it takes to show the tile whole. */
  function show(tile: HTMLElement, port: HTMLElement) {
    const [box, frame] = [tile.getBoundingClientRect(), port.getBoundingClientRect()]
    const [above, below] = [box.top - frame.top - CLEAR, box.bottom - frame.bottom + CLEAR]
    if (above < 0) port.scrollTop += above
    else if (below > 0) port.scrollTop += Math.min(below, above)
    clearOfHeading(tile)
  }

  function carry(move: BoardMove, from: Spot) {
    const tile = tileOf(move)
    const port = tile && portOf(tile)
    if (!port) return
    show(tile, port)
    // Down or up its own column: a way that began beside it would be cut by the column's edge.
    const { left } = tile.getBoundingClientRect()
    glide(tile, { left, top: from.top })
  }

  /** The place of a moved tile the reader still has in sight, which it goes on from. */
  function seenAt(move: BoardMove): Spot | null {
    const tile = tileOf(move)
    const frame = tile && portOf(tile)?.getBoundingClientRect()
    if (!frame) return null
    const { bottom, left, top } = tile.getBoundingClientRect()
    return bottom > frame.top && top < frame.bottom ? { left, top } : null
  }

  watch(confirmed, (moves = []) => {
    // Before the board draws the read: the tiles still stand where the reader sees them.
    const seen: { from: Spot; move: BoardMove }[] = []
    for (const move of moves) {
      const from = seenAt(move)
      if (from) seen.push({ from, move })
    }
    if (!seen.length) return
    void nextTick(async () => {
      for (const { move } of seen) drawTo(move.reference)
      await nextTick()
      for (const { from, move } of seen) carry(move, from)
    })
  })

  /** The tile was let go at `from`; it is drawn in its new stack with the next patch. */
  return (move: BoardMove, from: Spot) => {
    void nextTick(() => carry(move, from))
  }
}
