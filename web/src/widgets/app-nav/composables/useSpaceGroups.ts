import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { conversations } from '@/widgets/app-nav/utils/conversations.ts'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { distinguishedSpaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

/** Which space and card are on show, so their rows can say so. */
export interface NavShown {
  key: string
  reference: string | null
}

/** Where a space or one of its rows leads, as the shell routes it. */
export type NavTarget = (place: { key: string; reference: string | null }) => PlatformRoute | null

/** A space of the rail's list: where its name leads, whether it is on show, its conversations. */
export interface SpaceGroup {
  current: boolean
  id: string
  key: string
  label: string
  route: PlatformRoute | null
  rows: ReturnType<typeof conversations>
}

/**
 * The spaces the rail lists, in their usual order, before the reader's own order is applied:
 * every space the app knows, those with sessions in the live frame, and the sessions outside
 * any space, which have no board (`route` null). The spaces list and the menu that stands in
 * for it on a folded rail read the same list, so a space is in both or in neither.
 */
export function useSpaceGroups(source: {
  currentSpace: () => PlanningSpaceRef | null
  shown: () => NavShown | null
  target: () => NavTarget | null
}) {
  const { t } = useI18n()
  const store = useLiveWorkStore()
  const spaces = useSpaceNames()

  function isCurrent(route: PlatformRoute | null, key: string) {
    const currentSpace = source.currentSpace()
    return currentSpace && route?.scope.kind === 'space'
      ? sameSpace(route.scope.space_ref, currentSpace)
      : source.shown()?.key === key
  }

  return computed(() => {
    const target = source.target()
    if (!target) return []
    const currentSpace = source.currentSpace()
    const turns = store.frame?.turns
    const unnamed = t('liveWork.unnamed')
    const bySpace = new Map<string, SpaceGroup>()
    for (const space of spaces.value) {
      const { data_scope_id, space_key: key } = space
      const id = `${data_scope_id}-${key}`
      const primary = target({ key, reference: null })
      const local =
        primary?.scope.kind === 'space' && primary.scope.space_ref.data_scope_id === data_scope_id
      bySpace.set(id, {
        id,
        key,
        label: distinguishedSpaceName(spaces.value, space),
        current: currentSpace
          ? sameSpace(space, currentSpace)
          : local && source.shown()?.key === key,
        route: local ? primary : planningSpaceRoute({ data_scope_id, space_key: key }),
        rows: [],
      })
    }
    for (const space of store.spaces) {
      if (space.rows.length && !space.sessions.length && space.rows.every((row) => row.fading))
        continue
      const key = space.key
      const route = target({ key, reference: null })
      const id =
        route?.scope.kind === 'space' ? `${route.scope.space_ref.data_scope_id}-${key}` : key
      bySpace.set(id, {
        id,
        key,
        label: bySpace.get(id)?.label ?? space.name,
        route,
        current: isCurrent(route, key),
        rows: conversations(space.rows, space.sessions, turns, unnamed),
      })
    }
    if (store.elsewhere.length) {
      bySpace.set('elsewhere', {
        id: 'elsewhere',
        key: '',
        label: t('liveWork.elsewhere'),
        route: null,
        current: false,
        rows: conversations([], store.elsewhere, turns, unnamed),
      })
    }
    return [...bySpace.values()]
  })
}
