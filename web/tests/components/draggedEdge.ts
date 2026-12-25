import { effectScope, nextTick, ref } from 'vue'

import { useMovingEdge } from '@/shared/lib/movingEdge.ts'

/** The edge of a panel a reader takes hold of and lets go, as a divider's drag says it. */
export function draggedEdge() {
  const held = ref(false)
  const scope = effectScope()
  scope.run(() => useMovingEdge(() => held.value))
  const hold = async (now: boolean) => {
    held.value = now
    await nextTick()
  }
  return { hold, remove: () => scope.stop() }
}
