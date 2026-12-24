import { computed } from 'vue'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { distinguishedSpaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'

/** Which space and card are on show, so their rows can say so. */
export interface NavShown {
  key: string
  reference: string | null
}

/** Where a space or one of its tasks leads, as the shell routes it. */
export type NavTarget = (place: { key: string; reference: string | null }) => PlatformRoute | null

/**
 * Every space the app knows, each with its board's address, in their usual order. The rail's
 * list and the menu that stands in for it on a folded rail read the same one.
 */
export function useNavSpaces(source: {
  currentSpace: () => PlanningSpaceRef | null
  shown: () => NavShown | null
  target: () => NavTarget | null
}) {
  const spaces = useSpaceNames()
  return computed(() => {
    const target = source.target()
    if (!target) return []
    const currentSpace = source.currentSpace()
    return spaces.value.map((space) => {
      const { data_scope_id, space_key: key } = space
      const primary = target({ key, reference: null })
      // A key names a space of the main store alone, whose board the shell keeps as it was left.
      const local =
        primary?.scope.kind === 'space' && primary.scope.space_ref.data_scope_id === data_scope_id
      const space_ref = { data_scope_id, space_key: key }
      return {
        id: `${data_scope_id}-${key}`,
        key,
        label: distinguishedSpaceName(spaces.value, space),
        current: currentSpace
          ? sameSpace(space, currentSpace)
          : local && source.shown()?.key === key,
        route: local && primary ? primary : planningSpaceRoute(space_ref),
        space_ref,
      }
    })
  })
}
