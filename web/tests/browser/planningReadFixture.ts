import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { OperatingScope } from '@/shared/api/platformRoute.ts'

import { openContainersOf, spaceFrameOf } from '../support/spaceFrame.ts'
import { BACKLOG, DONE } from './boardFixtures.ts'
import {
  attachedDataScopeId,
  dataScopeId,
  globalScope,
  planningReadModel,
  planningSpace,
  projectId,
  spaceRef,
} from './planningFixtures.ts'

/**
 * A wrong or omitted store identity must fail the browser oracle. A read names no project
 * for the whole space, or the space's own project when the scope narrows to it.
 */
export function planningReadFor(
  query: URLSearchParams,
  includeAttached = false,
  boardItems?: readonly WorkItemBrief[],
) {
  const requestedScopeId = query.get('data_scope_id')
  const project = query.get('project')
  if (
    (project !== null && project !== projectId) ||
    query.get('space_key') !== spaceRef.space_key ||
    ![dataScopeId, ...(includeAttached ? [attachedDataScopeId] : [])].includes(
      requestedScopeId ?? '',
    )
  ) {
    return {
      status: 409,
      body: { error: { code: 'unavailable', message: 'Exact Planning binding is required' } },
    }
  }
  const model = structuredClone(planningReadModel)
  if (requestedScopeId === dataScopeId && boardItems) {
    // The board accepts a drop straight from Backlog to Done. The card now
    // asks about that move, so the declared workflow has to allow it too.
    model.workflow.transitions.push({ from: BACKLOG.state_id, to: DONE.state_id })
    return { status: 200, body: { ...model, work_items: [...model.work_items, ...boardItems] } }
  }
  if (requestedScopeId === attachedDataScopeId) {
    model.work_items = model.work_items.map((item) => ({
      ...item,
      title: `Attached: ${item.title}`,
    }))
  }
  return { status: 200, body: model }
}

/** A space's reads of its own: whole, without its items, and its open goals and stages alone. */
export const SPACE_READS = /\/api\/planning(?:\/space(?:\/containers)?)?\?/u

/** What the read at `url` takes of the space `whole` holds. */
export function spaceReadOf<Space extends Parameters<typeof spaceFrameOf>[0]>(
  url: string,
  whole: Space,
) {
  const { pathname } = new URL(url)
  if (pathname === '/api/planning/space') return spaceFrameOf(whole)
  return pathname === '/api/planning/space/containers' ? openContainersOf(whole) : whole
}

/** The scope a request names in its query, as the server reads it. */
export function scopeOf(query: URLSearchParams): OperatingScope {
  if (query.get('scope_kind') !== 'space') return globalScope
  const space_ref = {
    data_scope_id: query.get('data_scope_id') ?? '',
    space_key: query.get('space_key') ?? '',
  }
  const project = query.get('project_id')
  return project === null
    ? { kind: 'space', space_ref }
    : { kind: 'space', space_ref, project_ref: { project_id: project } }
}

/** A board read for an additional space without any cards on view. */
export function emptyBoardFor(key: string, name: string, projects = planningSpace.projects) {
  const space = {
    ...planningSpace,
    key,
    name,
    projects,
    default_project: projects.find((project) => project.default)?.project_id ?? null,
  }
  return {
    ...planningReadModel,
    planning_spaces: [
      { ...planningReadModel.planning_spaces[0], ...space, work_items: 0, open: 0, active: 0 },
    ],
    planning_space: space,
    work_items: [],
    links: [],
    stale_claims: [],
  }
}
