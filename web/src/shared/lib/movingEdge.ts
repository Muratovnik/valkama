/**
 * Whether the reader is dragging the edge of a panel, said on the root as `data-edge-moving`.
 *
 * Such a drag gives everything beside the edge a new width in every frame, so a view that draws
 * far more than its window shows may leave what is out of sight as it was until the edge is let
 * go (`WorkItemStack`), and what measures itself to choose its layout, laying itself out several
 * times over, chooses once the edge rests (`atEdgeRest`).
 */
import { computed, onScopeDispose, ref, watch } from 'vue'

const moving = ref(0)
/** Whether any edge is being dragged now. */
export const edgeMoves = computed(() => moving.value > 0)

/** Counts this edge as dragged while `dragged` says so. */
export function useMovingEdge(dragged: () => boolean) {
  let counted = false
  function count(now: boolean) {
    if (now === counted) return
    counted = now
    moving.value += now ? 1 : -1
    document.documentElement.toggleAttribute('data-edge-moving', edgeMoves.value)
  }
  watch(dragged, count)
  onScopeDispose(() => count(false))
}

/** `act` as it is, but asked for while an edge is dragged it runs once, when the edge is let go. */
export function atEdgeRest(act: () => void) {
  let owed = false
  watch(
    edgeMoves,
    (still) => {
      if (still || !owed) return
      owed = false
      act()
    },
    { flush: 'post' },
  )
  return () => {
    if (edgeMoves.value) owed = true
    else act()
  }
}
