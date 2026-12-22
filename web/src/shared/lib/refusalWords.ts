import { refusalGuardMessages } from '@/shared/i18n/refusalGuardMessages.ts'

type Translate = (key: string) => string

/** One reason of a refusal: the guard that gave it and the server's own words for it. */
const REASON = /\[([a-z][a-z0-9_-]{0,31})\]\s*(.*?)(?=;\s*\[[a-z][a-z0-9_-]{0,31}\]|$)/gsu

/** The key a reason is worded under: two guards also refuse for something else. */
function wordKey(guard: string, detail: string) {
  if (guard === 'checklist' && detail.includes('recorded condition checks')) return 'checks'
  if (guard === 'transition' && detail.includes('no longer a refusal')) return 'settled'
  return guard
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
