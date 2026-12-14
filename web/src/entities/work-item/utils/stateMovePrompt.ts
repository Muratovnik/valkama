import type { PlanningWorkflow } from '@/shared/api/planningModel.ts'

type Category = PlanningWorkflow['states'][number]['category']

export function stateMovePrompt(
  from: Category | undefined,
  to: Category | undefined,
): 'cancel' | 'complete' | 'defer' | 'reason' | 'to_check' | null {
  if (to === 'completed') return 'complete'
  if (to === 'cancelled') return 'cancel'
  if (to === 'deferred') return 'defer'
  if (to === 'blocked') return 'reason'
  if (to === 'review' && from !== 'review') return 'to_check'
  return null
}
