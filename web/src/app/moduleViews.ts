import { requestListView } from '@/features/input-requests/utils/requestListView.ts'
import { REQUESTS_MODULE } from '@/features/input-requests/utils/requestsAddress.ts'

import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { ModuleId } from '@/shared/api/platformModuleContract.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { lazyView } from '@/shared/ui/lazyView.ts'
import WaitPage from '@/shared/ui/wait/WaitPage.vue'

/** These landing pages and detail views expose different scope controls. */
export const hidesProjects = (address: PlatformRoute) => address.module_id === 'settings'
export const isBoard = (address: PlatformRoute) =>
  address.module_id === 'planning' && address.scope.kind === 'space'
/** «Needs my answer» holds its own scope in its menu, as it holds its commands in its head. */
export const requestsSection = (address: PlatformRoute) => address.module_id === REQUESTS_MODULE
/** The tab a document named by a question on it is read beside. */
export const readsBeside = ({ key, route }: { key: string; route: PlatformRoute }) =>
  requestsSection(route) ? key : undefined
export const hidesScopes = (address: PlatformRoute) =>
  hidesProjects(address) && address.state?.section !== 'participation'

/**
 * Settings, Analytics, Agent decisions, Volumes and «Needs my answer» are places the operator
 * visits rather than works in, so the shell downloads each when it is asked for instead of with
 * the board.
 */
export const requestsView = lazyView(() => import('@/pages/requests/RequestsView.vue'), {
  frame: WaitPage,
  outline: 'questions',
})
export const settingsView = lazyView(() => import('@/pages/settings/SettingsView.vue'), {
  frame: WaitPage,
  outline: 'settings',
})
export const analyticsView = lazyView(() => import('@/pages/analytics/AnalyticsView.vue'), {
  frame: WaitPage,
  outline: 'report',
})
export const decisionsView = lazyView(() => import('@/pages/decisions/DecisionsView.vue'), {
  frame: WaitPage,
  outline: 'table',
})
export const volumesView = lazyView(() => import('@/pages/volumes/VolumesView.vue'), {
  frame: WaitPage,
  outline: 'report',
})

/** Reports that can address an individual space only in the main store. */
export function reportModule(module: string) {
  return module === 'analytics' || module === 'decisions' || module === 'volumes' ? module : null
}

/** Whether the global report covers fewer stores than its space picker offers. */
export function primaryReport(module: ModuleId, context: PlatformContextReady | null) {
  return Boolean(
    context &&
    module !== 'volumes' &&
    reportModule(module) &&
    context.spaces.some((space) => space.data_scope_id !== context.primary.data_scope_id),
  )
}

/**
 * Start downloading a destination's code before it is drawn.
 *
 * The rail calls this when a destination is hovered or focused, and the shell
 * when the address names one, so arriving there does not wait on the network.
 * Planning is the first screen and is already resident.
 */
export function prefetchModule(module: ModuleId) {
  if (module === REQUESTS_MODULE) {
    requestsView.prefetch()
    requestListView.prefetch()
  }
  if (module === 'settings') settingsView.prefetch()
  if (module === 'analytics') analyticsView.prefetch()
  if (module === 'decisions') decisionsView.prefetch()
  if (module === 'volumes') volumesView.prefetch()
}
