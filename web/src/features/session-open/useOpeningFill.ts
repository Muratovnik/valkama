import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'

/** The longest a conversation is kept back at its opening while its log fills the room. */
const FILL_MS = 1200

/**
 * Whether a conversation just opened is still filling its room. A page of it is a screen of text
 * or a few lines of folded calls, so how many fill the room is seen as they come. Shown one by
 * one, they pushed the text down under a reader who had begun to read.
 */
export function useOpeningFill(feed: Readonly<Ref<HTMLElement | null>>) {
  const filling = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  function start() {
    clearTimeout(timer)
    filling.value = true
    timer = setTimeout(() => (filling.value = false), FILL_MS)
  }
  /** A read has ended, and `more` says that another has begun. */
  function next(more: boolean) {
    const box = feed.value
    filling.value &&= more && Boolean(box && box.scrollHeight <= box.clientHeight)
  }
  onScopeDispose(() => clearTimeout(timer))
  return { filling, next, start }
}
