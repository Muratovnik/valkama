import { computed, nextTick, provide, ref, useTemplateRef } from 'vue'
import type { Ref } from 'vue'

import type PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'
import type PlanningBulkUndo from '@/pages/planning/PlanningBulkUndo.vue'

import { tileSelectionKey } from '@/widgets/work-item-views/composables/useTileSelection.ts'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'

/**
 * The bulk edit over a workspace's view and the return of its last pass, one window at a time.
 * The page draws both, as `bulkEdit` and `bulkUndo`; `focusCommand` puts focus on the command
 * that opens the edit, where it lands once what held it has gone.
 */
export function useBulkWindow(view: Readonly<Ref<string>>, focusCommand: () => void) {
  const bulkOpen = ref(false)
  const bulkEdit = useTemplateRef<InstanceType<typeof PlanningBulkEdit>>('bulkEdit')
  const bulkUndo = useTemplateRef<InstanceType<typeof PlanningBulkUndo>>('bulkUndo')
  const boardPicking = computed(() => bulkOpen.value && view.value === 'kanban')
  const selectingOnBoard = computed(() => Boolean(bulkEdit.value?.selectingOnBoard))
  provide(
    tileSelectionKey,
    computed(() => (boardPicking.value ? bulkEdit.value?.tileSelection : undefined)),
  )

  async function closeBulk() {
    const board = boardPicking.value
    bulkOpen.value = false
    await nextTick()
    if (board) focusCommand()
  }
  /** The whole pass is returned in a window of its own, from its results as from the strip. */
  function undoBulk() {
    bulkOpen.value = false
    bulkUndo.value?.start()
  }
  async function bulkUndone() {
    await nextTick()
    if (focusOnNothing()) focusCommand()
  }

  return { boardPicking, bulkOpen, bulkUndone, closeBulk, selectingOnBoard, undoBulk }
}
