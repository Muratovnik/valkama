import { computed, shallowReactive } from 'vue'
import type { Ref } from 'vue'

import type { Entry } from '@/app/composables/workspaceEntry.ts'

import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import type { PlanningConnectionState } from '@/shared/api/planningStream.ts'

/** What a drawn section answers for the workspace around it. */
interface Stage {
  scopeTarget: HTMLElement | null | undefined
  suspendedDialog: boolean
  keyView?: PlanningViewMode
}

/** The workspace's tabs as they stand now. Read late: the tabs ask the views in their turn. */
interface Workspace {
  ready: Readonly<Ref<boolean>>
  active: () => string
  current: () => Entry | undefined
  tabs: () => readonly (Pick<Entry, 'key'> & { boardKey?: string })[]
  visible: () => readonly string[]
}

/**
 * The sections drawn in the workspace, each under its tab's key, with the connection each one
 * reports. A card's tab has no section of its own and answers through its board's (`ownerKey`).
 */
export function useModuleStages<ModuleView extends Stage>({
  active,
  current,
  ready,
  tabs,
  visible,
}: Workspace) {
  const views = shallowReactive(new Map<string, ModuleView>())
  const connections = shallowReactive(new Map<string, PlanningConnectionState | null>())
  function registerModule(key: string, view: ModuleView | null) {
    if (view) views.set(key, view)
    else {
      views.delete(key)
      connections.delete(key)
    }
  }
  const ownerKey = (key: string) => tabs().find((row) => row.key === key)?.boardKey ?? key
  const moduleStage = computed(() => views.get(ownerKey(active())))
  return {
    registerModule,
    moduleStage,
    keyView: computed(() =>
      ready.value && current()?.kind === 'module' ? moduleStage.value?.keyView : undefined,
    ),
    connection: computed(
      () =>
        connections.get(ownerKey(active())) ??
        visible()
          .map((key) => connections.get(ownerKey(key)))
          .find(Boolean) ??
        null,
    ),
    connected: (key: string, state: PlanningConnectionState | null) => connections.set(key, state),
    holdsDialog: (key: string) => views.get(key)?.suspendedDialog ?? false,
    stageOf: (key: string) => views.get(key),
    inlineTarget: (key: string) => views.get(key)?.scopeTarget,
    boardVisible: (key: string) =>
      ready.value && visible().some((shown) => ownerKey(shown) === key),
  }
}
