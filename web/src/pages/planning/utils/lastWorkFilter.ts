import { toRaw } from 'vue'

import {
  groupingOf,
  VIEW_GROUPINGS,
  viewOf,
  withGrouping,
} from '@/pages/planning/composables/usePlanningChainScope.ts'
import { readsSort, sortOf, withSort } from '@/pages/planning/utils/viewSortRoute.ts'

import {
  filterRouteState,
  readsEveryFilterValue,
  readWorkFilter,
} from '@/entities/work-item/utils/workFilter.ts'

import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { validateManifestRouteState } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

/*
 * Storage is read and written here directly, not through VueUse's `useStorage`: the filter is
 * read once, as a route is restored, and written as the route changes, and no view shows it,
 * so there is nothing to keep in step with another window; a `useStorage` made on each call
 * would leave its listener behind on every navigation.
 */

// Only this navigation was restored. A shared URL or named view with identical
// values is an explicit choice and must never carry the reset prompt.
const restored = new WeakSet<object>()
export function wasRestored(state: PlatformRoute['state']) {
  return state !== undefined && restored.has(toRaw(state))
}

/** Only the server chooses the space and project to return to. */
function keyFor(route: PlatformRoute) {
  if (route.module_id !== 'planning' || route.scope.kind !== 'space') return null
  const { space_ref, project_ref } = route.scope
  return `valkama.work-filter.v1:${JSON.stringify([
    space_ref.data_scope_id,
    space_ref.space_key,
    project_ref?.project_id ?? null,
  ])}`
}

function displayed(state: NonNullable<PlatformRoute['state']>, mode: ReturnType<typeof viewOf>) {
  const filter = filterRouteState(readWorkFilter(state))
  if (mode === 'graph') return filter
  const group = groupingOf(state)
  const grouped = withGrouping(filter, VIEW_GROUPINGS[mode].includes(group) ? group : 'none')
  return withSort(grouped, sortOf(state))
}

function decode(raw: unknown, manifest: ModuleManifest, mode: ReturnType<typeof viewOf>) {
  const values = validateManifestRouteState(manifest, raw)
  if (!readsEveryFilterValue(values) || !readsSort(values)) return null
  const canonical = displayed(values, mode)
  return Object.keys(values).length !== Object.keys(canonical).length ||
    Object.keys(values).some((key) => canonical[key] !== values[key])
    ? null
    : values
}

export function rememberWorkFilter(route: PlatformRoute, manifest: ModuleManifest) {
  const key = keyFor(route)
  if (
    !key ||
    route.entity ||
    route.state?.chain !== undefined ||
    route.state?.chain_scope !== undefined
  )
    return
  const mode = viewOf(route.state)
  if (route.state?.view !== undefined && route.state.view !== mode) return
  try {
    const values = route.state ?? {}
    if (!readsEveryFilterValue(values) || !readsSort(values)) return
    const filter = validateManifestRouteState(manifest, displayed(values, mode))
    const slot = `${key}:${mode}`
    if (Object.keys(filter).length) localStorage.setItem(slot, JSON.stringify(filter))
    else localStorage.removeItem(slot)
    localStorage.setItem(key, mode)
  } catch {
    // Access to local storage is optional.
  }
}

export function restoreWorkFilter(
  route: PlatformRoute,
  manifest: ModuleManifest,
): { route: PlatformRoute; discarded?: true; found?: true } {
  const key = keyFor(route)
  if (!key || route.state) return { route }
  let mode: string | null
  let raw: string | null
  try {
    mode = localStorage.getItem(key)
    if (!mode) return { route }
    if (mode !== viewOf({ view: mode })) return { route, discarded: true }
    raw = localStorage.getItem(`${key}:${mode}`)
  } catch {
    return { route }
  }
  try {
    if (raw && raw.length > manifest.state_schema.max_bytes) return { route, discarded: true }
    const filter = decode(raw === null ? {} : JSON.parse(raw), manifest, viewOf({ view: mode }))
    if (!filter) return { route, discarded: true }
    const state = validateManifestRouteState(
      manifest,
      mode === 'kanban' ? filter : { ...filter, view: mode },
    )
    if (!Object.keys(state).length) return { route, found: true }
    restored.add(state)
    return { route: { ...route, state }, found: true }
  } catch {
    return { route, discarded: true }
  }
}
