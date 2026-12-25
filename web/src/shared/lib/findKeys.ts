/**
 * The keys of a find of the interface's own, where a screen draws only a part of what it holds
 * and the browser's find would search that part alone: a list's window, a conversation's loaded
 * pages. Ctrl+F (⌘F) opens it, F3 and Shift+F3 step. Ctrl+F is the key that types F, wherever the
 * layout has put it; only a layout that types no Latin letter there, such as Russian, is read by
 * the key's place.
 */

/** A selection longer than this is no term; the bar keeps the last one instead. */
const PICKED_MAX = 120

const LATIN_LETTER = /^\p{Script=Latin}$/u

/** Whether a key is F: by the letter it types, or by its place where it types no Latin one. */
function isF(event: KeyboardEvent): boolean {
  return LATIN_LETTER.test(event.key) ? event.key.toLowerCase() === 'f' : event.code === 'KeyF'
}

/** What a key asks of a find: to open its bar, to step on or back, or nothing. */
export function findKeyOf(event: KeyboardEvent): 'next' | 'open' | 'previous' | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null
  const command = event.ctrlKey || event.metaKey
  if (command) return !event.shiftKey && isF(event) ? 'open' : null
  if (event.key !== 'F3') return null
  return event.shiftKey ? 'previous' : 'next'
}

/** Text selected on the page, as a term: one line, short enough to be one. */
export function pickedTerm(): string {
  const text = globalThis.getSelection?.()?.toString().trim() ?? ''
  return text && !/[\n\r]/u.test(text) && text.length <= PICKED_MAX ? text : ''
}
