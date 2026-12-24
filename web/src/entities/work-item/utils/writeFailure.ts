import { CutoverPendingError, planningRefusal } from '@/shared/api/planningApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { refusalSaid } from '@/shared/lib/refusalWords.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** What the refusal names that a failure of any request names too, so one catalogue words both. */
const REQUEST_CODES = new Set(['not_found', 'store_schema_mismatch', 'unavailable'])

/**
 * Why a call to the planning service did not go through, in the reader's language: the words of
 * each guard that refused it, the catalogue's for a failure any request can end in, and a general
 * sentence with the service's answer beside it for the rest (`refusalSaid`). The service's own
 * English, a status code or a browser's error text never stands in the sentence itself.
 */
export function writeFailure(error: unknown, t: Translate): FailureWords {
  if (error instanceof CutoverPendingError) return t('workItem.cutoverPending')
  const refusal = planningRefusal(error)
  if (refusal?.code === 'revision_conflict') return t('workItem.closeActions.cancelTask.reopen')
  if (refusal !== null && !REQUEST_CODES.has(refusal.code)) return refusalSaid(refusal.message, t)
  const message = failureMessage(typedFailure(error))
  return t(message.key, message.params ?? {})
}
