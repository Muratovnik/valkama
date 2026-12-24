/**
 * What the open card takes from its space rather than from its own read: its record as the board
 * has it, its parent there, and the labels a label is attached from on it. A card beside no board
 * has the space without its items (`frame`), which knows the labels alone.
 */
import { computed } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { provideSpaceLabels } from '@/features/work-item-labels/spaceLabels.ts'

import type { PlanningReadModel } from '@/shared/api/planningModel.ts'
import type { SpaceFrame } from '@/shared/api/spaceFrameApi.ts'
import { byCount, byUse } from '@/shared/lib/byUse.ts'

export function useOpenCardModel(
  model: Ref<PlanningReadModel | null | undefined>,
  open: Ref<string | null | undefined>,
  frame?: Ref<SpaceFrame | null>,
) {
  const { locale } = useI18n()
  const openRecord = computed(() =>
    model.value?.work_items.find((item) => item.reference === open.value),
  )
  /**
   * The open item's parent as the model holds it, with no read of its own: the card's facts
   * name it by its reference and draw it by its kind.
   */
  const parent = computed(() => {
    const id = openRecord.value?.parent_id
    const found = id && model.value?.work_items.find((item) => item.work_item_id === id)
    return found ? { reference: found.reference, kind: found.kind } : null
  })
  provideSpaceLabels(() =>
    model.value
      ? byUse(
          model.value.work_items.flatMap((item) => item.labels),
          locale.value,
        )
      : byCount(Object.entries(frame?.value?.labels ?? {}), locale.value),
  )
  return { openRecord, parent }
}
