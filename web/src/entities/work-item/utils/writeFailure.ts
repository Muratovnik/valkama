import { CutoverPendingError, planningRefusal } from '@/shared/api/planningApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import { refusalText } from '@/shared/lib/refusalWords.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/**
 * Why a write a card asked for first did not go through: the words of each guard that refused
 * it (`refusalWords`), the server's own where a guard has none or where its store waits for the
 * cutover, which names the command, and the product's otherwise, from the catalogue, so a status
 * code or a browser's own error text never reaches the owner. A window or a question asked in
 * place says it under itself.
 */
export function writeFailure(error: unknown, t: Translate): string {
  const refusal = planningRefusal(error)
  if (refusal?.code === 'revision_conflict') return t('workItem.closeActions.cancelTask.reopen')
  if (refusal !== null) return refusalText(refusal.message, t)
  if (error instanceof CutoverPendingError) return error.message
  const message = failureMessage(typedFailure(error))
  return t(message.key, message.params ?? {})
}
