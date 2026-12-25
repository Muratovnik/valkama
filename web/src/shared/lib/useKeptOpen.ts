import { useStorage } from '@vueuse/core'

/**
 * Which of a surface's folds the reader opened and closed, kept on this device under `storageKey`.
 * `atFirst` says how each stands before anyone touched it. Only a choice that differs from that is
 * written, so a new start reaches everyone else.
 */
export function useKeptOpen<Fold extends string>(
  storageKey: string,
  atFirst: Readonly<Record<Fold, boolean>>,
) {
  const kept = useStorage<Partial<Record<Fold, boolean>>>(
    storageKey,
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
    isOpen: (fold: Fold): boolean => kept.value?.[fold] ?? atFirst[fold],
    set(fold: Fold, open: boolean) {
      const next = { ...kept.value }
      if (open === atFirst[fold]) delete next[fold]
      else next[fold] = open
      kept.value = next
    },
  }
}
