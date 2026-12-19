import { watch } from 'vue'
import type { Ref } from 'vue'

import { useDebounceFn } from '@vueuse/core'

import { rememberWorkFilter, restoreWorkFilter } from '@/pages/planning/utils/lastWorkFilter.ts'

import { savePlatformUiPrefs } from '@/shared/api/platformApi.ts'
import type { PlatformContextReady, PlatformUiPrefs } from '@/shared/api/platformApiTypes.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import { resolveManifestRouteAuthority } from '@/shared/api/platformRoute.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'

interface EntryInputs {
  blocked: Ref<boolean>
  contextReady: Ref<PlatformContextReady | null>
  contextState: Ref<PlatformUiState<PlatformContextReady>>
  defaultRoute: PlatformRoute
  entryRestorePending: Ref<boolean>
  modules: Ref<readonly ModuleManifest[]>
  modulesSettled: Ref<boolean>
  route: Ref<PlatformRoute>
  notifyFallback?: (reason: 'project' | 'space' | 'filter') => void
  writeRoute: (next: PlatformRoute, mode?: 'push' | 'replace') => Promise<void> | void
}

/**
 * Where the app lands on a clean entry, and what it remembers for next time.
 *
 * Desktop and browser both open "/", so the last route is restored from the
 * server-side preference once the context read model arrives — but only if it
 * still resolves: a space this workstation no longer has falls back rather than
 * restoring a dead destination.
 */
/**
 * The remembered route, or null when it no longer resolves.
 *
 * Null is a real answer here, not an error: a space that went away is ordinary,
 * and the caller has a fallback for it. A project the space no longer lists is
 * dropped and the whole space opens. Restoring either would open a destination
 * that is gone.
 */
/** The remembered scope as it still stands: its space listed, its project still one of it. */
function restoredScope(
  context: PlatformContextReady,
  scope: OperatingScope,
): OperatingScope | null {
  if (scope.kind === 'global') return scope
  const space = context.spaces.find((item) => sameSpace(item, scope.space_ref))
  if (space === undefined) return null
  const project = scope.project_ref?.project_id
  const listed = [...space.projects, ...space.other_space_projects].some(
    (item) => item.project_id === project,
  )
  return project === undefined || listed ? scope : { kind: 'space', space_ref: scope.space_ref }
}

export function resolvedPreferredRoute(
  context: PlatformContextReady,
  prefs: PlatformUiPrefs,
  modules: readonly ModuleManifest[],
): PlatformRoute | null {
  const manifest = modules.find((module) => module.module_id === prefs.module_id)
  if (!manifest) return null
  const scope = prefs.scope
  const restored = restoredScope(context, scope)
  if (restored === null) return null
  const base: PlatformRoute = { module_id: manifest.module_id, scope: restored }
  if (resolveManifestRouteAuthority(manifest, base).status === 'unavailable') return null
  if (!prefs.resource_ref) return base
  const preferred = { ...base, entity: prefs.resource_ref }
  return resolveManifestRouteAuthority(manifest, preferred).status === 'ready' ? preferred : base
}

export function usePlatformEntryRestore(inputs: EntryInputs) {
  function resumeBoard(base: PlatformRoute, fallback = base) {
    if (base.module_id !== 'planning' || base.scope.kind !== 'space') return fallback
    const manifest = inputs.modules.value.find((module) => module.module_id === base.module_id)
    if (!manifest) return fallback
    const result = restoreWorkFilter(base, manifest)
    if (result.discarded) inputs.notifyFallback?.('filter')
    return result.found || result.discarded ? result.route : fallback
  }

  function restoredEntryRoute(): PlatformRoute {
    const context = inputs.contextReady.value
    const prefs = context?.ui_prefs
    const preferred =
      context && prefs ? resolvedPreferredRoute(context, prefs, inputs.modules.value) : null
    if (preferred && prefs) {
      if (
        preferred.scope.kind === 'space' &&
        prefs.scope.kind === 'space' &&
        preferred.scope.project_ref?.project_id !== prefs.scope.project_ref?.project_id
      ) {
        inputs.notifyFallback?.('project')
        return preferred
      }
      return resumeBoard(preferred)
    }
    if (prefs?.scope.kind === 'space' && context && !restoredScope(context, prefs.scope))
      inputs.notifyFallback?.('space')
    // Nothing remembered, or it is gone. One space is an unambiguous destination
    // on its own; anything else lands on the shell default.
    const spaces = context?.spaces ?? []
    if (spaces.length === 1) {
      const [{ data_scope_id, space_key }] = spaces
      const only: PlatformRoute = {
        module_id: 'planning',
        scope: { kind: 'space', space_ref: { data_scope_id, space_key } },
      }
      return prefs ? only : resumeBoard(only)
    }
    return inputs.defaultRoute
  }

  // The entry is pending until the remembered route has been written, not until it was asked
  // for: the router moves a moment later, and in between the chrome named the default route.
  let restoring = false
  watch([inputs.contextState, inputs.modulesSettled], () => {
    if (
      !inputs.entryRestorePending.value ||
      restoring ||
      inputs.contextState.value.status === 'loading' ||
      !inputs.modulesSettled.value
    )
      return
    restoring = true
    void Promise.resolve(inputs.writeRoute(restoredEntryRoute(), 'replace')).finally(() => {
      restoring = false
      inputs.entryRestorePending.value = false
    })
  })

  let lastSavedPrefs = ''
  // Serialize writes so that an older request cannot overwrite the latest route.
  // Compare against the last acknowledgement only when this write gets its turn.
  let pending = Promise.resolve()
  const savePrefsSoon = useDebounceFn((prefs: PlatformUiPrefs, current: () => boolean) => {
    pending = pending.then(async () => {
      if (!current()) return
      const encoded = JSON.stringify(prefs)
      if (encoded === lastSavedPrefs) return
      try {
        await savePlatformUiPrefs(prefs)
        lastSavedPrefs = encoded
      } catch {
        // A lost reply leaves the stored route unknown. Allow a later visit to save it.
        lastSavedPrefs = ''
      }
    })
  }, 400)

  watch(
    [
      inputs.modulesSettled,
      inputs.blocked,
      inputs.entryRestorePending,
      inputs.contextReady,
      () => inputs.route.value.module_id,
      () => JSON.stringify(inputs.route.value.scope),
      () => JSON.stringify(inputs.route.value.entity),
      () => inputs.route.value.state,
    ],
    (_, __, cleanup) => {
      if (inputs.entryRestorePending.value || inputs.blocked.value || !inputs.modulesSettled.value)
        return
      // An address naming a section the shell does not list lost its way; it is
      // not the place to come back to next time.
      const moduleId = inputs.route.value.module_id
      const manifest = inputs.modules.value.find((module) => module.module_id === moduleId)
      if (!manifest) return
      // A scope the context no longer lists stays on screen so the page can say what is
      // missing, but it is no place to come back to. Until the context is read, only the
      // global scope is known to stand.
      const { scope } = inputs.route.value
      const context = inputs.contextReady.value
      const standing = context !== null && restoredScope(context, scope) === scope
      if (!standing && scope.kind !== 'global') return
      if (standing) rememberWorkFilter(inputs.route.value, manifest)
      const prefs: PlatformUiPrefs = {
        module_id: inputs.route.value.module_id,
        scope: inputs.route.value.scope,
        ...(inputs.route.value.entity ? { resource_ref: inputs.route.value.entity } : {}),
      }
      let current = true
      cleanup(() => {
        current = false
        savePrefsSoon.cancel()
      })
      void savePrefsSoon(prefs, () => current)
    },
  )

  function resumeScope(carried: PlatformRoute) {
    return resumeBoard({ module_id: carried.module_id, scope: carried.scope }, carried)
  }

  return { restoredEntryRoute, resumeScope }
}
