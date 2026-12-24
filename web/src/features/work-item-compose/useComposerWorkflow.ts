import { computed, ref, shallowRef, watch } from 'vue'

import type { PlanningWorkflow } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { fetchSpaceFrame } from '@/shared/api/spaceFrameApi.ts'

/** The destination workflow belongs to the exact store and space being composed in. */
export function useComposerWorkflow(
  target: () => PlanningSpaceRef | null,
  failed: (error: unknown) => void,
) {
  const workflow = shallowRef<PlanningWorkflow | null>(null)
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
        const home = await fetchSpaceFrame(destination)
        if (active) workflow.value = home.workflow
      } catch (error) {
        if (active) failed(error)
      }
    },
    { immediate: true },
  )
  return { workflow, retry: () => retryVersion.value++ }
}
