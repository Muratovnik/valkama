/**
 * A reason typed and left unsent, by what it is asked about: in this window until it is sent.
 *
 * Escape over a reason meant «not now» as often as «not this», and the words went with the strip
 * without a word. Asked again about the same move of the same work, the field starts with them.
 */
const kept = new Map<string, string>()

export function keepReason(about: string, words: string) {
  if (words.trim()) kept.set(about, words)
  else kept.delete(about)
}

export const keptReason = (about: string) => kept.get(about) ?? ''
