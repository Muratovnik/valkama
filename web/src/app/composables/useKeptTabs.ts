/**
 * What this window keeps of its tabs: the list a refresh brings back, and the conversations and
 * documents closed since, which Back can still open.
 *
 * A card's title is kept too: the card reads its item, and its tab stands without it.
 *
 * A step of the history names its tab by the list and the tab's key alone (`markOf`).
 */
import { ref, shallowReactive, shallowRef, watch, watchEffect } from 'vue'
import type { ShallowRef } from 'vue'

import { boardKey } from '@/app/composables/workspaceEntry.ts'
import type { Entry } from '@/app/composables/workspaceEntry.ts'
import type { useWorkspaceGroups } from '@/app/composables/workspaceGroups.ts'
import { readWorkspace, writeWorkspace } from '@/app/composables/workspaceStore.ts'

import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { shownCardTitle } from '@/shared/lib/shownCardTitle.ts'

/** How many closed conversations and documents Back can still open again. */
const KEPT_CLOSED = 20

export function useKeptTabs(
  entries: ShallowRef<Entry[]>,
  workspace: ReturnType<typeof useWorkspaceGroups>,
  manifests: () => readonly ModuleManifest[],
) {
  const { activeGroup, layout, visibleKeys } = workspace
  const closed = shallowRef<Entry[]>([])
  /** Tabs a refresh brought back and nobody has opened since: they read nothing until then. */
  const asleep = shallowReactive(new Set<string>())
  const taken = ref(false)
  let id: string = crypto.randomUUID()
  const markOf = (key: string) => `${id}:${key}`
  const find = (key: string) => entries.value.find((row) => row.key === key)

  /** Bring the list back, once and only when its sections can be named. */
  function take() {
    if (taken.value || !manifests().length) return
    taken.value = true
    const saved = readWorkspace(manifests())
    if (!saved?.tabs.length) return
    id = saved.id
    entries.value = saved.tabs.map((row) => shallowReactive(row))
    closed.value = saved.closed.map((row) => shallowReactive(row))
    const keys = entries.value.map((row) => row.key)
    workspace.restore(saved, keys)
    for (const key of keys) asleep.add(key)
  }

  watch([visibleKeys, entries], ([keys]) => {
    for (const key of keys) {
      const row = find(key)
      asleep.delete(key)
      asleep.delete((row && boardKey(row, entries.value)) ?? key)
    }
  })
  watchEffect(
    () => {
      if (!taken.value) return
      writeWorkspace({
        id,
        tabs: entries.value,
        closed: closed.value,
        layout: layout.value,
        activeGroup: activeGroup.value,
      })
    },
    { flush: 'post' },
  )

  watchEffect(() => {
    for (const row of entries.value) {
      const item = row.kind === 'card' ? planningWorkItemRef(row.route.entity) : undefined
      const title = item && shownCardTitle(item)
      if (row.kind === 'card' && title) row.title = title
    }
  })

  function left(row: Entry) {
    asleep.delete(row.key)
    if (row.kind === 'conversation' || row.kind === 'link')
      closed.value = [...closed.value, row].slice(-KEPT_CLOSED)
  }

  /**
   * The tab a step of the history shows. A private one closed since then opens again here, as a
   * routed one does by its address.
   */
  function tabOf(mark: string | null | undefined) {
    if (!mark?.startsWith(markOf(''))) return undefined
    const key = mark.slice(markOf('').length)
    const row = closed.value.find((tab) => tab.key === key)
    if (row) {
      closed.value = closed.value.filter((tab) => tab !== row)
      entries.value = [...entries.value, row]
      workspace.insert(key)
    }
    return find(key)
  }

  /** A key no tab of this list has had, so an old step never names a new tab. */
  function nextKey() {
    return String(
      Math.max(0, ...[...entries.value, ...closed.value].map((row) => Number(row.key))) + 1,
    )
  }

  return { asleep, left, markOf, nextKey, tabOf, take }
}
