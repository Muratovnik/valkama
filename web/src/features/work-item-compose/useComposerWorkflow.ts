import { computed, ref, shallowRef, watch } from 'vue'

import { fetchPlanning } from '@/shared/api/planningApi.ts'
import type { PlanningSpaceTarget } from '@/shared/api/planningApi.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'

/** The destination workflow belongs to the exact store, space and project being composed in. */
export function useComposerWorkflow(
  target: () => PlanningSpaceTarget | null,
  failed: (error: unknown) => void,
) {
  const workflow = shallowRef<PlanningReadModel['workflow']>(null)
  const retryVersion = ref(0)
  const identity = computed(() => JSON.stringify(target()))
  watch(
    [identity, retryVersion],
    async (_, __, onCleanup) => {
      workflow.value = null
      const destination = target()
      if (!destination) return
      let active = true
      onCleanup(() => {
        active = false
      })
      try {
        const home = await fetchPlanning(destination)
        if (active) workflow.value = home.workflow
      } catch (error) {
        if (active) failed(error)
      }
    },
    { immediate: true },
  )
  return { workflow, retry: () => retryVersion.value++ }
}
