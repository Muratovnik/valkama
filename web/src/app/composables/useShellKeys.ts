import { computed } from 'vue'
import type { Ref } from 'vue'

import type { Entry } from '@/app/composables/workspaceEntry.ts'
import { workspaceLeaves } from '@/app/composables/workspaceGroups.ts'
import type { WorkspaceLayout } from '@/app/composables/workspaceGroups.ts'

interface Workspace {
  compact: Readonly<Ref<boolean>>
  current: Readonly<Ref<Entry | undefined>>
  layout: Readonly<Ref<WorkspaceLayout>>
  ready: Readonly<Ref<boolean>>
  tabs: Readonly<Ref<readonly Entry[]>>
}

/**
 * What the tabs' keys have to act on now, for the guide that lists the ones that work. The
 * conditions are the handlers' own: `AppWorkspace` for the strip, `useWorkspaceFocus` for F6 and
 * `useWorkspaceEscape` for Escape.
 */
export function useShellKeys({ compact, current, layout, ready, tabs }: Workspace) {
  return computed(() => {
    const count = ready.value ? tabs.value.length : 0
    const reader = count > 0 && current.value?.kind !== 'module'
    // A narrow window shows every group's tabs in one strip.
    const groups = compact.value ? [] : workspaceLeaves(layout.value)
    return {
      beside: count > 1 && (compact.value || groups.some(({ keys }) => keys.length > 1)),
      closable: count > 1 || reader,
      conversation: count > 0 && current.value?.kind === 'conversation',
      panes: count > 0 && groups.filter(({ selected }) => selected).length > 1,
      reader,
    }
  })
}
