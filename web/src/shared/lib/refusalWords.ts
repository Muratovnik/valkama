import { refusalGuardMessages } from '@/shared/i18n/refusalGuardMessages.ts'

type Translate = (key: string) => string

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

/** The key a reason is worded under, or an empty one where only the server can say it. */
function wordKey(guard: string, detail: string) {
  return Object.hasOwn(SHARED_GUARDS, guard)
    ? (SHARED_GUARDS[guard].find(([phrase]) => detail.includes(phrase))?.[1] ?? '')
    : guard
}

/**
 * Every reason of a refusal in the reader's language, each once, and whether they say all of
 * it. The server's sentence is English: it is shown only where a reason has no words here.
 */
export function refusalWords(message: string, t: Translate) {
  const reasons = [...message.matchAll(REASON)].map(([, guard, detail]) => ({
    guard,
    key: wordKey(guard, detail),
  }))
  const worded = reasons.filter(({ key }) => Object.hasOwn(refusalGuardMessages.en, key))
  const words = new Map(
    worded.map(({ guard, key }) => [key, { guard, text: t(`workItem.refusal.guard.${key}`) }]),
  )
  return {
    complete: reasons.length > 0 && worded.length === reasons.length,
    words: [...words.values()],
  }
}

/** A refusal as one text: its reasons worded, or the server's sentence where one has no words. */
export function refusalText(message: string, t: Translate): string {
  const { complete, words } = refusalWords(message, t)
  return complete ? words.map(({ text }) => text).join(' ') : message
}
