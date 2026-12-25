import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { planningRefusal } from '@/shared/api/planningApi.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'

/**
 * Why a tile went back to its column, in the reader's language: which one and where it was to go,
 * since the board is read again by then and the notice stands away from it, and then the reason.
 */
export function moveFailure(
  error: unknown,
  move: { reference: string; state: string },
  t: (key: string, values?: Record<string, unknown>) => string,
) {
  const refusal = planningRefusal(error)
  const reason =
    refusal?.code === 'revision_conflict'
      ? t('workItem.moveConflict')
      : failureSentence(writeFailure(error, t))
  // With no answer the move may still have been written.
  const lead = t(refusal ? 'workItem.moveRefused' : 'workItem.moveUnanswered', { ...move })
  return `${lead} ${reason}`
}
