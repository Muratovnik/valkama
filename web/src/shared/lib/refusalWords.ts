import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import { refusalGuardMessages } from '@/shared/i18n/refusalGuardMessages.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** One reason of a refusal: the guard that gave it and the server's own words for it. */
const REASON = /\[([a-z][a-z0-9_-]{0,31})\]\s*(.*?)(?=;\s*\[[a-z][a-z0-9_-]{0,31}\]|$)/gsu

/**
 * The guards whose name the server puts on more than one refusal, with the phrase that tells
 * each apart and the key it is worded under. Under any other phrase the server's sentence says
 * more than the guard's words would, and may say something else.
 */
export const SHARED_GUARDS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  checklist: [
    ['open checklist step', 'checklist'],
    ['recorded condition checks', 'checks'],
  ],
  deferred: [
    ['is put off with defer', 'deferred'],
    ['is closed already', 'awaited_closed'],
  ],
  goal_or_stage: [['never stands in', 'goal_or_stage']],
  transition: [
    ['has no such transition', 'transition'],
    ['no longer a refusal', 'settled'],
    ['was already closed', 'closed'],
  ],
}

/** The phrases of refusals no guard names, or a guard named alike for many reasons, with their keys. */
export const REFUSED_PHRASES: readonly (readonly [string, string])[] = [
  ['would close a cycle', 'cycle'],
  ['reopen it first', 'closed_first'],
  ['is in review', 'in_review'],
  ['item(s) under it, and a task holds none', 'holds_work'],
]

const keyed = (phrases: readonly (readonly [string, string])[], detail: string) =>
  phrases.find(([phrase]) => detail.includes(phrase))?.[1] ?? ''

/** The key a reason is worded under, or an empty one where only the server can say it. */
function wordKey(guard: string, detail: string) {
  if (Object.hasOwn(SHARED_GUARDS, guard)) return keyed(SHARED_GUARDS[guard], detail)
  return Object.hasOwn(refusalGuardMessages.en, guard) ? guard : keyed(REFUSED_PHRASES, detail)
}

/**
 * Every reason of a refusal in the reader's language, each once, and whether they say all of
 * it. The server's sentence is English: it is shown only where a reason has no words here.
 */
export function refusalWords(message: string, t: Translate) {
  const named = [...message.matchAll(REASON)].map(([, guard, detail]) => ({ guard, detail }))
  const reasons = (named.length ? named : [{ guard: '', detail: message }]).map(
    ({ guard, detail }) => ({ guard, key: wordKey(guard, detail) }),
  )
  const worded = reasons.filter(({ key }) => Object.hasOwn(refusalGuardMessages.en, key))
  const words = new Map(
    worded.map(({ guard, key }) => [key, { guard, text: t(`workItem.refusal.guard.${key}`) }]),
  )
  return {
    complete: worded.length === reasons.length,
    words: [...words.values()],
  }
}

/**
 * A refusal in the reader's language: its reasons worded, or a general sentence where none has
 * words, with the server's own beside it unless the words say all of it.
 */
export function refusalSaid(message: string, t: Translate): FailureWords {
  const { complete, words } = refusalWords(message, t)
  const text = words.map((word) => word.text).join(' ')
  return complete ? text : { answer: message, text: text || t('workItem.refusal.generic') }
}

/**
 * Why a call did not go through, in the reader's language: the refusal's words where the service
 * gave an `answer`, else the catalogue's for a failure any request can end in.
 */
export function callFailure(error: unknown, answer: string | null, t: Translate): FailureWords {
  if (answer !== null) return refusalSaid(answer, t)
  const message = failureMessage(typedFailure(error))
  return t(message.key, message.params ?? {})
}
