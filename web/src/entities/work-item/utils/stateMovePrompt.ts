import type { PlanningWorkflow } from '@/shared/api/planningModel.ts'

type Category = PlanningWorkflow['states'][number]['category']

/**
 * What a move asks before it is written. Work taken out of review into open work is returned: the
 * agent reads what to fix, as it does after «Return to work…» on the review itself.
 */
export function stateMovePrompt(
  from: Category | undefined,
  to: Category | undefined,
): 'cancel' | 'complete' | 'defer' | 'reason' | 'to_check' | 'to_fix' | null {
  if (to === 'completed') return 'complete'
  if (to === 'cancelled') return 'cancel'
  if (to === 'deferred') return 'defer'
  if (to === 'blocked') return 'reason'
  if (to === 'review' && from !== 'review') return 'to_check'
  if (from === 'review' && to !== undefined && to !== 'review') return 'to_fix'
  return null
}
