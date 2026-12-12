import type { GlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'

export function finderTarget(): PlanningTarget {
  return {
    space_ref: { data_scope_id: '11111111-1111-4111-8111-111111111111', space_key: 'TASK' },
    reference: 'TASK-7',
    writable: false,
  }
}

export function finderResponse(query = 'needle'): GlobalPlanningSearch {
  const target = finderTarget()
  return {
    interface_version: 'valkama-planning-search',
    query,
    limit: 50,
    has_more: false,
    items: [
      {
        target,
        item: {
          work_item_id: '22222222-2222-4222-8222-222222222222',
          planning_space_id: '33333333-3333-4333-8333-333333333333',
          reference: 'TASK-7',
          title: 'Needle from the attached project',
          kind: 'bug',
          priority: 'urgent',
          state: { name: 'In progress', category: 'active', is_terminal: false },
          open: true,
          container_state: null,
          claim_ref: '',
        },
      },
    ],
    coverage: [
      {
        space_ref: target.space_ref,
        status: 'searched',
        reason: null,
      },
    ],
  }
}

export function finderMatch(number: number): GlobalPlanningSearch['items'][number] {
  const reference = `TASK-${number}`
  return {
    target: { ...finderTarget(), reference },
    item: {
      work_item_id: `22222222-2222-4222-8222-${String(number).padStart(12, '0')}`,
      planning_space_id: '33333333-3333-4333-8333-333333333333',
      reference,
      title: `Needle ${number}`,
      state: null,
      open: true,
      container_state: null,
      claim_ref: '',
    },
  }
}

/** Every code a skipped source can be named by, as the server sends it: the finder
 * needs a text for each, and any other code reads as `other`. */
export const SKIPPED_SOURCE_CODES = [
  'store_not_attached',
  'store_unreadable',
  'store_ambiguous',
  'attached_list_unreadable',
  'space_missing',
  'binding_conflict',
  'search_failed',
  'requests_unavailable',
]
