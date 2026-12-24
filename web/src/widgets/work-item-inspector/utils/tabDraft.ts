/** Recovery is private to the current tab. A missing store leaves the ordinary guard in charge. */
import { inject, provide } from 'vue'
import type { InjectionKey } from 'vue'

import { draftSlot } from '@/shared/lib/draftSlot.ts'

const SPACE: InjectionKey<() => string> = Symbol('draft-space')

interface DraftWrite {
  after: string
  before: string | null
  key: string
}

function writeSlot(key: string, value: string | null) {
  if (value === null) sessionStorage.removeItem(key)
  else sessionStorage.setItem(key, value)
}

export function provideDraftSpace(space: () => string) {
  provide(SPACE, space)
}

/** The space the card's drafts are kept under; empty where nothing can be written. */
export const useDraftSpace = () => inject(SPACE, () => '')

type DraftField = 'answer' | 'comment' | 'description' | 'outcome' | 'reply'

export function useTabDraft(item: () => string, field: DraftField) {
  const scope = useDraftSpace()
  const key = () =>
    scope() && item() ? `valkama:draft:1:${JSON.stringify([scope(), item(), field])}` : ''

  const { read, write } = draftSlot(key)

  /** Remember the displaced slot while the current editor is still able to cancel. */
  function writeTracked(value: Record<string, string>, prior?: DraftWrite): DraftWrite | undefined {
    try {
      const storageKey = key()
      if (!storageKey) return undefined
      const current = sessionStorage.getItem(storageKey)
      if (prior && (prior.key !== storageKey || prior.after !== current)) return undefined
      const after = JSON.stringify(value)
      if (after !== current) writeSlot(storageKey, after)
      return { key: storageKey, before: prior ? prior.before : current, after }
    } catch {
      return undefined
    }
  }

  /** Restore only this editor's latest successful write in the same slot. */
  function undoWrite(previous: DraftWrite): boolean {
    if (previous.key !== key() || previous.before === previous.after) return true
    try {
      if (sessionStorage.getItem(previous.key) === previous.after) {
        writeSlot(previous.key, previous.before)
      }
      return true
    } catch {
      return false
    }
  }

  return { key, read, write, forget: () => write({}), writeTracked, undoWrite }
}
