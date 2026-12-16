import {
  filterRouteState,
  readsEveryFilterValue,
  readWorkFilter,
  WORK_FILTER_STATE_KEYS,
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
const keys = new Set<string>(Object.values(WORK_FILTER_STATE_KEYS))
const modes = new Set(['kanban', 'list', 'graph'])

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

function decode(raw: unknown, manifest: ModuleManifest) {
  const values = validateManifestRouteState(manifest, raw)
  if (Object.keys(values).some((key) => !keys.has(key)) || !readsEveryFilterValue(values))
    return null
  const canonical = filterRouteState(readWorkFilter(values))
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
  const mode = route.state?.view ?? 'kanban'
  if (typeof mode !== 'string' || !modes.has(mode)) return
  try {
    const values = Object.fromEntries(
      Object.entries(route.state ?? {}).filter(([name]) => keys.has(name)),
    )
    const filter = decode(values, manifest)
    if (!filter) return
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
): { route: PlatformRoute; discarded?: true } {
  const key = keyFor(route)
  if (!key) return { route }
  let mode: string | null
  let raw: string | null
  try {
    mode = localStorage.getItem(key)
    if (!mode) return { route }
    if (!modes.has(mode)) return { route, discarded: true }
    raw = localStorage.getItem(`${key}:${mode}`)
  } catch {
    return { route }
  }
  try {
    if (raw && raw.length > manifest.state_schema.max_bytes) return { route, discarded: true }
    const filter = decode(raw === null ? {} : JSON.parse(raw), manifest)
    if (!filter) return { route, discarded: true }
    const state = validateManifestRouteState(
      manifest,
      mode === 'kanban' ? filter : { ...filter, view: mode },
    )
    return Object.keys(state).length ? { route: { ...route, state } } : { route }
  } catch {
    return { route, discarded: true }
  }
}
