import { computed, inject, nextTick, provide } from 'vue'
import type { InjectionKey } from 'vue'

import { stateNamer } from '@/widgets/work-item-inspector/utils/eventWords.ts'
import type { StateNamer } from '@/widgets/work-item-inspector/utils/eventWords.ts'

import type { PlanningWorkflow } from '@/shared/api/planningModel.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'

const historyKey: InjectionKey<{ name: StateNamer; show: (id: number) => void }> = Symbol()

export function provideInspectorHistory(
  workflow: () => PlanningWorkflow | null,
  open: (id: number) => string,
) {
  const name = useStateName()
  const resolve = computed(() => stateNamer(workflow()?.states, name))
  provide(historyKey, {
    name: (key) => resolve.value(key),
    show(id) {
      const tab = open(id)
      void nextTick(() => placeFocus(document.querySelector<HTMLElement>(`[id="${tab}"]`)))
    },
  })
}

export function useInspectorHistory() {
  return inject(historyKey, null)
}
