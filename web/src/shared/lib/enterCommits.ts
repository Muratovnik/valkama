import { modified } from '@/shared/lib/linkPress.ts'

/**
 * Whether a key press in a field is the Enter that saves what was typed there.
 *
 * Not while an input method composes a word: in Japanese, Chinese or Korean the Enter
 * that picks a candidate arrives as a keydown with `isComposing`, and saving on it would
 * save the word half written. Not with a modifier either: a field leaves Ctrl+Enter and
 * the rest to whatever holds it, a dialog's own submit among them.
 */
export function enterCommits(event: KeyboardEvent): boolean {
  return event.key === 'Enter' && !event.isComposing && !modified(event)
}
