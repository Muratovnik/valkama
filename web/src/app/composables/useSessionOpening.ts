/**
 * A session named by its id, from a reference in free text or from an address the shell
 * recovered: its context, read from the server, shown beside the workspace. Asked to go
 * there, as an address that named a session is, it opens the session's work item instead
 * when this workstation lists that item's space, and shows the context
 * only when it is not.
 *
 * An address waits until the modules and the context are known, since the item's route
 * is resolved against both.
 */
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { sessionTarget } from '@/features/session-open/sessionTarget.ts'
import { resolveSessionWorkItemRoute } from '@/features/session-open/sessionWorkItemRoute.ts'

import { fetchSessionContext } from '@/shared/api/api.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { ModuleRegistration } from '@/shared/api/platformModuleContract.ts'
import { resolvePlanningRouteSelection } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import type { ResolvedRef } from '@/shared/types/reference.ts'
import { overlayTop } from '@/shared/ui/overlayStack.ts'

interface SessionOpeningInputs {
  contextReady: Ref<PlatformContextReady | null>
  moduleRegistrations: Ref<readonly ModuleRegistration[]>
  modulesSettled: Ref<boolean>
  /** The session an address named, until it is opened. */
  pendingSession: Ref<string>
  current: () => string
  read: (target: TranscriptSelection, source?: string) => boolean
  refused: () => void
  scope: () => PlatformRoute['scope']
  writable: () => boolean
  writeRoute: (next: PlatformRoute) => void
}

export function useSessionOpening(inputs: SessionOpeningInputs) {
  const { contextReady, moduleRegistrations, modulesSettled, pendingSession, writeRoute } = inputs
  const sessionContext = ref<ResolvedRef | null>(null)

  const sessionActor = ref<TranscriptTarget | null>(null)
  const detailsOnly = ref(false)
  const sessionTranscriptAllowed = computed(() => {
    const primary = contextReady.value?.primary.data_scope_id
    if (!primary || !inputs.writable()) return false
    const scope = inputs.scope()
    if (scope.kind === 'space' && scope.space_ref.data_scope_id !== primary) return false
    const origin = sessionContext.value?.space_root?.resource_ref
    if (!origin) return true
    const selection = resolvePlanningRouteSelection(origin)
    return (
      selection.status === 'ready' &&
      !selection.work_item_ref &&
      selection.space_ref?.data_scope_id === primary
    )
  })
  let serial = 0
  async function openSession(
    sessionId: string,
    {
      mode = 'read',
      actor = null,
      source,
    }: {
      actor?: (TranscriptTarget & { title?: string }) | null
      mode?: 'read' | 'details' | 'preview' | 'navigate'
      source?: string
    } = {},
  ) {
    const navigate = mode === 'navigate'
    const request = ++serial
    const overlay = overlayTop()
    const previous = inputs.current()
    try {
      const context = await fetchSessionContext(sessionId)
      if (
        request !== serial ||
        (!navigate && (overlay !== overlayTop() || previous !== inputs.current()))
      )
        return
      if (actor && (context.session !== actor.session_id || !context.resolved)) {
        inputs.refused()
        return
      }
      sessionActor.value = actor
      if (navigate && context.resolved && context.work_item && context.space_root?.resource_ref) {
        const next = resolveSessionWorkItemRoute(
          context.space_root.resource_ref,
          context.work_item,
          contextReady.value,
          moduleRegistrations.value,
        )
        if (next) {
          writeRoute(next)
          return
        }
      }
      detailsOnly.value = mode === 'details'
      sessionContext.value = context
      const target = sessionTarget(context, actor)
      if (
        mode !== 'preview' &&
        mode !== 'details' &&
        sessionTranscriptAllowed.value &&
        target &&
        inputs.read(target, source)
      )
        sessionContext.value = null
    } catch (error) {
      inputs.refused()
      console.error(error)
    }
  }

  watch([pendingSession, modulesSettled, contextReady], () => {
    if (!pendingSession.value || !modulesSettled.value || !contextReady.value) return
    const id = pendingSession.value
    pendingSession.value = ''
    void openSession(id, { mode: 'navigate' })
  })

  return { openSession, sessionContext, sessionActor, detailsOnly, sessionTranscriptAllowed }
}
