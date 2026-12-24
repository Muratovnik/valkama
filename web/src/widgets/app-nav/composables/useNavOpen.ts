import { useStorage } from '@vueuse/core'

/** What the reader folded and unfolded in the left panel, kept on this device. */
const STORAGE_KEY = 'valkama-nav-open'

/** The two sections stand open; the spaces after the first few stand behind «More». */
const AT_FIRST = { allSpaces: false, chats: true, spaces: true }

export type NavFold = keyof typeof AT_FIRST

/** Only a choice that differs from the start is written, so a new start reaches everyone else. */
export function useNavOpen() {
  const kept = useStorage<Partial<Record<NavFold, boolean>>>(
    STORAGE_KEY,
    {},
    typeof localStorage === 'undefined' ? undefined : localStorage,
    {
      writeDefaults: false,
      onError() {
        // Storage that refuses the write keeps the folds for as long as the page.
      },
    },
  )
  return {
    isOpen: (fold: NavFold) => kept.value?.[fold] ?? AT_FIRST[fold],
    set(fold: NavFold, open: boolean) {
      const next = { ...kept.value }
      if (open === AT_FIRST[fold]) delete next[fold]
      else next[fold] = open
      kept.value = next
    },
  }
}
