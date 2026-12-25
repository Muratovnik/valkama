import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { planningRefusal } from '@/shared/api/planningApi.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/**
 * What the board says of a move the server refused, in the reader's language: which tile went back
 * and where it was to go, since the board is read again by then and the notice stands away from
 * it, and then the reason. `stateName` names a state of the workflow by its key.
 */
export function moveWords(t: Translate, stateName: (key: string) => string) {
  const because = (error: unknown) => failureSentence(writeFailure(error, t))
  return {
    failure(error: unknown, move: { reference: string; state: string }) {
      const refusal = planningRefusal(error)
      const reason =
        refusal?.code === 'revision_conflict' ? t('workItem.moveConflict') : because(error)
      // With no answer the move may still have been written.
      const lead = t(refusal ? 'workItem.moveRefused' : 'workItem.moveUnanswered', {
        reference: move.reference,
        state: stateName(move.state),
      })
      return `${lead} ${reason}`
    },
    /** Why work the notice of a refused move offered to take was not taken. */
    takeFailure: (error: unknown, reference: string) =>
      `${t('workItem.takeRefused', { reference })} ${because(error)}`,
  }
}
