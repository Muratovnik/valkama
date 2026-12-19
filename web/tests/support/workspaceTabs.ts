import { ref, shallowRef } from 'vue'

import { vi } from 'vitest'

import { useWorkspaceTabs } from '@/app/composables/useWorkspaceTabs.ts'

import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

export const space_ref = {
  data_scope_id: 'cf71134a-73d2-48f1-a72e-7976517a36e9',
  space_key: 'TEAM',
}
export const board: PlatformRoute = { module_id: 'planning', scope: { kind: 'space', space_ref } }
export const item = { space_ref, reference: 'TEAM-8' }

export function workspace() {
  const route = ref<PlatformRoute>(board)
  const write = vi.fn((next: PlatformRoute, _mode?: 'push' | 'replace', _refuse?: () => void) => {
    route.value = next
  })
  const owner = OFFLINE_MODULE_FALLBACK.find((candidate) => candidate.module_id === 'planning')
  const tabs = useWorkspaceTabs({
    route,
    write,
    manifest: shallowRef(owner),
    ready: ref(true),
    translate: () => 'Work',
  })
  return { route, write, ...tabs }
}

export function placeRight(state: ReturnType<typeof workspace>) {
  state.groupAction({
    kind: 'move',
    key: state.active.value,
    group: state.activeGroup.value,
    edge: 'right',
  })
}
