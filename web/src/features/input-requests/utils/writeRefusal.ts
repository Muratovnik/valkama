import type { Failure } from '@/features/input-requests/composables/useRequestWrites.ts'

import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { refusalWords } from '@/shared/lib/refusalWords.ts'

/** The failures whose own sentence says all there is of why. */
const SAID_WHOLE: ReadonlySet<Failure> = new Set(['taskClosed', 'untilRefused'])

/**
 * Why a write of a question did not go through: what became of it, that the draft is `kept` where
 * there is one, and the reasons the service gave, worded where they have words and otherwise its
 * own `answer` beside the sentence.
 */
export function writeRefusal(
  error: '' | Failure,
  { answer, kept }: { answer: string | null; kept: boolean },
  t: (key: string) => string,
): FailureWords {
  if (!error) return ''
  const outcome = t(`requests.${error}${kept ? '' : 'Bare'}`)
  if (answer === null || SAID_WHOLE.has(error)) return outcome
  const { complete, words } = refusalWords(answer, t)
  const text = [outcome, ...words.map((word) => word.text)].join(' ')
  return complete ? text : { answer, text }
}
