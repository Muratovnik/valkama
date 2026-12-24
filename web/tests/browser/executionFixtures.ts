/** The sessions a card's work ran in, as the server's session read answers them. */
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef, WorkItemRef } from '@/shared/api/platformPlanningRefs.ts'

import { now, projectId, workItemRef } from './planningFixtures.ts'

export const launchedSessionId = '11111111-2222-4333-8444-555555555555'
const sessionResourceRef = planningSpaceEntity(workItemRef.space_ref)

/**
 * Two sessions, because the monitor has two jobs: one carries work and can be
 * followed to it, and one carries none and is where attaching happens.
 */
export const monitorSessions = [
  {
    id: launchedSessionId,
    execution_id: 'exec-0f1e2d3c4b5a69788796a5b4c3d2e1f0',
    client: 'claude',
    client_family: 'claude' as const,
    adapter_id: 'claude-sessions',
    cwd: 'C:/work/valkama',
    label: `${workItemRef.reference} the launched one`,
    work_item: workItemRef.reference,
    space_root: {
      canonical_root: 'C:/work/valkama',
      reason: '',
      resource_ref: sessionResourceRef,
      status: 'mapped' as const,
    },
    status: 'ended' as const,
    attention: '',
    attention_seen: true,
    started_at: now,
    last_seen: now,
    ended_at: now,
    quiet_seconds: 60,
    current_step: '',
    presence: 'terminal' as const,
    scope: projectId,
  },
  {
    id: '99999999-8888-4777-8666-555555555555',
    client: 'codex',
    client_family: 'codex' as const,
    adapter_id: 'codex-sessions',
    cwd: 'C:/work/elsewhere',
    label: 'an interactive session nobody launched',
    work_item: null,
    status: 'active' as const,
    attention: '',
    attention_seen: true,
    started_at: now,
    last_seen: now,
    ended_at: null,
    quiet_seconds: 10,
    current_step: '',
    presence: 'connected' as const,
  },
]

/** The root the server names for the space of a card, for a session that worked in `cwd`. */
const spaceRootOf = (space: PlanningSpaceRef, root: string, cwd: string) => ({
  canonical_root: root,
  effective_cwd: root,
  fallback: false,
  reason: '',
  resource_ref: planningSpaceEntity(space),
  session_cwd: cwd,
  status: 'mapped' as const,
  validated: true,
})

/** One exact session of Claude that worked on this card, as the session read answers it. */
export const exactSession = (id: string | null, card: WorkItemRef = workItemRef) => ({
  kind: 'session',
  value: id,
  resolved: true,
  detail: '',
  session: id,
  client_family: 'claude',
  work_item: card.reference,
  space_root: spaceRootOf(card.space_ref, 'C:/work/valkama', ''),
})

export function sessionContextFor(id: string | null) {
  const session = monitorSessions.find((candidate) => candidate.id === id)
  return {
    kind: 'session',
    value: id,
    resolved: Boolean(session),
    detail: session?.label ?? 'Exact session unavailable',
    ...(session
      ? {
          session: session.id,
          client: session.client,
          status: session.status,
          cwd: session.cwd,
          work_item: session.work_item,
          space_root:
            session.space_root && spaceRootOf(workItemRef.space_ref, session.cwd, session.cwd),
          at: session.last_seen,
        }
      : {}),
  }
}
