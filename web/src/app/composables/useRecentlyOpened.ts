import { watch } from 'vue'
import type { Ref } from 'vue'

import { itemOf } from '@/app/composables/workspaceEntry.ts'
import type { Entry } from '@/app/composables/workspaceEntry.ts'

import { useRecentStore } from '@/shared/stores/recentStore.ts'
import type { Opened } from '@/shared/stores/recentStore.ts'

/** A subagent's page belongs to its conversation, which is what a reader comes back to. */
function openedIn(tab: Entry | undefined): Opened | null {
  if (tab?.kind === 'card') {
    const item = itemOf(tab.route)
    return item
      ? {
          kind: 'task',
          data_scope_id: item.space_ref.data_scope_id,
          space_key: item.space_ref.space_key,
          reference: item.reference,
          title: tab.title ?? '',
        }
      : null
  }
  if (tab?.kind !== 'conversation' || tab.target.agent_id) return null
  const { client, session_id } = tab.target
  return { kind: 'conversation', session_id, title: tab.title, ...(client ? { client } : {}) }
}

/** Notes the card or the conversation on show, once it is shown and again when its name comes. */
export function useRecentlyOpened(current: Readonly<Ref<Entry | undefined>>) {
  const recent = useRecentStore()
  watch(
    () => JSON.stringify(openedIn(current.value)),
    (opened) => {
      const entry = JSON.parse(opened) as Opened | null
      if (entry) recent.note(entry)
    },
    { immediate: true },
  )
}
