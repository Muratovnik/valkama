import type { GroupAction } from '@/app/composables/workspaceGroups.ts'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

interface Opening {
  address: PlatformRoute
  /** The tab it was opened from, which the new one stands after. */
  after?: string
  /** The card's tab that shows it instead of a new one. */
  into?: string
  /** Where a drag or a menu put it. */
  move?: Extract<GroupAction, { kind: 'move' }>
}

/**
 * Where a tab asked for by an address will stand. The intent is kept apart from the route: a
 * refused navigation must not insert a tab or move a pane, and history must not replay a drag or
 * a click.
 */
export function tabOpening(
  write: (route: PlatformRoute, mode: 'push', onRefused: () => void) => void,
) {
  let opening: Opening | undefined
  const drop = () => {
    opening = undefined
  }
  return {
    drop,
    navigate(intent: Opening) {
      opening = intent
      write(intent.address, 'push', () => {
        if (opening === intent) drop()
      })
    },
    // The router can publish the parsed URL before the original write resolves.
    // Match by canonical address and consume the move only once.
    take(next: PlatformRoute) {
      const intent = opening
      drop()
      return intent && serializePlatformRoute(intent.address) === serializePlatformRoute(next)
        ? intent
        : undefined
    },
  }
}
