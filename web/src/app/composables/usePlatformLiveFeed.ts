import { computed, ref } from 'vue'
import type { Ref } from 'vue'

import { fetchModules } from '@/shared/api/platformApi.ts'
import { hasModuleRenderer } from '@/shared/api/platformModuleContract.ts'
import type { ModuleManifest, ModuleRegistration } from '@/shared/api/platformModuleContract.ts'
import {
  beginResource,
  createResource,
  rejectResource,
  resolveResource,
} from '@/shared/api/resourceState.ts'
import type { ResourceState } from '@/shared/api/resourceState.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import type { TypedFailure } from '@/shared/api/typedFailure.ts'
import type { SayNotice } from '@/shared/lib/notice.ts'
export type ConnectionState = 'connecting' | 'live' | 'reconnecting'
/** The reads that finished after the workspace context was refreshed. */
export type SurfaceRefresh = 'analytics' | 'context' | 'failed' | 'view'

interface LiveFeedInputs {
  say: SayNotice
  text: {
    failure: (failure: TypedFailure) => string
    refreshed: (scope: Exclude<SurfaceRefresh, 'failed'>) => string
    surfaceFailed: () => string
  }
  loadContext: () => Promise<void>
  refreshSurface: () => Promise<SurfaceRefresh>
}
export function usePlatformLiveFeed(inputs: LiveFeedInputs) {
  const moduleResource = ref(createResource<readonly ModuleRegistration[]>()) as Ref<
    ResourceState<readonly ModuleRegistration[]>
  >
  const moduleRegistrations = computed(() => moduleResource.value.data ?? [])
  const modules = computed<readonly ModuleManifest[]>(() =>
    moduleRegistrations.value
      .filter((r) => hasModuleRenderer(r.manifest.module_id))
      .map((r) => r.manifest),
  )
  const modulesAuthoritative = computed(() => moduleResource.value.data !== null)
  const modulesSettled = computed(() => !['idle', 'loading'].includes(moduleResource.value.status))
  const modulesFailure = computed<TypedFailure | null>(() => moduleResource.value.failure)
  const connectionState = ref<ConnectionState>('connecting')
  const refreshing = ref(false)
  async function loadModules() {
    moduleResource.value = beginResource(moduleResource.value, 'modules')
    const generation = moduleResource.value.generation
    try {
      const payload = await fetchModules()
      moduleResource.value = resolveResource(
        moduleResource.value,
        generation,
        'modules',
        payload.modules,
      )
    } catch (error) {
      const failure = typedFailure(error, 'request_failed')
      moduleResource.value = rejectResource(moduleResource.value, generation, 'modules', failure)
      throw failure
    }
  }
  async function refreshAll() {
    if (refreshing.value) return
    refreshing.value = true
    try {
      await Promise.all([loadModules(), inputs.loadContext()])
      const scope = await inputs.refreshSurface()
      connectionState.value = 'live'
      if (scope === 'failed') inputs.say(inputs.text.surfaceFailed(), 'refused')
      else inputs.say(inputs.text.refreshed(scope), 'done')
    } catch (error) {
      connectionState.value = 'reconnecting'
      inputs.say(inputs.text.failure(typedFailure(error, 'request_failed')), 'refused')
    } finally {
      refreshing.value = false
    }
  }
  void Promise.all([loadModules(), inputs.loadContext()])
    .then(() => {
      connectionState.value = 'live'
    })
    .catch(() => {
      connectionState.value = 'reconnecting'
    })
  return {
    modules,
    moduleRegistrations,
    modulesAuthoritative,
    modulesSettled,
    modulesFailure,
    connectionState,
    refreshing,
    loadModules,
    refreshAll,
  }
}
