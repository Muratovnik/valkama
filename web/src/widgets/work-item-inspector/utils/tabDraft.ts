/** Recovery is private to the current tab. A missing store leaves the ordinary guard in charge. */
import { inject, provide } from 'vue'
import type { InjectionKey } from 'vue'

const SPACE: InjectionKey<() => string> = Symbol('draft-space')

export function provideDraftSpace(space: () => string) {
  provide(SPACE, space)
}

export function useTabDraft(item: () => string, field: 'description' | 'reply' | 'answer') {
  const scope = inject(SPACE, () => '')
  const key = () =>
    scope() && item() ? `valkama:draft:1:${JSON.stringify([scope(), item(), field])}` : ''

  function read(): Record<string, string> {
    try {
      if (!key()) return {}
      const source = sessionStorage.getItem(key())
      if (!source) return {}
      const data: unknown = JSON.parse(source)
      if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
      const entries = Object.entries(data)
      if (
        entries.every(
          ([name, text]) =>
            !['__proto__', 'constructor', 'prototype'].includes(name) && typeof text === 'string',
        )
      )
        return Object.fromEntries(entries)
    } catch {
      // Never let storage policy or a partial value stop the card from opening.
    }
    return {}
  }

  function write(value: Record<string, string>): boolean {
    try {
      const storageKey = key()
      if (!storageKey) return false
      if (Object.keys(value).length) sessionStorage.setItem(storageKey, JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
      return true
    } catch {
      return false
    }
  }
  return { key, read, write, forget: () => write({}) }
}
