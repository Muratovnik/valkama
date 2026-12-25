/**
 * Whether the reader is dragging the edge of a panel, said on the root as `data-edge-moving`.
 *
 * Such a drag gives everything beside the edge a new width in every frame, so a view that draws
 * far more than its window shows may leave what is out of sight as it was until the edge is let
 * go (`WorkItemStack`).
 */
import { onScopeDispose, watch } from 'vue'

let moving = 0

/** Counts this edge as dragged while `dragged` says so. */
export function useMovingEdge(dragged: () => boolean) {
  let counted = false
  function count(now: boolean) {
    if (now === counted) return
    counted = now
    moving += now ? 1 : -1
    document.documentElement.toggleAttribute('data-edge-moving', moving > 0)
  }
  watch(dragged, count)
  onScopeDispose(() => count(false))
}
