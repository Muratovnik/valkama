import { ref } from 'vue'

import { useTimeoutFn } from '@vueuse/core'

/** Long enough to read the longest note twice; then the place is what it said before. */
const NOTE_SHOWN_MS = 5000

/**
 * Put `text` on the clipboard, and say whether it got there: false where the browser refused.
 * Every copy goes through here, whatever then says what came of it: the note below, or a status
 * line of its own.
 */
export async function toClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * A copy to the clipboard and the note that says what came of it: the words for a copy made, or
 * for a clipboard that refused, for a few seconds. A card's identity line and the quota's
 * accounts copy through this, so every copy confirms itself alike.
 */
export function useCopyNote() {
  const note = ref('')
  const failed = ref(false)
  let generation = 0
  const { start: expire, stop } = useTimeoutFn(
    () => {
      note.value = ''
    },
    NOTE_SHOWN_MS,
    { immediate: false },
  )

  /** Put `text` on the clipboard and say whether it got there, in the words given for each. */
  async function copy(text: string, done: string, refused: string) {
    const attempt = ++generation
    const copied = await toClipboard(text)
    if (attempt !== generation) return
    failed.value = !copied
    note.value = copied ? done : refused
    expire()
  }

  /** The note taken away at once, as when what it was about is no longer on show. */
  function clear() {
    generation++
    stop()
    note.value = ''
  }

  return { clear, copy, failed, note }
}
